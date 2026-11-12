using SandboxOrchestrator.Domain;

namespace SandboxOrchestrator.UnitTests.Domain;

/// <summary>T065 (FR-030 – FR-032; contracts/api.md §2 step 4): the reserve script's answers and how they are answered.</summary>
public sealed class QuotaDecisionTests
{
    [Fact]
    public void Ok_IsReserved_And202()
    {
        var decision = QuotaDecision.Parse("ok");
        Assert.True(decision.IsReserved);
        Assert.Equal(202, decision.Status);
        Assert.Null(decision.Code);
        Assert.Null(decision.Message);
    }

    [Fact]
    public void AnUnfinishedRun_Is429RunQuota_InProgress()
    {
        var decision = QuotaDecision.Parse("user_active");
        Assert.Equal(429, decision.Status);
        Assert.Equal("RUN_QUOTA", decision.Code);
        Assert.Equal("You already have a run in progress.", decision.Message);
        Assert.Equal(QuotaDecision.ActiveRetrySeconds, decision.RetryAfterSeconds);
    }

    [Theory]
    [InlineData("user_hourly 61", 61, "You can start another run in 2 minutes.")]
    [InlineData("user_hourly 3599", 3599, "You can start another run in 60 minutes.")]
    [InlineData("user_hourly 30", 30, "You can start another run in 1 minute.")]
    [InlineData("user_hourly 0", 1, "You can start another run in 1 minute.")]
    public void TheHourlyLimit_Is429RunQuota_WithMinutesAndRetryAfter(string answer, int retryAfter, string message)
    {
        var decision = QuotaDecision.Parse(answer);
        Assert.Equal(429, decision.Status);
        Assert.Equal("RUN_QUOTA", decision.Code);
        Assert.Equal(retryAfter, decision.RetryAfterSeconds);
        Assert.Equal(message, decision.Message);
    }

    [Fact]
    public void AFullQueue_Is503SandboxBusy_Retry60()
    {
        var decision = QuotaDecision.Parse("busy");
        Assert.Equal(503, decision.Status);
        Assert.Equal("SANDBOX_BUSY", decision.Code);
        Assert.Equal(60, decision.RetryAfterSeconds);
        Assert.Equal("The sandbox is busy. Try again in a few minutes.", decision.Message);
    }

    [Theory]
    [InlineData("")]
    [InlineData("user_hourly")]
    [InlineData("user_hourly soon")]
    [InlineData("nope")]
    public void AnUnknownAnswer_IsAnError(string answer)
    {
        Assert.Throws<FormatException>(() => QuotaDecision.Parse(answer));
    }
}
