namespace SandboxOrchestrator.Domain;

/// <summary>A column of a session's table, as the worker read it from the catalog (feature 013).</summary>
public sealed record ApiColumnInfo(string Name, string Type, bool Nullable, bool Generated);

/// <summary>A table of a session: its path in the generated API, columns and primary key.</summary>
public sealed record ApiTableInfo(string Schema, string Name, string Path, IReadOnlyList<ApiColumnInfo> Columns, IReadOnlyList<string> PrimaryKey);

public enum ApiEndReason
{
    /// <summary>The user ended it, or closed the playground.</summary>
    Closed,

    /// <summary>Its 15 minutes passed.</summary>
    Expired,

    /// <summary>Its worker no longer holds it (the worker restarted).</summary>
    Lost,
}

public static class ApiEndReasons
{
    public static string Name(ApiEndReason reason) => reason switch
    {
        ApiEndReason.Closed => "closed",
        ApiEndReason.Expired => "expired",
        _ => "lost",
    };

    public static ApiEndReason? Parse(string? name) => name switch
    {
        "closed" => ApiEndReason.Closed,
        "expired" => ApiEndReason.Expired,
        "lost" => ApiEndReason.Lost,
        _ => null,
    };
}

/// <summary>
/// An API session (feature 013; ADR-0012, ADR-0017): a sandbox database with a revision's schema
/// and rows, held by one worker, for at most <see cref="ApiSessionLimits.Lifetime"/> from its start.
/// </summary>
public sealed record ApiSession(
    Guid Id,
    OwnerId Owner,
    Guid ProjectId,
    int Revision,
    string WorkerId,
    DateTimeOffset CreatedAt,
    DateTimeOffset ExpiresAt,
    DateTimeOffset? EndedAt,
    ApiEndReason? EndReason,
    IReadOnlyList<ApiTableInfo> Tables)
{
    /// <summary>Ended on request or loss, or past its expiry (even before the reaper marks it).</summary>
    public bool IsEnded(DateTimeOffset now) => EndedAt is not null || now >= ExpiresAt;

    /// <summary>The session as ended (unchanged when it already is).</summary>
    public ApiSession End(ApiEndReason reason, DateTimeOffset now) =>
        EndedAt is not null ? this : this with { EndedAt = now < ExpiresAt ? now : ExpiresAt, EndReason = now < ExpiresAt ? reason : ApiEndReason.Expired };
}

/// <summary>The limits of API sessions (spec FR-006, FR-020, FR-021; clarification 4).</summary>
public sealed record ApiSessionLimits(
    TimeSpan Lifetime,
    int ActivePerUser,
    int SessionsPerHour,
    int RequestsPerMinute,
    int RequestTimeoutMs,
    int MaxRequestBytes,
    int MaxResponseBytes,
    int MaxRows,
    int ScriptSeconds)
{
    /// <summary>The longest lifetime ADR-0012 allows.</summary>
    public static readonly TimeSpan MaxLifetime = TimeSpan.FromMinutes(15);

    public static readonly ApiSessionLimits Default = new(
        Lifetime: MaxLifetime,
        ActivePerUser: 1,
        SessionsPerHour: 10,
        RequestsPerMinute: 120,
        RequestTimeoutMs: 5000,
        MaxRequestBytes: 64 * 1024,
        MaxResponseBytes: 256 * 1024,
        MaxRows: 100,
        ScriptSeconds: 30);

    /// <summary>How long the orchestrator waits for a call's answer: the statement timeout plus margin.</summary>
    public TimeSpan CallWait => TimeSpan.FromMilliseconds(RequestTimeoutMs + 3000);

    /// <summary>How long it waits for a start: the script's deadline plus provisioning and introspection.</summary>
    public TimeSpan StartWait => TimeSpan.FromSeconds(ScriptSeconds + 15);
}

public enum ApiQuotaOutcome
{
    Ok,

    /// <summary>The user already has an active session.</summary>
    Active,

    /// <summary>The user started the hourly number of sessions.</summary>
    Hourly,

    /// <summary>The user sent the per-minute number of requests.</summary>
    Requests,
}

/// <summary>A quota decision for sessions or requests, and how it is answered (429 with Retry-After).</summary>
public sealed record ApiQuotaDecision(ApiQuotaOutcome Outcome, int RetryAfterSeconds = 0)
{
    public static readonly ApiQuotaDecision Allowed = new(ApiQuotaOutcome.Ok);

    public bool IsAllowed => Outcome == ApiQuotaOutcome.Ok;

    public string? Code => Outcome switch
    {
        ApiQuotaOutcome.Ok => null,
        ApiQuotaOutcome.Requests => "API_REQUEST_QUOTA",
        _ => "API_SESSION_QUOTA",
    };

    public string? Message => Outcome switch
    {
        ApiQuotaOutcome.Ok => null,
        ApiQuotaOutcome.Active => "You already have an API session. End it before you start another.",
        ApiQuotaOutcome.Hourly => $"You can start another API session in {Minutes(RetryAfterSeconds)}.",
        _ => "Too many API requests in a minute. Wait a moment and send again.",
    };

    /// <summary>Parses the reserve script's answer: <c>ok</c>, <c>active</c> or <c>hourly &lt;s&gt;</c>.</summary>
    public static ApiQuotaDecision Parse(string answer)
    {
        ArgumentNullException.ThrowIfNull(answer);
        var parts = answer.Split(' ', 2);
        return parts[0] switch
        {
            "ok" => Allowed,
            "active" => new ApiQuotaDecision(ApiQuotaOutcome.Active, 60),
            "hourly" when parts.Length == 2 && int.TryParse(parts[1], System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var seconds) =>
                new ApiQuotaDecision(ApiQuotaOutcome.Hourly, Math.Max(1, seconds)),
            _ => throw new FormatException($"Unknown quota answer '{answer}'."),
        };
    }

    private static string Minutes(int seconds)
    {
        var minutes = (int)Math.Ceiling(seconds / 60.0);
        return minutes <= 1 ? "1 minute" : $"{minutes} minutes";
    }
}
