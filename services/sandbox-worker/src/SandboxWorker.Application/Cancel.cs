namespace SandboxWorker.Application;

/// <summary>
/// Cancel requests this worker has heard (research R13; contracts/execution.md §1, §3): a run ID
/// stays "cancelled" for 10 minutes, so a job that arrives after its cancel is acked without
/// executing; a run executing here is stopped through its token (cancel, then terminate 2 s later).
/// </summary>
public sealed class CancelledRuns(TimeProvider clock)
{
    public static readonly TimeSpan Keep = TimeSpan.FromMinutes(10);

    private readonly Dictionary<Guid, DateTimeOffset> _cancelled = [];
    private readonly Dictionary<Guid, CancellationTokenSource> _running = [];
    private readonly Lock _gate = new();
    private readonly TaskCompletionSource _ready = new(TaskCreationOptions.RunContinuationsAsynchronously);

    /// <summary>Completes once the cancel requests that arrived while the worker was down are read.</summary>
    public Task Ready => _ready.Task;

    /// <summary>The control queue's backlog is read: jobs may be taken now.</summary>
    public void MarkReady() => _ready.TrySetResult();

    /// <summary>A cancel request for <paramref name="runId"/>: remembered, and the run stopped if it is executing here.</summary>
    public void Cancel(Guid runId)
    {
        CancellationTokenSource? running;
        lock (_gate)
        {
            Prune();
            _cancelled[runId] = clock.GetUtcNow();
            _running.TryGetValue(runId, out running);
        }

        running?.Cancel();
    }

    public bool IsCancelled(Guid runId)
    {
        lock (_gate)
        {
            Prune();
            return _cancelled.ContainsKey(runId);
        }
    }

    /// <summary>The token that a cancel request of <paramref name="runId"/> triggers, while the run executes.</summary>
    public Tracking Track(Guid runId)
    {
        var source = new CancellationTokenSource();
        lock (_gate)
        {
            _running[runId] = source;
            if (_cancelled.ContainsKey(runId))
            {
                source.Cancel();
            }
        }

        return new Tracking(this, runId, source);
    }

    private void Prune()
    {
        var cutoff = clock.GetUtcNow() - Keep;
        foreach (var expired in _cancelled.Where(pair => pair.Value < cutoff).Select(pair => pair.Key).ToList())
        {
            _cancelled.Remove(expired);
        }
    }

    private void Untrack(Guid runId, CancellationTokenSource source)
    {
        lock (_gate)
        {
            if (_running.TryGetValue(runId, out var current) && current == source)
            {
                _running.Remove(runId);
            }
        }

        source.Dispose();
    }

    /// <summary>A run being executed; disposing it stops tracking.</summary>
    public sealed class Tracking : IDisposable
    {
        private readonly CancelledRuns _owner;
        private readonly Guid _runId;
        private readonly CancellationTokenSource _source;

        internal Tracking(CancelledRuns owner, Guid runId, CancellationTokenSource source)
        {
            _owner = owner;
            _runId = runId;
            _source = source;
            Token = source.Token;
        }

        public CancellationToken Token { get; }

        public void Dispose() => _owner.Untrack(_runId, _source);
    }
}
