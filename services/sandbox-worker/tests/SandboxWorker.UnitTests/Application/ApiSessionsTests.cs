using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Time.Testing;
using SandboxWorker.Application;
using SandboxWorker.Domain;

namespace SandboxWorker.UnitTests.Application;

/// <summary>
/// T012 (feature 013; spec FR-002 – FR-004): a session is provisioned, kept in flight while it
/// lives, answers calls through the runner, and is torn down on end, at expiry and on failure.
/// </summary>
public sealed class ApiSessionsTests
{
    private const string Script = "BEGIN;\nCREATE TABLE a (id bigint PRIMARY KEY);\nCOMMIT;\n";
    private static readonly ApiLimits Limits = new(100, 262144, 65536);
    private readonly FakeDatabase _db = new();
    private readonly RunsInFlight _inFlight = new();
    private readonly FakeTimeProvider _clock = new(DateTimeOffset.UnixEpoch);

    private ApiSessions Use() => new(_db, _db, _inFlight, _clock);

    private static ApiSessionStart Start(Guid id, string script = Script, string? sha = null) =>
        new(id, script, sha ?? Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(script))), 900, 30, 5000, Limits);

    private static ApiCall List() => new("GET", "a", null, [], null);

    public ApiSessionsTests()
    {
        _db.Tables = [new IntrospectedTable("public", "a", [new("id", 1, "bigint", false, null, null)], [new IntrospectedConstraint("a_pkey", "primaryKey", ["id"], "PRIMARY KEY (id)", null)], [])];
    }

    [Fact]
    public async Task Start_ProvisionsRunsIntrospects_AndKeepsTheDatabase()
    {
        var sessions = Use();
        var id = Guid.CreateVersion7();
        var result = await sessions.StartAsync(Start(id), default);

        Assert.True(result.Ready);
        Assert.Equal("a", Assert.Single(result.Tables).Path);
        Assert.Equal(["provision", "execute", "size", "introspect"], _db.Calls);
        Assert.Empty(_db.TornDown);
        Assert.True(_inFlight.Contains(RunDatabase.NameFor(id)));
        Assert.Equal(1, sessions.Count);
    }

    [Fact]
    public async Task Start_AFailedScript_IsTornDown_WithItsLine()
    {
        _db.Execution = new ExecutionResult(Outcome.Failed, FailureKind.SqlError, new DatabaseError("ERROR", "42601", "syntax error at or near \"TABLEX\"", null, null, 14), []);
        var id = Guid.CreateVersion7();
        var result = await Use().StartAsync(Start(id), default);

        Assert.False(result.Ready);
        Assert.StartsWith("The script failed at line 2:", result.FailureMessage, StringComparison.Ordinal);
        Assert.Equal(RunDatabase.NameFor(id), Assert.Single(_db.TornDown));
        Assert.False(_inFlight.Contains(RunDatabase.NameFor(id)));
    }

    [Fact]
    public async Task Start_AMismatchedScript_IsNeverProvisioned()
    {
        var result = await Use().StartAsync(Start(Guid.CreateVersion7(), sha: new string('0', 64)), default);
        Assert.False(result.Ready);
        Assert.Empty(_db.Calls);
    }

    [Fact]
    public async Task Start_OverTheSizeLimit_IsTornDown()
    {
        _db.Size = ExecuteRun.MaxDatabaseBytes + 1;
        var result = await Use().StartAsync(Start(Guid.CreateVersion7()), default);
        Assert.False(result.Ready);
        Assert.Single(_db.TornDown);
    }

    [Fact]
    public async Task Call_RunsTheRunnersStatement_AndAnswers()
    {
        var sessions = Use();
        var id = Guid.CreateVersion7();
        await sessions.StartAsync(Start(id), default);
        _db.Rows = ["{\"id\":1}"];

        var (answer, _) = await sessions.CallAsync(id, List(), default);

        Assert.Equal(200, answer.Status);
        Assert.Equal("{\"items\":[{\"id\":1}],\"limit\":25,\"offset\":0,\"hasMore\":false}", answer.Body);
        Assert.StartsWith("SELECT row_to_json(x)::text FROM \"public\".\"a\"", _db.LastSql, StringComparison.Ordinal);
        Assert.Equal(5000, _db.LastTimeout);
    }

    [Fact]
    public async Task Call_ADatabaseError_IsMapped()
    {
        var sessions = Use();
        var id = Guid.CreateVersion7();
        await sessions.StartAsync(Start(id), default);
        _db.Error = new DatabaseError("ERROR", "23505", "duplicate key value violates unique constraint \"a_pkey\"", null, null, 0);

        var (answer, _) = await sessions.CallAsync(id, new ApiCall("POST", "a", null, [], "{\"id\":1}"), default);
        Assert.Equal(409, answer.Status);
    }

    [Fact]
    public async Task Call_AnUnknownSession_Is410()
    {
        var (answer, _) = await Use().CallAsync(Guid.CreateVersion7(), List(), default);
        Assert.Equal(410, answer.Status);
        Assert.Contains("API_SESSION_ENDED", answer.Body, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Expiry_EndsTheSession_OnItsOwnClock()
    {
        var sessions = Use();
        var id = Guid.CreateVersion7();
        await sessions.StartAsync(Start(id), default);

        _clock.Advance(TimeSpan.FromSeconds(899));
        Assert.Equal(0, await sessions.EndExpiredAsync());
        _clock.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(1, await sessions.EndExpiredAsync());

        Assert.Equal(RunDatabase.NameFor(id), Assert.Single(_db.TornDown));
        Assert.False(_inFlight.Contains(RunDatabase.NameFor(id)));
        Assert.Equal(410, (await sessions.CallAsync(id, List(), default)).Answer.Status);
    }

    [Fact]
    public async Task Call_AfterExpiry_EndsItAt_Once()
    {
        var sessions = Use();
        var id = Guid.CreateVersion7();
        await sessions.StartAsync(Start(id), default);
        _clock.Advance(TimeSpan.FromMinutes(16));

        Assert.Equal(410, (await sessions.CallAsync(id, List(), default)).Answer.Status);
        Assert.Single(_db.TornDown);
    }

    [Fact]
    public async Task End_And_EndAll_DropEverySession()
    {
        var sessions = Use();
        var first = Guid.CreateVersion7();
        var second = Guid.CreateVersion7();
        await sessions.StartAsync(Start(first), default);
        await sessions.StartAsync(Start(second), default);

        Assert.True(await sessions.EndAsync(first));
        Assert.False(await sessions.EndAsync(first));
        await sessions.EndAllAsync();

        Assert.Equal(2, _db.TornDown.Count);
        Assert.Equal(0, sessions.Count);
    }

    private sealed class FakeDatabase : ISandboxDatabase, IApiDatabase
    {
        public List<string> Calls { get; } = [];
        public List<string> TornDown { get; } = [];
        public long Size { get; set; } = 1024;
        public ExecutionResult Execution { get; set; } = ExecutionResult.Succeeded([]);
        public IReadOnlyList<IntrospectedTable> Tables { get; set; } = [];
        public IReadOnlyList<string> Rows { get; set; } = [];
        public DatabaseError? Error { get; set; }
        public string? LastSql { get; private set; }
        public int LastTimeout { get; private set; }

        public Task<bool> ProvisionAsync(RunDatabase run, CancellationToken cancellationToken)
        {
            Calls.Add("provision");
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
            return Task.FromResult(Size);
        }

        public Task<IReadOnlyList<IntrospectedTable>> IntrospectAsync(RunDatabase run, CancellationToken cancellationToken)
        {
            Calls.Add("introspect");
            return Task.FromResult(Tables);
        }

        public Task TeardownAsync(string runName, CancellationToken cancellationToken)
        {
            TornDown.Add(runName);
            return Task.CompletedTask;
        }

        public Task<IReadOnlyList<string>> ListRunNamesAsync(CancellationToken cancellationToken) => Task.FromResult<IReadOnlyList<string>>([]);

        public Task<IReadOnlySet<string>> ConnectedRunNamesAsync(CancellationToken cancellationToken) => Task.FromResult<IReadOnlySet<string>>(new HashSet<string>());

        public Task<ApiQueryResult> QueryAsync(RunDatabase session, ApiStatement statement, int statementTimeoutMs, CancellationToken cancellationToken)
        {
            LastSql = statement.Sql;
            LastTimeout = statementTimeoutMs;
            return Task.FromResult(new ApiQueryResult(Error is null ? Rows : [], Error));
        }
    }
}
