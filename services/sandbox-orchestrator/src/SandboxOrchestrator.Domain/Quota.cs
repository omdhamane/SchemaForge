using System.Globalization;

namespace SandboxOrchestrator.Domain;

/// <summary>What the quota reservation decided (data-model.md §4; FR-030 – FR-032).</summary>
public enum QuotaOutcome
{
    /// <summary>Reserved: the run may be prepared.</summary>
    Ok,

    /// <summary>The user already has an unfinished run (FR-030).</summary>
    UserActive,

    /// <summary>The user queued the hourly number of runs (FR-031).</summary>
    UserHourly,

    /// <summary>The queue holds the waiting limit, for everyone (FR-032).</summary>
    Busy,
}

/// <summary>
/// A quota decision and how it is answered (contracts/api.md §2 step 4): 429 <c>RUN_QUOTA</c> for
/// the user's own limits, 503 <c>SANDBOX_BUSY</c> for a full queue, each with <c>Retry-After</c>.
/// </summary>
public sealed record QuotaDecision(QuotaOutcome Outcome, int RetryAfterSeconds = 0)
{
    /// <summary>Retry-After for an unfinished run: short, because runs finish within about 30 s.</summary>
    public const int ActiveRetrySeconds = 30;

    /// <summary>Retry-After for a full queue (contracts/api.md §2).</summary>
    public const int BusyRetrySeconds = 60;

    public static readonly QuotaDecision Reserved = new(QuotaOutcome.Ok);

    /// <summary>Parses the reserve script's answer: <c>ok</c>, <c>user_active</c>, <c>user_hourly &lt;s&gt;</c> or <c>busy</c>.</summary>
    public static QuotaDecision Parse(string answer)
    {
        ArgumentNullException.ThrowIfNull(answer);
        var parts = answer.Split(' ', 2);
        return parts[0] switch
        {
            "ok" => Reserved,
            "user_active" => new QuotaDecision(QuotaOutcome.UserActive, ActiveRetrySeconds),
            "user_hourly" when parts.Length == 2 && int.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out var seconds) =>
                new QuotaDecision(QuotaOutcome.UserHourly, Math.Max(1, seconds)),
            "busy" => new QuotaDecision(QuotaOutcome.Busy, BusyRetrySeconds),
            _ => throw new FormatException($"Unknown quota answer '{answer}'."),
        };
    }

    public bool IsReserved => Outcome == QuotaOutcome.Ok;

    /// <summary>The HTTP status of the refusal (202 when reserved).</summary>
    public int Status => Outcome switch
    {
        QuotaOutcome.Ok => 202,
        QuotaOutcome.Busy => 503,
        _ => 429,
    };

    /// <summary>The error code of the refusal, or null when reserved.</summary>
    public string? Code => Outcome switch
    {
        QuotaOutcome.Ok => null,
        QuotaOutcome.Busy => "SANDBOX_BUSY",
        _ => "RUN_QUOTA",
    };

    /// <summary>The user-facing message (FR-030 – FR-032).</summary>
    public string? Message => Outcome switch
    {
        QuotaOutcome.Ok => null,
        QuotaOutcome.UserActive => "You already have a run in progress.",
        QuotaOutcome.UserHourly => $"You can start another run in {Minutes(RetryAfterSeconds)}.",
        _ => "The sandbox is busy. Try again in a few minutes.",
    };

    private static string Minutes(int seconds)
    {
        var minutes = (int)Math.Ceiling(seconds / 60.0);
        return minutes <= 1 ? "1 minute" : $"{minutes} minutes";
    }
}
