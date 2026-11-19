using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Time.Testing;
using SandboxWorker.Application;
using SandboxWorker.Domain;

namespace SandboxWorker.UnitTests.Application;

/// <summary>
/// T048/T053/T059 at the use-case level (contracts/execution.md §1 – §7): accept checks, teardown
/// after every outcome, "finished" only after teardown, and the sweeper.
/// </summary>
public sealed class ExecuteRunTests
{
    private const string Script = "BEGIN;\nCREATE TABLE a (id bigint DEFAULT 1);\nCOMMIT;\n";
    private readonly FakeDatabase _db = new();
    private readonly FakeEvents _events = new();
    private readonly RunsInFlight _inFlight = new();
    private readonly FakeTimeProvider _clock = new(DateTimeOffset.UnixEpoch);

    private ExecuteRun Use() => new(_db, _events, _inFlight, _clock);

    private static Job NewJob(string script = Script, string? sha = null, bool redelivered = false) =>
        new(Guid.CreateVersion7(), Guid.CreateVersion7(), "corr", script, sha ?? Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(script))), 30, redelivered);

    [Fact]
    public async Task Success_StartsIntrospectsTearsDownThenFinishes()
    {
        _db.Tables = [new IntrospectedTable("public", "a", [new("id", 1, "bigint", true, "1", null)], [], [])];
        var job = NewJob();
        await Use().HandleAsync(job, default, default);

        Assert.Equal(["provision", "execute", "size", "introspect", "teardown"], _db.Calls);
        Assert.Equal(["started", "finished"], _events.Calls);
        var finished = _events.Finished!;
        Assert.Equal(Outcome.Succeeded, finished.Outcome);
        Assert.Null(finished.Failure);
        Assert.Single(finished.Result!);
        Assert.Contains(finished.Log, entry => entry.Message == "Dropped the run's database and role");
        Assert.Equal(RunDatabase.NameFor(job.RunId), _db.TornDown.Single());
        Assert.False(_inFlight.Contains(RunDatabase.NameFor(job.RunId)));
    }

    [Fact]
    public async Task Redelivered_IsReportedAsWorkerStopped_AndNeverExecuted()
    {
        await Use().HandleAsync(NewJob(redelivered: true), default, default);
        Assert.Empty(_db.Calls);
        Assert.Equal(FailureKind.WorkerStopped, _events.Finished!.Failure);
        Assert.Equal("The sandbox stopped unexpectedly", _events.Finished.Log[0].Message);
    }

    [Fact]
    public async Task CancelledBeforeItStarted_IsReportedCancelled_AndNeverProvisioned()
    {
        var cancels = new CancelledRuns(_clock);
        var job = NewJob();
        cancels.Cancel(job.RunId);
        await new ExecuteRun(_db, _events, _inFlight, _clock) { Cancels = cancels }.HandleAsync(job, default, default);
        Assert.Empty(_db.Calls);
        Assert.Equal(Outcome.Cancelled, _events.Finished!.Outcome);
        Assert.Null(_events.Finished.Failure);
        Assert.Equal("Cancelled before it started", _events.Finished.Log[0].Message);
    }

    [Fact]
    public async Task ScriptMismatch_IsRefusedWithoutExecuting()
    {
        await Use().HandleAsync(NewJob(sha: new string('0', 64)), default, default);
        Assert.Empty(_db.Calls);
        Assert.Equal(FailureKind.ScriptMismatch, _events.Finished!.Failure);
    }

    [Fact]
    public async Task DuplicateDelivery_DoesNothingButCleanUp()
    {
        _db.ProvisionResult = false;
        await Use().HandleAsync(NewJob(), default, default);
        Assert.Equal(["provision", "teardown"], _db.Calls);
        Assert.Empty(_events.Calls);
    }

    [Fact]
    public async Task SqlError_IsLoggedSanitized_WithItsLine_AndTornDown()
    {
        var job = NewJob();
        _db.Execution = new ExecutionResult(Outcome.Failed, FailureKind.SqlError,
            new DatabaseError("ERROR", "42P07", $"relation exists in {RunDatabase.NameFor(job.RunId)} at 10.0.0.9", null, null, 15), []);
        await Use().HandleAsync(job, default, default);

        var finished = _events.Finished!;
        Assert.Equal(Outcome.Failed, finished.Outcome);
        Assert.Equal(FailureKind.SqlError, finished.Failure);
        Assert.Null(finished.Result);
        var error = finished.Log.Single(entry => entry.Kind == "error");
        Assert.Equal("relation exists in run at [redacted]", error.Message);
        Assert.Equal(2, error.Line);
        Assert.Contains("teardown", _db.Calls);
        Assert.DoesNotContain("introspect", _db.Calls);
    }

    [Fact]
    public async Task TimedOut_ReportsTheLimit()
    {
        _db.Execution = new ExecutionResult(Outcome.TimedOut, FailureKind.TimeLimit, null, []);
        await Use().HandleAsync(NewJob(), default, default);
        Assert.Equal(Outcome.TimedOut, _events.Finished!.Outcome);
        Assert.Equal("30 seconds", _events.Finished.LimitReached);
    }

    [Fact]
    public async Task Cancelled_HasNoFailureCode()
    {
        _db.Execution = new ExecutionResult(Outcome.Cancelled, null, null, []);
        await Use().HandleAsync(NewJob(), default, default);
        Assert.Equal(Outcome.Cancelled, _events.Finished!.Outcome);
        Assert.Null(_events.Finished.Failure);
    }

    [Fact]
    public async Task OversizedDatabase_FailsWithSizeLimit()
    {
        _db.Size = ExecuteRun.MaxDatabaseBytes + 1;
        await Use().HandleAsync(NewJob(), default, default);
        Assert.Equal(FailureKind.SizeLimit, _events.Finished!.Failure);
        Assert.Equal("256 MiB of database size", _events.Finished.LimitReached);
        Assert.DoesNotContain("introspect", _db.Calls);
    }

    [Fact]
    public async Task AnExceptionMidRun_StillTearsDown()
    {
        _db.ThrowOnExecute = true;
        await Assert.ThrowsAsync<InvalidOperationException>(() => Use().HandleAsync(NewJob(), default, default));
        Assert.Contains("teardown", _db.Calls);
        Assert.Equal(["started"], _events.Calls);
    }

    [Fact]
    public async Task Notices_AreKeptOnlyFromNoticeAndWarning()
    {
        _db.Execution = ExecutionResult.Succeeded([
            new DatabaseError("NOTICE", "00000", "a notice", null, null, 0),
            new DatabaseError("DEBUG", "00000", "debug noise", null, null, 0),
        ]);
        await Use().HandleAsync(NewJob(), default, default);
        var notices = _events.Finished!.Log.Where(entry => entry.Kind == "notice").Select(entry => entry.Message);
        Assert.Equal(["a notice"], notices);
    }

    [Fact]
    public async Task ResultText_IsSanitized()
    {
        _db.Tables = [new IntrospectedTable("public", "a", [new("id", 1, "text", true, "'10.1.1.1'::text", null)], [new("c", "check", [], "CHECK (x <> '/etc/passwd/x')", null)], [])];
        await Use().HandleAsync(NewJob(), default, default);
        var table = _events.Finished!.Result!.Single();
        Assert.Equal("'[redacted]'::text", table.Columns[0].Default);
        Assert.Equal("CHECK (x <> '[path]')", table.Constraints[0].Definition);
    }

    [Theory]
    [InlineData(2, true)]
    [InlineData(3, false)]
    public async Task Teardown_IsRetried_AndTheRunFinishesEitherWay(int failures, bool dropped)
    {
        _db.TeardownFailures = failures;
        var reported = new List<Guid>();
        var job = NewJob();
        await new ExecuteRun(_db, _events, _inFlight, _clock) { TeardownRetryPause = TimeSpan.Zero, TeardownFailed = (id, _) => reported.Add(id) }
            .HandleAsync(job, default, default);

        Assert.Equal(Math.Min(failures + 1, ExecuteRun.TeardownAttempts), _db.Calls.Count(c => c == "teardown"));
        Assert.Equal(dropped ? 1 : 0, _db.TornDown.Count);
        Assert.Equal(dropped ? [] : [job.RunId], reported);
        Assert.Equal(Outcome.Succeeded, _events.Finished!.Outcome);
        Assert.False(_inFlight.Contains(RunDatabase.NameFor(job.RunId)));
    }

    [Fact]
    public async Task Sweep_DropsEverythingButRunsInFlight()
    {
        _db.Existing = ["run_a", "run_b"];
        _inFlight.TryAdd("run_b");
        Assert.Equal(1, await new Sweep(_db, _inFlight).RunAsync(default));
        Assert.Equal(["run_a"], _db.TornDown);
    }

    [Fact]
    public async Task Sweep_KeepsRunsYoungerThanTheLongestRun_FromAnyProcess()
    {
        var now = new DateTimeOffset(2026, 11, 12, 10, 0, 0, TimeSpan.Zero);
        var old = RunDatabase.NameFor(Guid.CreateVersion7(now.AddMinutes(-3)));
        var young = RunDatabase.NameFor(Guid.CreateVersion7(now.AddSeconds(-90)));
        var unknownAge = RunDatabase.NameFor(Guid.Parse("00000000-0000-4000-8000-000000000001"));
        _db.Existing = [old, young, unknownAge];
        _db.Connected.Add(young); // another process's live run
        Assert.Equal(2, await new Sweep(_db, _inFlight, new FixedClock(now)).RunAsync(default));
        Assert.Equal([old, unknownAge], _db.TornDown);
        Assert.Equal(now.AddSeconds(-90).ToUnixTimeMilliseconds(), Sweep.CreatedAt(young)!.Value.ToUnixTimeMilliseconds());
        Assert.Null(Sweep.CreatedAt(unknownAge));
    }

    [Fact]
    public async Task Sweep_DropsAYoungOrphan_WithNoSessionLeft_ButKeepsAConnectedOrJustProvisionedRun()
    {
        var now = new DateTimeOffset(2026, 11, 19, 10, 0, 0, TimeSpan.Zero);
        // A worker killed mid-run 30 s ago: no session left.
        var orphan = RunDatabase.NameFor(Guid.CreateVersion7(now.AddSeconds(-30)));
        // Another process's live run (the containment probe): connected.
        var live = RunDatabase.NameFor(Guid.CreateVersion7(now.AddSeconds(-30)));
        // Provisioned a moment ago, not connected yet.
        var fresh = RunDatabase.NameFor(Guid.CreateVersion7(now.AddSeconds(-2)));
        _db.Existing = [orphan, live, fresh];
        _db.Connected.Add(live);
        Assert.Equal(1, await new Sweep(_db, _inFlight, new FixedClock(now)).RunAsync(default));
        Assert.Equal([orphan], _db.TornDown);
    }

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    [Fact]
    public void RunDatabase_NamesComeFromTheRunId_AndPasswordsAreRandom()
    {
        var id = Guid.Parse("0196f0a0-0000-7000-8000-000000000001");
        Assert.Equal("run_0196f0a0000070008000000000000001", RunDatabase.NameFor(id));
        Assert.NotEqual(RunDatabase.For(id).Password, RunDatabase.For(id).Password);
        Assert.Matches("^[A-Za-z0-9_-]{43}$", RunDatabase.For(id).Password);
    }

    private sealed class FakeDatabase : ISandboxDatabase
    {
        public List<string> Calls { get; } = [];
        public List<string> TornDown { get; } = [];
        public bool ProvisionResult { get; set; } = true;
        public bool ThrowOnExecute { get; set; }
        public long Size { get; set; } = 1024;
        public ExecutionResult Execution { get; set; } = ExecutionResult.Succeeded([]);
        public IReadOnlyList<IntrospectedTable> Tables { get; set; } = [];
        public IReadOnlyList<string> Existing { get; set; } = [];

        public Task<bool> ProvisionAsync(RunDatabase run, CancellationToken cancellationToken)
        {
            Calls.Add("provision");
            return Task.FromResult(ProvisionResult);
        }

        public Task<ExecutionResult> ExecuteAsync(RunDatabase run, string script, DeadlinePolicy deadline, CancellationToken cancel, CancellationToken stopping)
        {
            Calls.Add("execute");
            return ThrowOnExecute ? throw new InvalidOperationException("boom") : Task.FromResult(Execution);
        }

        public Task<long> SizeAsync(RunDatabase run, CancellationToken cancellationToken)
        {
            Calls.Add("size");
            return Task.FromResult(Size);
        }

        public Task<IReadOnlyList<IntrospectedTable>> IntrospectAsync(RunDatabase run, CancellationToken cancellationToken)
        {
            Calls.Add("introspect");
            return Task.FromResult(Tables);
        }

        /// <summary>How many teardown calls fail before one succeeds.</summary>
        public int TeardownFailures { get; set; }

        public Task TeardownAsync(string runName, CancellationToken cancellationToken)
        {
            Calls.Add("teardown");
            if (TeardownFailures-- > 0)
            {
                throw new InvalidOperationException("teardown failed");
            }

            TornDown.Add(runName);
            return Task.CompletedTask;
        }

        public Task<IReadOnlyList<string>> ListRunNamesAsync(CancellationToken cancellationToken) => Task.FromResult(Existing);

        /// <summary>Run databases with a session connected.</summary>
        public HashSet<string> Connected { get; } = [];

        public Task<IReadOnlySet<string>> ConnectedRunNamesAsync(CancellationToken cancellationToken) => Task.FromResult<IReadOnlySet<string>>(Connected);
    }

    private sealed record FinishedEvent(Outcome Outcome, FailureKind? Failure, string? LimitReached, IReadOnlyList<LogEntryData> Log, IReadOnlyList<IntrospectedTable>? Result);

    private sealed class FakeEvents : IRunEvents
    {
        public List<string> Calls { get; } = [];
        public FinishedEvent? Finished { get; private set; }

        public Task StartedAsync(Job job, DateTimeOffset startedAt, CancellationToken cancellationToken)
        {
            Calls.Add("started");
            return Task.CompletedTask;
        }

        public Task FinishedAsync(Job job, Outcome outcome, FailureKind? failure, string? limitReached, DateTimeOffset finishedAt, IReadOnlyList<LogEntryData> log, IReadOnlyList<IntrospectedTable>? result, CancellationToken cancellationToken)
        {
            Calls.Add("finished");
            Finished = new FinishedEvent(outcome, failure, limitReached, log, result);
            return Task.CompletedTask;
        }
    }
}
