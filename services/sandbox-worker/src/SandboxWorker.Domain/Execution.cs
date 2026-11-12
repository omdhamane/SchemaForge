namespace SandboxWorker.Domain;

/// <summary>How a run ended, before it becomes a RunFinished status (contracts/execution.md §3).</summary>
public enum Outcome
{
    Succeeded,
    Failed,
    TimedOut,
    Cancelled,
}

/// <summary>Why a run failed (data-model.md §1), as the worker sees it.</summary>
public enum FailureKind
{
    SqlError,
    TimeLimit,
    DiskLimit,
    SizeLimit,
    MemoryLimit,
    ScriptMismatch,
    WorkerStopped,
}

public static class Failures
{
    public static string Name(FailureKind kind) => kind switch
    {
        FailureKind.SqlError => "SQL_ERROR",
        FailureKind.TimeLimit => "TIME_LIMIT",
        FailureKind.DiskLimit => "DISK_LIMIT",
        FailureKind.SizeLimit => "SIZE_LIMIT",
        FailureKind.MemoryLimit => "MEMORY_LIMIT",
        FailureKind.ScriptMismatch => "SCRIPT_MISMATCH",
        FailureKind.WorkerStopped => "WORKER_STOPPED",
        _ => throw new ArgumentOutOfRangeException(nameof(kind)),
    };

    public static string StatusName(Outcome outcome) => outcome switch
    {
        Outcome.Succeeded => "succeeded",
        Outcome.Failed => "failed",
        Outcome.TimedOut => "timedOut",
        Outcome.Cancelled => "cancelled",
        _ => throw new ArgumentOutOfRangeException(nameof(outcome)),
    };

    /// <summary>The limit a failure reached, in words for the user (FR-013), or null.</summary>
    public static string? LimitReached(FailureKind kind, int timeSeconds) => kind switch
    {
        FailureKind.TimeLimit => $"{timeSeconds} seconds",
        FailureKind.DiskLimit => "256 MiB of temporary files",
        FailureKind.SizeLimit => "256 MiB of database size",
        FailureKind.MemoryLimit => "the sandbox's memory",
        _ => null,
    };

    /// <summary>Maps a PostgreSQL error to a failure kind (contracts/execution.md §3).</summary>
    public static FailureKind Classify(string sqlState, string message)
    {
        ArgumentNullException.ThrowIfNull(message);
        return sqlState switch
        {
            "53100" => FailureKind.DiskLimit,
            "53400" when message.Contains("temp_file_limit", StringComparison.Ordinal) => FailureKind.DiskLimit,
            "57014" or "25P04" => FailureKind.TimeLimit,
            "53200" => FailureKind.MemoryLimit,
            _ => FailureKind.SqlError,
        };
    }
}

public enum DeadlineStep
{
    None,
    Cancel,
    Terminate,
}

/// <summary>
/// The worker's own deadline (research R4): role settings like statement_timeout can be changed by
/// the script itself, so the bound is enforced from outside the session. At the time limit the
/// statement is cancelled; 2 s later the backend is terminated.
/// </summary>
public sealed class DeadlinePolicy
{
    public static readonly TimeSpan MaxLimit = TimeSpan.FromSeconds(30);
    public static readonly TimeSpan TerminateAfterCancel = TimeSpan.FromSeconds(2);

    public DeadlinePolicy(TimeSpan limit)
    {
        if (limit <= TimeSpan.Zero || limit > MaxLimit)
        {
            throw new ArgumentOutOfRangeException(nameof(limit), "A run's time limit is between 1 and 30 seconds.");
        }

        Limit = limit;
    }

    public TimeSpan Limit { get; }

    public DeadlineStep StepAt(TimeSpan elapsed) =>
        elapsed >= Limit + TerminateAfterCancel ? DeadlineStep.Terminate
        : elapsed >= Limit ? DeadlineStep.Cancel
        : DeadlineStep.None;

    /// <summary>A run the worker stopped is cancelled if the user asked, otherwise timed out.</summary>
    public static Outcome StoppedOutcome(bool deadlineReached, bool cancelRequested) =>
        cancelRequested ? Outcome.Cancelled : deadlineReached ? Outcome.TimedOut : Outcome.Failed;
}
