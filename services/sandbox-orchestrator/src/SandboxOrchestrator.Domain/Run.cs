namespace SandboxOrchestrator.Domain;

/// <summary>A run's status (data-model.md §3; FR-020). Wire names in <see cref="RunStatuses"/>.</summary>
public enum RunStatus
{
    Queued,
    Running,
    Succeeded,
    Failed,
    TimedOut,
    Cancelled,
}

/// <summary>Why a run failed or timed out (data-model.md §1). Wire names in <see cref="FailureCodes"/>.</summary>
public enum FailureCode
{
    SqlError,
    TimeLimit,
    DiskLimit,
    SizeLimit,
    MemoryLimit,
    ScriptMismatch,
    WorkerStopped,
    QueueExpired,
}

public static class RunStatuses
{
    private static readonly (RunStatus Status, string Name)[] Names =
    [
        (RunStatus.Queued, "queued"),
        (RunStatus.Running, "running"),
        (RunStatus.Succeeded, "succeeded"),
        (RunStatus.Failed, "failed"),
        (RunStatus.TimedOut, "timedOut"),
        (RunStatus.Cancelled, "cancelled"),
    ];

    public static string Name(RunStatus status) => Names.First(pair => pair.Status == status).Name;

    public static RunStatus? Parse(string? name)
    {
        foreach (var (status, wire) in Names)
        {
            if (string.Equals(wire, name, StringComparison.Ordinal))
            {
                return status;
            }
        }

        return null;
    }
}

public static class FailureCodes
{
    private static readonly (FailureCode Code, string Name)[] Names =
    [
        (FailureCode.SqlError, "SQL_ERROR"),
        (FailureCode.TimeLimit, "TIME_LIMIT"),
        (FailureCode.DiskLimit, "DISK_LIMIT"),
        (FailureCode.SizeLimit, "SIZE_LIMIT"),
        (FailureCode.MemoryLimit, "MEMORY_LIMIT"),
        (FailureCode.ScriptMismatch, "SCRIPT_MISMATCH"),
        (FailureCode.WorkerStopped, "WORKER_STOPPED"),
        (FailureCode.QueueExpired, "QUEUE_EXPIRED"),
    ];

    public static string Name(FailureCode code) => Names.First(pair => pair.Code == code).Name;

    public static FailureCode? Parse(string? name)
    {
        foreach (var (code, wire) in Names)
        {
            if (string.Equals(wire, name, StringComparison.Ordinal))
            {
                return code;
            }
        }

        return null;
    }
}

/// <summary>
/// One request to execute the script of one project revision (data-model.md §1). Immutable: each
/// transition returns a new run, or null when the transition isn't allowed, so a duplicate, late
/// or out-of-order event changes nothing (data-model.md §3, Constitution III.5).
/// </summary>
public sealed record Run
{
    /// <summary>How long an unfinished run is kept before it is assumed lost (data-model.md §5).</summary>
    public static readonly TimeSpan UnfinishedTtl = TimeSpan.FromHours(1);

    private Run()
    {
    }

    public required Guid Id { get; init; }
    public required OwnerId Owner { get; init; }
    public required Guid ProjectId { get; init; }
    public required int Revision { get; init; }
    public required RunStatus Status { get; init; }
    public FailureCode? FailureCode { get; init; }
    public string? LimitReached { get; init; }
    public required string ScriptSha256 { get; init; }
    public required long ScriptBytes { get; init; }
    public required string CorrelationId { get; init; }
    public required DateTimeOffset QueuedAt { get; init; }
    public DateTimeOffset? StartedAt { get; init; }
    public DateTimeOffset? FinishedAt { get; init; }
    public required DateTimeOffset ExpiresAt { get; init; }

    public bool IsFinished => Status is not (RunStatus.Queued or RunStatus.Running);

    public TimeSpan? Duration => StartedAt is { } started && FinishedAt is { } finished ? finished - started : null;

    public static Run Create(Guid id, OwnerId owner, Guid projectId, int revision, string scriptSha256, long scriptBytes, string correlationId, DateTimeOffset queuedAt)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(revision, 1);
        ArgumentOutOfRangeException.ThrowIfNegative(scriptBytes);
        ArgumentNullException.ThrowIfNull(scriptSha256);
        if (scriptSha256.Length != 64 || !scriptSha256.All(c => c is (>= '0' and <= '9') or (>= 'a' and <= 'f')))
        {
            throw new ArgumentException("A SHA-256 fingerprint is 64 lowercase hex digits.", nameof(scriptSha256));
        }

        return new Run
        {
            Id = id,
            Owner = owner,
            ProjectId = projectId,
            Revision = revision,
            Status = RunStatus.Queued,
            ScriptSha256 = scriptSha256,
            ScriptBytes = scriptBytes,
            CorrelationId = correlationId,
            QueuedAt = queuedAt,
            ExpiresAt = queuedAt + UnfinishedTtl,
        };
    }

    /// <summary>queued → running; null for any other status.</summary>
    public Run? Start(DateTimeOffset startedAt) =>
        Status == RunStatus.Queued ? this with { Status = RunStatus.Running, StartedAt = startedAt, ExpiresAt = startedAt + UnfinishedTtl } : null;

    /// <summary>
    /// running → succeeded | failed | timed out | cancelled; queued → cancelled, or failed for the
    /// outcomes that never start (the worker stopped, the script didn't match, the queue expired).
    /// Null when the transition isn't allowed. A finished run is kept for
    /// <see cref="RunLimits.Retention"/> after it finished (FR-024).
    /// </summary>
    public Run? Finish(RunStatus outcome, FailureCode? failure, string? limitReached, DateTimeOffset finishedAt, TimeSpan? retention = null)
    {
        if (outcome is RunStatus.Queued or RunStatus.Running)
        {
            throw new ArgumentException("A run finishes as succeeded, failed, timed out or cancelled.", nameof(outcome));
        }

        if ((outcome is RunStatus.Failed or RunStatus.TimedOut) != failure.HasValue)
        {
            throw new ArgumentException("Failed and timed-out runs need a failure code; other outcomes have none.", nameof(failure));
        }

        var allowed = Status switch
        {
            RunStatus.Running => true,
            RunStatus.Queued => outcome == RunStatus.Cancelled
                || (outcome == RunStatus.Failed && failure is Domain.FailureCode.WorkerStopped or Domain.FailureCode.ScriptMismatch or Domain.FailureCode.QueueExpired),
            _ => false,
        };
        return allowed
            ? this with
            {
                Status = outcome,
                FailureCode = failure,
                LimitReached = limitReached,
                FinishedAt = finishedAt,
                ExpiresAt = finishedAt + (retention ?? RunLimits.Default.Retention),
            }
            : null;
    }
}

/// <summary>The sandbox limits (FR-012a, FR-013, FR-022, FR-024, FR-030 – FR-032); settings of the stack (FR-034).</summary>
public sealed record RunLimits(int TimeSeconds, int Concurrent, int UnfinishedPerUser, int RunsPerHour, int Waiting, TimeSpan Retention, int LogBytes)
{
    public static readonly RunLimits Default = new(
        TimeSeconds: 30,
        Concurrent: 2,
        UnfinishedPerUser: 1,
        RunsPerHour: 20,
        Waiting: 50,
        Retention: TimeSpan.FromHours(24),
        LogBytes: 64 * 1024);
}
