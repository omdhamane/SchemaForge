using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Time.Testing;
using SandboxWorker.Application;
using SandboxWorker.Domain;

namespace SandboxWorker.UnitTests.Application;

/// <summary>
/// T017 (feature 018; FR-002 – FR-004, FR-025, FR-031): a worksheet session is provisioned from
/// the hardened template with its read-only role, runs queries within the per-session and
/// per-worker limits, cancels them, and is torn down on end and at expiry.
/// </summary>
public sealed class WorksheetSessionsTests
{
    private const string Script = "BEGIN;\nCREATE TABLE a (id bigint PRIMARY KEY);\nCOMMIT;\n";
    private readonly FakeDatabase _db = new();
    private readonly RunsInFlight _inFlight = new();
    private readonly FakeTimeProvider _clock = new(DateTimeOffset.UnixEpoch);

    private WorksheetSessions Use(int perWorker = 4) => new(_db, _db, _inFlight, _clock, perWorker);

    private static WorksheetSessionStart Start(Guid id, string? sha = null) =>
        new(id, Script, sha ?? Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(Script))), 900, 30, WorksheetLimits.Default);

    public WorksheetSessionsTests()
    {
        _db.Tables =
        [
            new IntrospectedTable("public", "b", [new("y", 2, "text", true, null, null), new("x", 1, "integer", false, null, null)], [], []),
            new IntrospectedTable("public", "a", [new("id", 1, "bigint", false, null, null)], [], []),
            new IntrospectedTable("other", "c", [new("id", 1, "bigint", false, null, null)], [], []),
        ];
    }

    private async Task<(WorksheetSessions Sessions, Guid Id)> ReadyAsync(int perWorker = 4)
    {
        var sessions = Use(perWorker);
        var id = Guid.CreateVersion7();
        Assert.True((await sessions.StartAsync(Start(id), default)).Ready);
        return (sessions, id);
    }

    [Fact]
    public async Task Start_UsesTheTemplate_CreatesTheReader_AndListsPublicTables()
    {
        var sessions = Use();
        var id = Guid.CreateVersion7();
        var result = await sessions.StartAsync(Start(id), default);

        Assert.True(result.Ready);
        Assert.Equal(["provision-worksheet", "execute", "size", "reader", "introspect"], _db.Calls);
        Assert.Equal(WorksheetReader.NameFor(id), _db.Reader!.Name);
        Assert.Equal(["a", "b"], result.Tables.Select(t => t.Name));
        Assert.Equal(["x", "y"], result.Tables[1].Columns.Select(c => c.Name));
        Assert.True(_inFlight.Contains(RunDatabase.NameFor(id)));
    }

    [Fact]
    public async Task Start_AMismatchedScript_IsNeverProvisioned()
    {
        var result = await Use().StartAsync(Start(Guid.CreateVersion7(), new string('0', 64)), default);
        Assert.False(result.Ready);
        Assert.Empty(_db.Calls);
    }

    [Fact]
    public async Task Start_AFailedScript_IsTornDown()
    {
        _db.Execution = new ExecutionResult(Outcome.Failed, FailureKind.SqlError, new DatabaseError("ERROR", "42601", "syntax error", null, null, 14), []);
        var id = Guid.CreateVersion7();
        var result = await Use().StartAsync(Start(id), default);
        Assert.False(result.Ready);
        Assert.Equal(RunDatabase.NameFor(id), Assert.Single(_db.TornDown));
        Assert.False(_inFlight.Contains(RunDatabase.NameFor(id)));
    }

    [Fact]
    public async Task Query_RunsAsTheReader()
    {
        var (sessions, id) = await ReadyAsync();
        var outcome = await sessions.QueryAsync(id, Guid.NewGuid(), "SELECT 1", default);
        Assert.Null(outcome.Failure);
        Assert.Equal("SELECT 1", _db.LastSql);
        Assert.Equal(WorksheetReader.NameFor(id), _db.LastReader);
    }

    [Fact]
    public async Task Query_UnknownOrExpiredSession_IsEnded()
    {
        var (sessions, id) = await ReadyAsync();
        Assert.Equal("WORKSHEET_SESSION_ENDED", (await sessions.QueryAsync(Guid.NewGuid(), Guid.NewGuid(), "SELECT 1", default)).Failure!.Code);
        _clock.Advance(TimeSpan.FromSeconds(901));
        Assert.Equal("WORKSHEET_SESSION_ENDED", (await sessions.QueryAsync(id, Guid.NewGuid(), "SELECT 1", default)).Failure!.Code);
        Assert.Single(_db.TornDown);
    }

    [Fact]
    public async Task Query_BeyondThePerSessionLimit_IsBusy()
    {
        var (sessions, id) = await ReadyAsync();
        _db.Hold = new TaskCompletionSource();
        var first = sessions.QueryAsync(id, Guid.NewGuid(), "SELECT 1", default);
        var second = sessions.QueryAsync(id, Guid.NewGuid(), "SELECT 2", default);
        var third = await sessions.QueryAsync(id, Guid.NewGuid(), "SELECT 3", default);
        Assert.Equal("WORKSHEET_BUSY", third.Failure!.Code);
        _db.Hold.SetResult();
        Assert.Null((await first).Failure);
        Assert.Null((await second).Failure);
    }

    [Fact]
    public async Task Query_BeyondThePerWorkerBudget_IsRefusedAtOnce()
    {
        var sessions = Use(perWorker: 1);
        var a = Guid.CreateVersion7();
        var b = Guid.CreateVersion7();
        await sessions.StartAsync(Start(a), default);
        await sessions.StartAsync(Start(b), default);
        _db.Hold = new TaskCompletionSource();
        var running = sessions.QueryAsync(a, Guid.NewGuid(), "SELECT 1", default);
        Assert.Equal(1, sessions.Running);
        Assert.Equal("WORKSHEET_CAPACITY", (await sessions.QueryAsync(b, Guid.NewGuid(), "SELECT 1", default)).Failure!.Code);
        _db.Hold.SetResult();
        await running;
        Assert.Equal(0, sessions.Running);
        Assert.Null((await sessions.QueryAsync(b, Guid.NewGuid(), "SELECT 1", default)).Failure);
    }

    [Fact]
    public async Task Cancel_StopsTheRunningQuery()
    {
        var (sessions, id) = await ReadyAsync();
        _db.Hold = new TaskCompletionSource();
        var queryId = Guid.NewGuid();
        var running = sessions.QueryAsync(id, queryId, "SELECT pg_sleep(60)", default);
        Assert.True(sessions.Cancel(id, queryId));
        Assert.Equal("QUERY_CANCELLED", (await running).Failure!.Code);
        Assert.False(sessions.Cancel(id, queryId));
    }

    [Fact]
    public async Task End_StopsQueries_AndDropsEverything()
    {
        var (sessions, id) = await ReadyAsync();
        _db.Hold = new TaskCompletionSource();
        var running = sessions.QueryAsync(id, Guid.NewGuid(), "SELECT 1", default);
        Assert.True(await sessions.EndAsync(id));
        Assert.Equal("WORKSHEET_SESSION_ENDED", (await running).Failure!.Code);
        Assert.Equal(RunDatabase.NameFor(id), Assert.Single(_db.TornDown));
        Assert.False(_inFlight.Contains(RunDatabase.NameFor(id)));
        Assert.False(await sessions.EndAsync(id));
    }

    [Fact]
    public async Task EndExpired_EndsOnlyDueSessions()
    {
        var (sessions, _) = await ReadyAsync();
        Assert.Equal(0, await sessions.EndExpiredAsync());
        _clock.Advance(TimeSpan.FromSeconds(900));
        Assert.Equal(1, await sessions.EndExpiredAsync());
        Assert.Equal(0, sessions.Count);
    }

    private sealed class FakeDatabase : ISandboxDatabase, IWorksheetDatabase
    {
        public List<string> Calls { get; } = [];
        public List<string> TornDown { get; } = [];
        public ExecutionResult Execution { get; set; } = ExecutionResult.Succeeded([]);
        public IReadOnlyList<IntrospectedTable> Tables { get; set; } = [];
        public WorksheetReader? Reader { get; private set; }
        public string? LastSql { get; private set; }
        public string? LastReader { get; private set; }
        public TaskCompletionSource? Hold { get; set; }

        public Task<bool> ProvisionAsync(RunDatabase run, CancellationToken cancellationToken) => throw new InvalidOperationException("worksheets use the template");

        public Task<bool> ProvisionWorksheetAsync(RunDatabase run, CancellationToken cancellationToken)
        {
            Calls.Add("provision-worksheet");
            return Task.FromResult(true);
        }

        public Task<ExecutionResult> ExecuteAsync(RunDatabase run, string script, DeadlinePolicy deadline, CancellationToken cancel, CancellationToken stopping)
        {
            Calls.Add("execute");
            return Task.FromResult(Execution);
        }

        public Task<long> SizeAsync(RunDatabase run, CancellationToken cancellationToken)
        {
            Calls.Add("size");
            return Task.FromResult(1024L);
        }

        public Task<IReadOnlyList<IntrospectedTable>> IntrospectAsync(RunDatabase run, CancellationToken cancellationToken)
        {
            Calls.Add("introspect");
            return Task.FromResult(Tables);
        }

        public Task CreateReaderAsync(RunDatabase run, WorksheetReader reader, WorksheetLimits limits, CancellationToken cancellationToken)
        {
            Calls.Add("reader");
            Reader = reader;
            return Task.CompletedTask;
        }

        public async Task<WorksheetOutcome> QueryAsync(RunDatabase run, WorksheetReader reader, string sql, WorksheetLimits limits, Sanitizer sanitizer, CancellationToken cancel, CancellationToken stopping)
        {
            LastSql = sql;
            LastReader = reader.Name;
            if (Hold is { } hold)
            {
                await Task.WhenAny(hold.Task, Task.Delay(Timeout.Infinite, cancel)).ConfigureAwait(false);
                if (cancel.IsCancellationRequested)
                {
                    return new WorksheetOutcome(null, WorksheetRunner.Stopped(WorksheetStop.Cancelled, limits), 1);
                }
            }

            return new WorksheetOutcome(new WorksheetRows([new("?column?", "integer")], [["1"]], null), null, 1);
        }

        public Task TeardownAsync(string runName, CancellationToken cancellationToken)
        {
            TornDown.Add(runName);
            return Task.CompletedTask;
        }

        public Task<IReadOnlyList<string>> ListRunNamesAsync(CancellationToken cancellationToken) => Task.FromResult<IReadOnlyList<string>>([]);

        public Task<IReadOnlySet<string>> ConnectedRunNamesAsync(CancellationToken cancellationToken) => Task.FromResult<IReadOnlySet<string>>(new HashSet<string>());
    }
}
