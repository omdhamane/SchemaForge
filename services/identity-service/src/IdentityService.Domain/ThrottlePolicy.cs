namespace IdentityService.Domain;

/// <summary>
/// Sign-in and sign-up throttling (FR-004, research R7).
/// <list type="bullet">
/// <item>Per email: 5 failures within 15 minutes lock the email until the oldest of those five is
/// 15 minutes old. Not configurable.</item>
/// <item>Per client: <c>signInClientFailures</c> failures within 15 minutes (default 20).</item>
/// <item>Sign-up per client: <c>signUpPerHour</c> attempts within one hour (default 5).</item>
/// </list>
/// Each method returns how long the caller must wait, or null when the attempt may go ahead.
/// </summary>
public sealed class ThrottlePolicy
{
    public const int EmailFailureLimit = 5;
    public static readonly TimeSpan FailureWindow = TimeSpan.FromMinutes(15);
    public static readonly TimeSpan SignUpWindow = TimeSpan.FromHours(1);
    public const int DefaultSignUpPerHour = 5;
    public const int DefaultSignInClientFailures = 20;

    public ThrottlePolicy(int signUpPerHour = DefaultSignUpPerHour, int signInClientFailures = DefaultSignInClientFailures)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(signUpPerHour);
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(signInClientFailures);
        SignUpPerHour = signUpPerHour;
        SignInClientFailures = signInClientFailures;
    }

    public int SignUpPerHour { get; }
    public int SignInClientFailures { get; }

    // An instance method like the configurable checks, so callers treat all three alike.
#pragma warning disable CA1822
    public TimeSpan? EmailLockedFor(IEnumerable<DateTimeOffset> failures, DateTimeOffset now) =>
        WaitFor(failures, now, EmailFailureLimit, FailureWindow);
#pragma warning restore CA1822

    public TimeSpan? ClientLockedFor(IEnumerable<DateTimeOffset> failures, DateTimeOffset now) =>
        WaitFor(failures, now, SignInClientFailures, FailureWindow);

    public TimeSpan? SignUpLimitedFor(IEnumerable<DateTimeOffset> attempts, DateTimeOffset now) =>
        WaitFor(attempts, now, SignUpPerHour, SignUpWindow);

    /// <summary>Whole seconds for <c>Retry-After</c>, rounded up, at least 1.</summary>
    public static int RetryAfterSeconds(TimeSpan wait) => Math.Max(1, (int)Math.Ceiling(wait.TotalSeconds));

    /// <summary>
    /// With at least <paramref name="limit"/> events inside the window, the caller waits until the
    /// oldest of the most recent <paramref name="limit"/> events leaves the window.
    /// </summary>
    private static TimeSpan? WaitFor(IEnumerable<DateTimeOffset> events, DateTimeOffset now, int limit, TimeSpan window)
    {
        var recent = events.Where(e => e > now - window && e <= now).OrderDescending().Take(limit).ToList();
        if (recent.Count < limit)
        {
            return null;
        }

        var wait = recent[^1] + window - now;
        return wait > TimeSpan.Zero ? wait : null;
    }
}
