using SandboxOrchestrator.Domain;

namespace SandboxOrchestrator.UnitTests.Domain;

/// <summary>T030 (data-model.md §1, §3; FR-020, FR-024): a run's statuses and transitions.</summary>
public sealed class RunTests
{
    private static readonly DateTimeOffset Queued = new(2026, 11, 12, 10, 0, 0, TimeSpan.Zero);

    private static Run NewRun() => Run.Create(
        Guid.CreateVersion7(),
        OwnerId.FromVerifiedSubject(Guid.CreateVersion7().ToString())!.Value,
        Guid.CreateVersion7(),
        revision: 3,
        scriptSha256: new string('a', 64),
        scriptBytes: 120,
        correlationId: "corr-1",
        queuedAt: Queued);

    [Fact]
    public void Create_IsQueued_WithASafetyExpiryOfOneHour()
    {
        var run = NewRun();
        Assert.Equal(RunStatus.Queued, run.Status);
        Assert.Null(run.StartedAt);
        Assert.Null(run.FinishedAt);
        Assert.Equal(Queued.AddHours(1), run.ExpiresAt);
    }

    [Fact]
    public void Create_RefusesInvalidFields()
    {
        var owner = OwnerId.FromVerifiedSubject(Guid.CreateVersion7().ToString())!.Value;
        Assert.Throws<ArgumentOutOfRangeException>(() => Run.Create(Guid.CreateVersion7(), owner, Guid.CreateVersion7(), 0, new string('a', 64), 1, "c", Queued));
        Assert.Throws<ArgumentException>(() => Run.Create(Guid.CreateVersion7(), owner, Guid.CreateVersion7(), 1, "ABC", 1, "c", Queued));
        Assert.Throws<ArgumentOutOfRangeException>(() => Run.Create(Guid.CreateVersion7(), owner, Guid.CreateVersion7(), 1, new string('a', 64), -1, "c", Queued));
    }

    [Fact]
    public void Start_MovesQueuedToRunning()
    {
        var started = Queued.AddSeconds(2);
        var run = NewRun().Start(started);
        Assert.NotNull(run);
        Assert.Equal(RunStatus.Running, run.Status);
        Assert.Equal(started, run.StartedAt);
    }

    [Theory]
    [InlineData(RunStatus.Succeeded, null)]
    [InlineData(RunStatus.Failed, FailureCode.SqlError)]
    [InlineData(RunStatus.TimedOut, FailureCode.TimeLimit)]
    [InlineData(RunStatus.Cancelled, null)]
    public void Finish_FromRunning_IsFinal_AndExpiresADayLater(RunStatus status, FailureCode? failure)
    {
        var finished = Queued.AddSeconds(9);
        var run = NewRun().Start(Queued.AddSeconds(2))!.Finish(status, failure, failure is null ? null : "30 seconds", finished);
        Assert.NotNull(run);
        Assert.Equal(status, run.Status);
        Assert.Equal(failure, run.FailureCode);
        Assert.Equal(finished, run.FinishedAt);
        Assert.Equal(finished.AddHours(24), run.ExpiresAt);
        Assert.True(run.IsFinished);
        Assert.Equal(TimeSpan.FromSeconds(7), run.Duration);
    }

    [Theory]
    [InlineData(FailureCode.WorkerStopped)]
    [InlineData(FailureCode.ScriptMismatch)]
    [InlineData(FailureCode.QueueExpired)]
    public void Finish_FromQueued_IsAllowedForFailuresThatNeverStarted(FailureCode failure)
    {
        var run = NewRun().Finish(RunStatus.Failed, failure, null, Queued.AddSeconds(1));
        Assert.NotNull(run);
        Assert.Equal(RunStatus.Failed, run.Status);
        Assert.Null(run.StartedAt);
    }

    [Fact]
    public void Finish_FromQueued_AsCancelled_IsAllowed()
    {
        Assert.Equal(RunStatus.Cancelled, NewRun().Finish(RunStatus.Cancelled, null, null, Queued.AddSeconds(1))!.Status);
    }

    [Theory]
    [InlineData(RunStatus.Succeeded)]
    [InlineData(RunStatus.TimedOut)]
    public void Finish_FromQueued_AsAnOutcomeThatNeedsAStart_IsRefused(RunStatus status)
    {
        Assert.Null(NewRun().Finish(status, status == RunStatus.TimedOut ? FailureCode.TimeLimit : null, null, Queued.AddSeconds(1)));
    }

    [Fact]
    public void FinalStates_AreFinal_DuplicateOrLateEventsChangeNothing()
    {
        var done = NewRun().Start(Queued.AddSeconds(1))!.Finish(RunStatus.Succeeded, null, null, Queued.AddSeconds(5))!;
        Assert.Null(done.Start(Queued.AddSeconds(6)));
        Assert.Null(done.Finish(RunStatus.Failed, FailureCode.SqlError, null, Queued.AddSeconds(7)));
        Assert.Null(done.Finish(RunStatus.Succeeded, null, null, Queued.AddSeconds(7)));
        Assert.Null(NewRun().Start(Queued.AddSeconds(1))!.Start(Queued.AddSeconds(2)));
    }

    [Fact]
    public void Finish_ToQueuedOrRunning_IsRefused()
    {
        Assert.Throws<ArgumentException>(() => NewRun().Finish(RunStatus.Running, null, null, Queued));
        Assert.Throws<ArgumentException>(() => NewRun().Finish(RunStatus.Queued, null, null, Queued));
    }

    [Fact]
    public void FailedAndTimedOut_NeedAFailureCode_OtherOutcomesHaveNone()
    {
        var running = NewRun().Start(Queued.AddSeconds(1))!;
        Assert.Throws<ArgumentException>(() => running.Finish(RunStatus.Failed, null, null, Queued.AddSeconds(2)));
        Assert.Throws<ArgumentException>(() => running.Finish(RunStatus.Succeeded, FailureCode.SqlError, null, Queued.AddSeconds(2)));
    }

    [Theory]
    [InlineData(RunStatus.Queued, "queued")]
    [InlineData(RunStatus.Running, "running")]
    [InlineData(RunStatus.Succeeded, "succeeded")]
    [InlineData(RunStatus.Failed, "failed")]
    [InlineData(RunStatus.TimedOut, "timedOut")]
    [InlineData(RunStatus.Cancelled, "cancelled")]
    public void StatusNames_MatchTheContract(RunStatus status, string name)
    {
        Assert.Equal(name, RunStatuses.Name(status));
        Assert.Equal(status, RunStatuses.Parse(name));
    }

    [Theory]
    [InlineData(FailureCode.SqlError, "SQL_ERROR")]
    [InlineData(FailureCode.TimeLimit, "TIME_LIMIT")]
    [InlineData(FailureCode.DiskLimit, "DISK_LIMIT")]
    [InlineData(FailureCode.SizeLimit, "SIZE_LIMIT")]
    [InlineData(FailureCode.MemoryLimit, "MEMORY_LIMIT")]
    [InlineData(FailureCode.ScriptMismatch, "SCRIPT_MISMATCH")]
    [InlineData(FailureCode.WorkerStopped, "WORKER_STOPPED")]
    [InlineData(FailureCode.QueueExpired, "QUEUE_EXPIRED")]
    public void FailureCodeNames_MatchTheContract(FailureCode code, string name)
    {
        Assert.Equal(name, FailureCodes.Name(code));
        Assert.Equal(code, FailureCodes.Parse(name));
    }

    [Fact]
    public void UnknownNames_AreRefused()
    {
        Assert.Null(RunStatuses.Parse("done"));
        Assert.Null(FailureCodes.Parse("OOPS"));
    }

    [Fact]
    public void Limits_HaveTheSpecDefaults()
    {
        var limits = RunLimits.Default;
        Assert.Equal(30, limits.TimeSeconds);
        Assert.Equal(2, limits.Concurrent);
        Assert.Equal(1, limits.UnfinishedPerUser);
        Assert.Equal(20, limits.RunsPerHour);
        Assert.Equal(50, limits.Waiting);
        Assert.Equal(TimeSpan.FromHours(24), limits.Retention);
        Assert.Equal(64 * 1024, limits.LogBytes);
    }
}
