using IdentityService.Domain;

namespace IdentityService.UnitTests.Domain;

/// <summary>T033: sign-in and sign-up throttling (FR-004, research R7).</summary>
public sealed class ThrottlePolicyTests
{
    private static readonly DateTimeOffset Now = new(2026, 11, 10, 12, 0, 0, TimeSpan.Zero);
    private static readonly ThrottlePolicy Policy = new(signUpPerHour: 5, signInClientFailures: 20);

    private static List<DateTimeOffset> Minutes(params double[] minutesAgo) =>
        minutesAgo.Select(m => Now.AddMinutes(-m)).ToList();

    [Fact]
    public void FourFailures_DoNotLockTheEmail()
    {
        Assert.Null(Policy.EmailLockedFor(Minutes(1, 2, 3, 4), Now));
    }

    [Fact]
    public void FifthFailure_LocksUntilFifteenMinutesAfterIt()
    {
        // Failures 14, 10, 6, 2 and 1 minutes ago: locked until the oldest of the five + 15 min.
        var lockedFor = Policy.EmailLockedFor(Minutes(14, 10, 6, 2, 1), Now);
        Assert.Equal(TimeSpan.FromMinutes(1), lockedFor);
    }

    [Fact]
    public void FailuresOlderThanFifteenMinutes_DoNotCount()
    {
        Assert.Null(Policy.EmailLockedFor(Minutes(16, 20, 30, 2, 1), Now));
    }

    [Fact]
    public void ManyFailures_LockUntilTheFifthMostRecentLeavesTheWindow()
    {
        var lockedFor = Policy.EmailLockedFor(Minutes(14.5, 12, 9, 8, 7, 3), Now);
        // The five most recent: 12, 9, 8, 7, 3 minutes ago; the oldest of them ends 3 min from now.
        Assert.Equal(TimeSpan.FromMinutes(3), lockedFor);
    }

    [Fact]
    public void ClientLimit_IsTwentyFailuresInFifteenMinutes()
    {
        var nineteen = Enumerable.Range(1, 19).Select(i => Now.AddSeconds(-i * 30)).ToList();
        Assert.Null(Policy.ClientLockedFor(nineteen, Now));
        var twenty = Enumerable.Range(1, 20).Select(i => Now.AddSeconds(-i * 30)).ToList();
        Assert.Equal(TimeSpan.FromMinutes(5), Policy.ClientLockedFor(twenty, Now));
    }

    [Fact]
    public void SignUp_IsLimitedToFivePerClientPerHour()
    {
        Assert.Null(Policy.SignUpLimitedFor(Minutes(50, 40, 30, 20), Now));
        Assert.Equal(TimeSpan.FromMinutes(10), Policy.SignUpLimitedFor(Minutes(50, 40, 30, 20, 10), Now));
        Assert.Null(Policy.SignUpLimitedFor(Minutes(70, 40, 30, 20, 10), Now));
    }

    [Fact]
    public void ConfiguredLimits_AreHonoured()
    {
        var relaxed = new ThrottlePolicy(signUpPerHour: 1000, signInClientFailures: 1000);
        Assert.Null(relaxed.SignUpLimitedFor(Minutes(1, 2, 3, 4, 5, 6), Now));
        // The per-email lock is not configurable.
        Assert.NotNull(relaxed.EmailLockedFor(Minutes(1, 2, 3, 4, 5), Now));
    }

    [Theory]
    [InlineData(0, 20)]
    [InlineData(-1, 20)]
    [InlineData(5, 0)]
    public void Limits_MustBePositive(int signUp, int client)
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => new ThrottlePolicy(signUp, client));
    }

    [Theory]
    [InlineData(0.5, 1)]
    [InlineData(1, 1)]
    [InlineData(60.2, 61)]
    public void RetryAfter_RoundsUpToWholeSeconds(double seconds, int expected)
    {
        Assert.Equal(expected, ThrottlePolicy.RetryAfterSeconds(TimeSpan.FromSeconds(seconds)));
    }
}
