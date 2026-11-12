using System.Reflection;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.Domain;
using StackExchange.Redis;

namespace SandboxOrchestrator.Infrastructure.Store;

/// <summary>
/// Quotas and the waiting queue in Redis (data-model.md §4; research R7): the reserve and release
/// Lua scripts make each check-and-reserve atomic, so 20 concurrent requests of one user reserve
/// exactly as many runs as the limits allow.
/// </summary>
public sealed class RedisQuotaStore(IConnectionMultiplexer redis) : IQuotaStore
{
    public const string WaitingKey = "sbx:queue:waiting";

    private static readonly Lazy<string> Reserve = new(() => Resource("reserve.lua"));
    private static readonly Lazy<string> Release = new(() => Resource("release.lua"));

    private IDatabase Db => redis.GetDatabase();

    public static string ActiveKey(OwnerId owner) => $"sbx:user:{owner.Value}:active";

    public static string StartedKey(OwnerId owner) => $"sbx:user:{owner.Value}:started";

    public async Task<QuotaDecision> ReserveAsync(OwnerId owner, Guid runId, DateTimeOffset now, RunLimits limits, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(limits);
        var answer = await Db.ScriptEvaluateAsync(
            Reserve.Value,
            [ActiveKey(owner), StartedKey(owner), WaitingKey],
            [runId.ToString(), now.ToUnixTimeMilliseconds(), limits.UnfinishedPerUser, limits.RunsPerHour, limits.Waiting]).ConfigureAwait(false);
        return QuotaDecision.Parse(answer.ToString());
    }

    public Task UnreserveAsync(OwnerId owner, Guid runId, CancellationToken cancellationToken) => ReleaseAsync(owner, runId, "unreserve");

    public Task StartedAsync(OwnerId owner, Guid runId, CancellationToken cancellationToken) => ReleaseAsync(owner, runId, "started");

    public Task FinishedAsync(OwnerId owner, Guid runId, CancellationToken cancellationToken) => ReleaseAsync(owner, runId, "finished");

    public async Task<int?> QueuePositionAsync(Guid runId, CancellationToken cancellationToken)
    {
        var rank = await Db.SortedSetRankAsync(WaitingKey, runId.ToString()).ConfigureAwait(false);
        return rank is { } value ? (int)value + 1 : null;
    }

    private async Task ReleaseAsync(OwnerId owner, Guid runId, string mode) =>
        await Db.ScriptEvaluateAsync(Release.Value, [ActiveKey(owner), StartedKey(owner), WaitingKey], [runId.ToString(), mode]).ConfigureAwait(false);

    private static string Resource(string name)
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream($"SandboxOrchestrator.Infrastructure.Store.{name}")
            ?? throw new InvalidOperationException($"Missing embedded resource {name}.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
