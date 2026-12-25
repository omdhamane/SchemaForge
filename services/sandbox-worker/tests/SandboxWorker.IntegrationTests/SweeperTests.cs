using SandboxWorker.Application;
using SandboxWorker.Infrastructure.Database;
using SandboxWorker.IntegrationTests.Support;

namespace SandboxWorker.IntegrationTests;

/// <summary>
/// Tests that sweep the whole sandbox server. They run alone, after the parallel tests: a sweep
/// drops every idle run database older than its grace period, which includes the long-lived,
/// idle worksheet sessions other test classes share (feature 018).
/// </summary>
[CollectionDefinition(nameof(ServerWideTests), DisableParallelization = true)]
public sealed class ServerWideTests;

/// <summary>T059: the sweeper (contracts/execution.md §6).</summary>
[Collection(nameof(ServerWideTests))]
public sealed class SweeperTests(SandboxDbFixture db)
{
    private readonly NpgsqlSandboxDatabase _database = new(db.Settings, TimeProvider.System);

    [Fact]
    public async Task Sweeper_DropsLeftovers_ButNotRunsInFlight_OrRecentRuns()
    {
        // A leftover from 10 minutes ago, one held by this worker, and a fresh one another process
        // (here: the test itself) is using.
        var left = RunDatabase.For(Guid.CreateVersion7(DateTimeOffset.UtcNow.AddMinutes(-10)));
        var held = RunDatabase.For(Guid.CreateVersion7(DateTimeOffset.UtcNow.AddMinutes(-10)));
        var recent = RunDatabase.For(Guid.CreateVersion7());
        await _database.ProvisionAsync(recent, default);
        // A worker killed mid-run 30 s ago leaves a run nobody is connected to: an orphan.
        var abandoned = RunDatabase.For(Guid.CreateVersion7(DateTimeOffset.UtcNow.AddSeconds(-30)));
        await _database.ProvisionAsync(abandoned, default);
        await _database.ProvisionAsync(left, default);
        await _database.ProvisionAsync(held, default);
        var inFlight = new RunsInFlight();
        inFlight.TryAdd(held.Name);
        try
        {
            // At least this test's two; idle runs other tests left behind (the shared worksheet
            // sessions) go too.
            Assert.InRange(await new Sweep(_database, inFlight).RunAsync(default), 2, int.MaxValue);
            var names = await _database.ListRunNamesAsync(default);
            Assert.DoesNotContain(left.Name, names);
            Assert.DoesNotContain(abandoned.Name, names);
            Assert.Contains(held.Name, names);
            Assert.Contains(recent.Name, names);
        }
        finally
        {
            await _database.TeardownAsync(held.Name, default);
            await _database.TeardownAsync(recent.Name, default);
        }
    }
}
