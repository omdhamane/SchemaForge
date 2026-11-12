using SandboxOrchestrator.Application;
using SandboxOrchestrator.Domain;

namespace SandboxOrchestrator.UnitTests.Application;

/// <summary>An in-memory <see cref="IQuotaStore"/> with the same rules as reserve.lua and release.lua.</summary>
public sealed class InMemoryQuotaStore : IQuotaStore
{
    private readonly Dictionary<Guid, HashSet<Guid>> _active = [];
    private readonly Dictionary<Guid, List<(Guid Id, DateTimeOffset At)>> _started = [];
    private readonly List<(Guid Id, DateTimeOffset At)> _waiting = [];

    public int Reservations { get; private set; }

    public IReadOnlyCollection<Guid> Active(OwnerId owner) => _active.TryGetValue(owner.Value, out var set) ? set : [];

    public int StartedInTheHour(OwnerId owner) => _started.TryGetValue(owner.Value, out var list) ? list.Count : 0;

    public IReadOnlyList<Guid> Waiting => [.. _waiting.Select(w => w.Id)];

    public Task<QuotaDecision> ReserveAsync(OwnerId owner, Guid runId, DateTimeOffset now, RunLimits limits, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(limits);
        var active = _active.TryGetValue(owner.Value, out var a) ? a : _active[owner.Value] = [];
        var started = _started.TryGetValue(owner.Value, out var s) ? s : _started[owner.Value] = [];
        started.RemoveAll(entry => entry.At <= now.AddHours(-1));
        if (active.Count >= limits.UnfinishedPerUser)
        {
            return Task.FromResult(QuotaDecision.Parse("user_active"));
        }

        if (started.Count >= limits.RunsPerHour)
        {
            var retry = (int)Math.Ceiling((started.Min(entry => entry.At).AddHours(1) - now).TotalSeconds);
            return Task.FromResult(QuotaDecision.Parse($"user_hourly {retry}"));
        }

        if (_waiting.Count >= limits.Waiting)
        {
            return Task.FromResult(QuotaDecision.Parse("busy"));
        }

        Reservations++;
        active.Add(runId);
        started.Add((runId, now));
        _waiting.Add((runId, now));
        return Task.FromResult(QuotaDecision.Reserved);
    }

    public Task UnreserveAsync(OwnerId owner, Guid runId, CancellationToken cancellationToken)
    {
        _waiting.RemoveAll(entry => entry.Id == runId);
        if (_active.TryGetValue(owner.Value, out var active))
        {
            active.Remove(runId);
        }

        if (_started.TryGetValue(owner.Value, out var started))
        {
            started.RemoveAll(entry => entry.Id == runId);
        }

        return Task.CompletedTask;
    }

    public Task StartedAsync(OwnerId owner, Guid runId, CancellationToken cancellationToken)
    {
        _waiting.RemoveAll(entry => entry.Id == runId);
        return Task.CompletedTask;
    }

    public Task FinishedAsync(OwnerId owner, Guid runId, CancellationToken cancellationToken)
    {
        _waiting.RemoveAll(entry => entry.Id == runId);
        if (_active.TryGetValue(owner.Value, out var active))
        {
            active.Remove(runId);
        }

        return Task.CompletedTask;
    }

    public Task<int?> QueuePositionAsync(Guid runId, CancellationToken cancellationToken)
    {
        var index = _waiting.FindIndex(entry => entry.Id == runId);
        return Task.FromResult<int?>(index < 0 ? null : index + 1);
    }
}
