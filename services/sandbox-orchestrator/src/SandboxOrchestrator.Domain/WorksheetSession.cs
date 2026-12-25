using System.Globalization;

namespace SandboxOrchestrator.Domain;

/// <summary>A column of a worksheet table: its name and PostgreSQL type name (feature 018).</summary>
public sealed record WorksheetColumnInfo(string Name, string Type);

/// <summary>A table in schema public of a worksheet session's database.</summary>
public sealed record WorksheetTableInfo(string Name, IReadOnlyList<WorksheetColumnInfo> Columns);

/// <summary>
/// A worksheet session (feature 018, ADR-0018): an API-session-like sandbox database cloned from
/// the hardened worksheet template, with a read-only role, held by one worker for at most
/// <see cref="WorksheetLimits.Lifetime"/>. The end reasons are those of API sessions.
/// </summary>
public sealed record WorksheetSession(
    Guid Id,
    OwnerId Owner,
    Guid ProjectId,
    int Revision,
    string WorkerId,
    DateTimeOffset CreatedAt,
    DateTimeOffset ExpiresAt,
    DateTimeOffset? EndedAt,
    ApiEndReason? EndReason,
    IReadOnlyList<WorksheetTableInfo> Tables)
{
    public bool IsEnded(DateTimeOffset now) => EndedAt is not null || now >= ExpiresAt;

    public WorksheetSession End(ApiEndReason reason, DateTimeOffset now) =>
        EndedAt is not null ? this : this with { EndedAt = now < ExpiresAt ? now : ExpiresAt, EndReason = now < ExpiresAt ? reason : ApiEndReason.Expired };
}

/// <summary>The worksheet limits (spec FR-006, FR-021, FR-030 – FR-032); every one is a setting.</summary>
public sealed record WorksheetLimits(
    TimeSpan Lifetime,
    int ActivePerUser,
    int SessionsPerHour,
    int ScriptSeconds,
    int TimeoutMs,
    int MaxRows,
    int MaxBytes,
    int MaxQueryBytes,
    int QueriesPerHour,
    int ConcurrentPerUser,
    int ConcurrentPerWorker)
{
    /// <summary>The longest timeout a query may have (FR-021; the contract's 1000 – 30000 ms).</summary>
    public const int MaxTimeoutMs = 30_000;

    /// <summary>The body limit of a query request: the SQL limit plus JSON escaping and framing.</summary>
    public const int MaxQueryRequestBytes = 256 * 1024;

    public static readonly WorksheetLimits Default = new(
        Lifetime: ApiSessionLimits.MaxLifetime,
        ActivePerUser: 1,
        SessionsPerHour: 10,
        ScriptSeconds: 30,
        TimeoutMs: MaxTimeoutMs,
        MaxRows: 10_000,
        MaxBytes: 5 * 1024 * 1024,
        MaxQueryBytes: 100 * 1024,
        QueriesPerHour: 60,
        ConcurrentPerUser: 2,
        ConcurrentPerWorker: 4);

    /// <summary>How long the orchestrator waits for a query's answer: the timeout, the watchdog's 2 s and margin.</summary>
    public TimeSpan QueryWait => TimeSpan.FromMilliseconds(TimeoutMs + 10_000);

    /// <summary>How long it waits for a start: the script's deadline plus provisioning and introspection.</summary>
    public TimeSpan StartWait => TimeSpan.FromSeconds(ScriptSeconds + 15);
}

public enum WorksheetQuotaOutcome
{
    Ok,

    /// <summary>The user already has an active worksheet session.</summary>
    Active,

    /// <summary>The user started the hourly number of sessions.</summary>
    Hourly,

    /// <summary>The user ran the hourly number of queries.</summary>
    Queries,

    /// <summary>The user has the per-user number of queries running.</summary>
    Busy,

    /// <summary>The session's worker has its per-worker number of queries running.</summary>
    Capacity,
}

/// <summary>A worksheet quota decision and how it is answered (429 or 503, with Retry-After).</summary>
public sealed record WorksheetQuotaDecision(WorksheetQuotaOutcome Outcome, int RetryAfterSeconds = 0)
{
    public const int BusyRetrySeconds = 2;

    public static readonly WorksheetQuotaDecision Allowed = new(WorksheetQuotaOutcome.Ok);

    public bool IsAllowed => Outcome == WorksheetQuotaOutcome.Ok;

    public int Status => Outcome == WorksheetQuotaOutcome.Capacity ? 503 : 429;

    public string? Code => Outcome switch
    {
        WorksheetQuotaOutcome.Ok => null,
        WorksheetQuotaOutcome.Active or WorksheetQuotaOutcome.Hourly => "WORKSHEET_SESSION_QUOTA",
        WorksheetQuotaOutcome.Queries => "WORKSHEET_QUERY_QUOTA",
        WorksheetQuotaOutcome.Busy => "WORKSHEET_BUSY",
        _ => "WORKSHEET_CAPACITY",
    };

    public string? Message => Outcome switch
    {
        WorksheetQuotaOutcome.Ok => null,
        WorksheetQuotaOutcome.Active => "You already have a worksheet session. End it before you start another.",
        WorksheetQuotaOutcome.Hourly => $"You can start another worksheet session in {Minutes(RetryAfterSeconds)}.",
        WorksheetQuotaOutcome.Queries => $"You can run another query in {Minutes(RetryAfterSeconds)}.",
        WorksheetQuotaOutcome.Busy => "Too many of your queries are running. Wait for one to finish.",
        _ => "The sandbox is running as many queries as it can. Try again in a moment.",
    };

    /// <summary>Parses a reserve script's answer: <c>ok</c>, <c>active</c>, <c>busy</c>, <c>capacity</c>, <c>hourly &lt;s&gt;</c> or <c>queries &lt;s&gt;</c>.</summary>
    public static WorksheetQuotaDecision Parse(string answer)
    {
        ArgumentNullException.ThrowIfNull(answer);
        var parts = answer.Split(' ', 2);
        int Seconds() => parts.Length == 2 && int.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out var s)
            ? Math.Max(1, s)
            : throw new FormatException($"Unknown quota answer '{answer}'.");
        return parts[0] switch
        {
            "ok" => Allowed,
            "active" => new WorksheetQuotaDecision(WorksheetQuotaOutcome.Active, 60),
            "busy" => new WorksheetQuotaDecision(WorksheetQuotaOutcome.Busy, BusyRetrySeconds),
            "capacity" => new WorksheetQuotaDecision(WorksheetQuotaOutcome.Capacity, BusyRetrySeconds),
            "hourly" => new WorksheetQuotaDecision(WorksheetQuotaOutcome.Hourly, Seconds()),
            "queries" => new WorksheetQuotaDecision(WorksheetQuotaOutcome.Queries, Seconds()),
            _ => throw new FormatException($"Unknown quota answer '{answer}'."),
        };
    }

    private static string Minutes(int seconds)
    {
        var minutes = (int)Math.Ceiling(seconds / 60.0);
        return minutes <= 1 ? "1 minute" : $"{minutes} minutes";
    }
}
