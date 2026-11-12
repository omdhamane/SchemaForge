using Microsoft.Extensions.Time.Testing;
using SandboxWorker.Application;

namespace SandboxWorker.UnitTests.Application;

/// <summary>T076/T078 (FR-026; contracts/execution.md §1): the worker's cancelled-run set.</summary>
public sealed class CancelledRunsTests
{
    private readonly FakeTimeProvider _clock = new(DateTimeOffset.UnixEpoch);

    [Fact]
    public void ACancelledRun_StaysCancelledFor10Minutes()
    {
        var cancels = new CancelledRuns(_clock);
        var id = Guid.CreateVersion7();
        Assert.False(cancels.IsCancelled(id));
        cancels.Cancel(id);
        _clock.Advance(TimeSpan.FromMinutes(9));
        Assert.True(cancels.IsCancelled(id));
        _clock.Advance(TimeSpan.FromMinutes(2));
        Assert.False(cancels.IsCancelled(id));
    }

    [Fact]
    public void ACancel_StopsTheRunningRun_AndOnlyIt()
    {
        var cancels = new CancelledRuns(_clock);
        var mine = Guid.CreateVersion7();
        var other = Guid.CreateVersion7();
        using var tracked = cancels.Track(mine);
        using var untouched = cancels.Track(other);
        cancels.Cancel(mine);
        Assert.True(tracked.Token.IsCancellationRequested);
        Assert.False(untouched.Token.IsCancellationRequested);
    }

    [Fact]
    public void TrackingARunThatIsAlreadyCancelled_IsCancelledAtOnce()
    {
        var cancels = new CancelledRuns(_clock);
        var id = Guid.CreateVersion7();
        cancels.Cancel(id);
        using var tracked = cancels.Track(id);
        Assert.True(tracked.Token.IsCancellationRequested);
    }

    [Fact]
    public void ACancelAfterTheRunFinished_ChangesNothing()
    {
        var cancels = new CancelledRuns(_clock);
        var id = Guid.CreateVersion7();
        var tracked = cancels.Track(id);
        var token = tracked.Token;
        tracked.Dispose();
        cancels.Cancel(id);
        Assert.False(token.IsCancellationRequested);
    }
}
