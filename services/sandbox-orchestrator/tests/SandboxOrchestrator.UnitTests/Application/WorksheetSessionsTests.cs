using System.Text.Json;
using Microsoft.Extensions.Time.Testing;
using SandboxOrchestrator.Api.Endpoints;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.Domain;
using SandboxOrchestrator.Infrastructure.Store;
using SandboxOrchestrator.Infrastructure.Upstreams;

namespace SandboxOrchestrator.UnitTests.Application;

/// <summary>
/// T019 – T021 (feature 018; FR-001 – FR-006, FR-010, FR-011, FR-024, FR-025, FR-030, FR-031):
/// owner checks, the query order (size, gate, quotas, worker), what a refusal counts, the error
/// mapping and the second scan.
/// </summary>
public sealed class WorksheetSessionsTests
{
    private static readonly OwnerId Owner = OwnerId.FromVerifiedSubject(Guid.CreateVersion7().ToString())!.Value;
    private static readonly OwnerId Other = OwnerId.FromVerifiedSubject(Guid.CreateVersion7().ToString())!.Value;
    private static readonly Guid Project = Guid.CreateVersion7();
    private static readonly IReadOnlyList<WorksheetTableInfo> Tables = [new("users", [new("id", "bigint"), new("name", "text")])];

    private readonly FakeTimeProvider _clock = new(new DateTimeOffset(2026, 12, 25, 10, 0, 0, TimeSpan.Zero));
    private readonly FakeProjects _projects = new();
    private readonly FakeEngine _engine = new();
    private readonly FakeGate _gate = new();
    private readonly FakeStore _store = new();
    private readonly FakeBroker _broker = new();

    public WorksheetSessionsTests()
    {
        _projects.Info = new ProjectInfo(Project, Archived: false, LatestRevision: 3);
        _engine.Answer = new Generation(GenerationOutcome.Script, "CREATE TABLE users (id bigint PRIMARY KEY, name text);", "[]", null);
        _broker.Start = new WorksheetStartReply("main", true, null, Tables);
        _broker.Query = new WorksheetQueryReply(new WorksheetRowsReply([new("id", "bigint")], [["1"], [null]], 2, null), null, 4);
    }

    private WorksheetSessions Use(WorksheetLimits? limits = null) => new(_projects, _engine, _gate, _store, _broker, _clock, limits ?? WorksheetLimits.Default);

    private async Task<(WorksheetSessions Sessions, WorksheetSession Session)> StartedAsync(WorksheetLimits? limits = null)
    {
        var sessions = Use(limits);
        var result = await sessions.StartAsync(Owner, "token", Project, null, "corr", default);
        return (sessions, result.Session!);
    }

    private static Task<WorksheetQueryResult?> RunAsync(WorksheetSessions sessions, WorksheetSession session, string sql = "SELECT id FROM users") =>
        sessions.QueryAsync(Owner, Project, session.Id, Guid.CreateVersion7(), sql, "corr", default);

    private static JsonElement Body(WorksheetQueryResult result) => JsonDocument.Parse(result.Body).RootElement;

    [Fact]
    public async Task Start_StoresAReadySession_WithTheWorkersTables()
    {
        var (_, session) = await StartedAsync();
        Assert.Equal(3, session.Revision);
        Assert.Equal("main", session.WorkerId);
        Assert.Equal(_clock.GetUtcNow() + TimeSpan.FromMinutes(15), session.ExpiresAt);
        Assert.Equal("users", Assert.Single(session.Tables).Name);
        Assert.Equal(30_000, _broker.StartLimits!.TimeoutMs);
    }

    [Fact]
    public async Task Start_QuotaFirst_NothingIsRead()
    {
        _store.SessionDecision = new WorksheetQuotaDecision(WorksheetQuotaOutcome.Active, 60);
        var result = await Use().StartAsync(Owner, "token", Project, null, "corr", default);
        Assert.Equal(WorksheetRefusal.Quota, result.Refusal);
        Assert.Equal("WORKSHEET_SESSION_QUOTA", result.Quota!.Code);
        Assert.Equal(0, _projects.Calls);
    }

    [Fact]
    public async Task Start_AFailedScript_IsRedacted_AndReleased()
    {
        _broker.Start = new WorksheetStartReply("main", false, "The script failed on sandbox-db at /var/lib/x/y", []);
        var result = await Use().StartAsync(Owner, "token", Project, null, "corr", default);
        Assert.Equal(WorksheetRefusal.Failed, result.Refusal);
        Assert.DoesNotContain("sandbox-db", result.FailureMessage, StringComparison.Ordinal);
        Assert.Equal(1, _store.Unreserved);
    }

    [Fact]
    public async Task AnotherUsersSession_IsNotFound_Everywhere()
    {
        var (sessions, session) = await StartedAsync();
        Assert.Null(await sessions.GetAsync(Other, Project, session.Id, default));
        Assert.Null(await sessions.GetAsync(Owner, Guid.CreateVersion7(), session.Id, default));
        Assert.Null(await sessions.QueryAsync(Other, Project, session.Id, Guid.CreateVersion7(), "SELECT 1", "corr", default));
        Assert.False(await sessions.CancelAsync(Other, Project, session.Id, Guid.CreateVersion7(), "corr", default));
        Assert.False(await sessions.EndAsync(Other, Project, session.Id, "corr", default));
        Assert.Equal(0, await sessions.EndForProjectAsync(Other, Project, "corr", default));
        Assert.Equal(0, _gate.Calls);
        Assert.Empty(_broker.Cancelled);
    }

    [Fact]
    public async Task Query_Ok_ReturnsTheResult_AndCountsIt()
    {
        var (sessions, session) = await StartedAsync();
        var result = (await RunAsync(sessions, session))!;
        Assert.Equal(200, result.Status);
        var body = Body(result);
        Assert.Equal(2, body.GetProperty("rowCount").GetInt32());
        Assert.Equal(JsonValueKind.Null, body.GetProperty("rows")[1][0].ValueKind);
        Assert.Equal(JsonValueKind.Null, body.GetProperty("truncated").ValueKind);
        Assert.Equal(["users"], _gate.LastTables);
        Assert.Equal(1, _store.Counted);
        Assert.Empty(_store.Running);
    }

    [Fact]
    public async Task Query_TooLarge_IsRefusedBeforeTheGate()
    {
        var (sessions, session) = await StartedAsync();
        var result = (await RunAsync(sessions, session, "SELECT '" + new string('é', 60_000) + "'"))!;
        Assert.Equal(413, result.Status);
        Assert.Equal("QUERY_TOO_LARGE", Body(result).GetProperty("code").GetString());
        Assert.Equal(0, _gate.Calls);
    }

    [Theory]
    [InlineData("syntax", "SQL_SYNTAX")]
    [InlineData("not_select", "QUERY_NOT_ALLOWED")]
    [InlineData("catalog", "QUERY_NOT_ALLOWED")]
    public async Task Query_AGateRefusal_Is422_WithReasonAndPosition_AndCountsNothing(string reason, string code)
    {
        var (sessions, session) = await StartedAsync();
        _gate.Answer = new SqlAnalysisResult(SqlAnalysisOutcome.Refused, [new SqlIssueInfo(reason, "Not here.", new WorksheetPositionInfo(7, 1, 8))]);
        var result = (await RunAsync(sessions, session))!;
        Assert.Equal(422, result.Status);
        var body = Body(result);
        Assert.Equal(code, body.GetProperty("code").GetString());
        Assert.Equal(reason, body.GetProperty("reason").GetString());
        Assert.Equal(8, body.GetProperty("position").GetProperty("column").GetInt32());
        Assert.Equal(0, _store.Reserved);
        Assert.Equal(0, _broker.Queries);
    }

    [Fact]
    public async Task Query_TheGateDown_Is503_AndNothingRuns()
    {
        var (sessions, session) = await StartedAsync();
        _gate.Answer = SqlAnalysisResult.Of(SqlAnalysisOutcome.Unavailable);
        var result = (await RunAsync(sessions, session))!;
        Assert.Equal(503, result.Status);
        Assert.Equal(0, _broker.Queries);
    }

    [Theory]
    [InlineData(WorksheetQuotaOutcome.Queries, 429, "WORKSHEET_QUERY_QUOTA")]
    [InlineData(WorksheetQuotaOutcome.Busy, 429, "WORKSHEET_BUSY")]
    [InlineData(WorksheetQuotaOutcome.Capacity, 503, "WORKSHEET_CAPACITY")]
    public async Task Query_QuotaRefusals_HaveRetryAfter_AndNeverReachTheWorker(WorksheetQuotaOutcome outcome, int status, string code)
    {
        var (sessions, session) = await StartedAsync();
        _store.QueryDecision = new WorksheetQuotaDecision(outcome, outcome == WorksheetQuotaOutcome.Queries ? 600 : 2);
        var result = (await RunAsync(sessions, session))!;
        Assert.Equal(status, result.Status);
        Assert.Equal(code, Body(result).GetProperty("code").GetString());
        Assert.NotNull(result.RetryAfterSeconds);
        Assert.Equal(0, _broker.Queries);
    }

    [Fact]
    public async Task Query_TheStoreEnforcesThePerUserAndHourlyLimits()
    {
        var store = new RealisticStore();
        var sessions = new WorksheetSessions(_projects, _engine, _gate, store, _broker, _clock, WorksheetLimits.Default with { ConcurrentPerUser = 1, QueriesPerHour = 2 });
        var session = (await sessions.StartAsync(Owner, "token", Project, null, "corr", default)).Session!;
        var hold = new TaskCompletionSource();
        _broker.Hold = hold;
        var first = RunAsync(sessions, session);
        var second = (await RunAsync(sessions, session))!;
        Assert.Equal("WORKSHEET_BUSY", Body(second).GetProperty("code").GetString());
        hold.SetResult();
        Assert.Equal(200, (await first)!.Status);
        Assert.Equal(200, (await RunAsync(sessions, session))!.Status);
        var third = (await RunAsync(sessions, session))!;
        Assert.Equal("WORKSHEET_QUERY_QUOTA", Body(third).GetProperty("code").GetString());
    }

    public static TheoryData<string, int, string> WorkerErrors() => new()
    {
        { "QUERY_TIMEOUT", 504, "QUERY_TIMEOUT" },
        { "QUERY_RESOURCE_LIMIT", 422, "QUERY_RESOURCE_LIMIT" },
        { "QUERY_CANCELLED", 409, "QUERY_CANCELLED" },
        { "QUERY_ERROR", 400, "QUERY_ERROR" },
        { "SOMETHING_NEW", 400, "QUERY_ERROR" },
    };

    [Theory]
    [MemberData(nameof(WorkerErrors))]
    public async Task Query_WorkerErrors_MapToTheirStatus_AndCount(string workerCode, int status, string code)
    {
        var (sessions, session) = await StartedAsync();
        _broker.Query = new WorksheetQueryReply(null, new WorksheetErrorReply(workerCode, "relation \"x\" at 10.0.0.5 does not exist", new WorksheetPositionInfo(15, 1, 16)), 7);
        var result = (await RunAsync(sessions, session))!;
        Assert.Equal(status, result.Status);
        var body = Body(result);
        Assert.Equal(code, body.GetProperty("code").GetString());
        Assert.DoesNotContain("10.0.0.5", body.GetProperty("message").GetString(), StringComparison.Ordinal);
        Assert.Equal(16, body.GetProperty("position").GetProperty("column").GetInt32());
        Assert.Equal("corr", body.GetProperty("correlationId").GetString());
        Assert.Equal(1, _store.Counted);
    }

    [Theory]
    [InlineData("WORKSHEET_CAPACITY", 503)]
    [InlineData("WORKSHEET_BUSY", 429)]
    public async Task Query_TheWorkersOwnBudgetRefusals_DontCount(string workerCode, int status)
    {
        var (sessions, session) = await StartedAsync();
        _broker.Query = new WorksheetQueryReply(null, new WorksheetErrorReply(workerCode, "Busy.", null), 0);
        var result = (await RunAsync(sessions, session))!;
        Assert.Equal(status, result.Status);
        Assert.Equal(2, result.RetryAfterSeconds);
        Assert.Equal(0, _store.Counted);
    }

    [Fact]
    public async Task Query_TheBrokerTimingOut_Is504_AndCounts()
    {
        var (sessions, session) = await StartedAsync();
        _broker.QueryOutcome = BrokerOutcome.Timeout;
        var result = (await RunAsync(sessions, session))!;
        Assert.Equal(504, result.Status);
        Assert.Equal(1, _store.Counted);
        Assert.Empty(_store.Running);
    }

    [Fact]
    public async Task Query_AGoneWorker_EndsTheSession()
    {
        var (sessions, session) = await StartedAsync();
        _broker.QueryOutcome = BrokerOutcome.Gone;
        var result = (await RunAsync(sessions, session))!;
        Assert.Equal(410, result.Status);
        Assert.Equal(ApiEndReason.Lost, _store.Sessions[session.Id].EndReason);
        Assert.Empty(_broker.Ended);
        Assert.Equal(0, _store.Counted);
    }

    [Fact]
    public async Task Query_AfterExpiry_Is410_AndEndsTheSession()
    {
        var (sessions, session) = await StartedAsync();
        _clock.Advance(TimeSpan.FromMinutes(16));
        var result = (await RunAsync(sessions, session))!;
        Assert.Equal(410, result.Status);
        Assert.Equal("WORKSHEET_SESSION_ENDED", Body(result).GetProperty("code").GetString());
        Assert.Equal([ApiEndReason.Expired], _broker.Ended);
        Assert.Equal(0, _gate.Calls);
    }

    [Fact]
    public async Task Cancel_IsSentToTheSessionsWorker()
    {
        var (sessions, session) = await StartedAsync();
        var query = Guid.CreateVersion7();
        Assert.True(await sessions.CancelAsync(Owner, Project, session.Id, query, "corr", default));
        Assert.Equal([query], _broker.Cancelled);
    }

    [Fact]
    public async Task End_EndForProject_AndTheReaper_EndOnce()
    {
        var (sessions, session) = await StartedAsync();
        Assert.Equal(1, await sessions.EndForProjectAsync(Owner, Project, "corr", default));
        Assert.True(await sessions.EndAsync(Owner, Project, session.Id, "corr", default));
        Assert.Equal([ApiEndReason.Closed], _broker.Ended);
        Assert.Equal(1, _store.ReleasedSessions);

        var (_, second) = await StartedAsync();
        _clock.Advance(TimeSpan.FromMinutes(15));
        Assert.Equal(1, await sessions.ExpireDueAsync(default));
        Assert.Equal(ApiEndReason.Expired, _store.Sessions[second.Id].EndReason);
    }

    [Fact]
    public void Decisions_Parse()
    {
        Assert.True(WorksheetQuotaDecision.Parse("ok").IsAllowed);
        Assert.Equal(WorksheetQuotaOutcome.Busy, WorksheetQuotaDecision.Parse("busy").Outcome);
        Assert.Equal(503, WorksheetQuotaDecision.Parse("capacity").Status);
        Assert.Equal(120, WorksheetQuotaDecision.Parse("queries 120").RetryAfterSeconds);
        Assert.Equal("WORKSHEET_SESSION_QUOTA", WorksheetQuotaDecision.Parse("hourly 30").Code);
        Assert.Throws<FormatException>(() => WorksheetQuotaDecision.Parse("queries"));
        Assert.Throws<FormatException>(() => WorksheetQuotaDecision.Parse("nope"));
    }

    [Fact]
    public void StoredSessions_RoundTrip()
    {
        var session = new WorksheetSession(Guid.CreateVersion7(), Owner, Project, 2, "main", _clock.GetUtcNow(), _clock.GetUtcNow().AddMinutes(15), null, null, Tables);
        var back = RedisWorksheetStore.Deserialize(RedisWorksheetStore.Serialize(session));
        Assert.Equal(session.Id, back.Id);
        Assert.Equal(session.Owner, back.Owner);
        Assert.Equal("text", back.Tables[0].Columns[1].Type);
    }

    [Theory]
    [InlineData("{\"queryId\":\"0190f5b0-0000-7000-8000-000000000001\",\"sql\":\"SELECT 1\"}", "")]
    [InlineData("{\"sql\":\"SELECT 1\"}", "/queryId")]
    [InlineData("{\"queryId\":\"0190f5b0-0000-7000-8000-000000000001\",\"sql\":\"\"}", "/sql")]
    [InlineData("{\"queryId\":\"0190f5b0-0000-7000-8000-000000000001\",\"sql\":\"SELECT 1\",\"x\":1}", "/x")]
    [InlineData("[1]", "/")]
    [InlineData("{", "/")]
    public void QueryBodies_AreReadStrictly(string json, string path)
    {
        var (request, actual) = WorksheetEndpoints.ReadQuery(System.Text.Encoding.UTF8.GetBytes(json));
        Assert.Equal(path, actual);
        Assert.Equal(path.Length == 0, request is not null);
    }

    [Fact]
    public void TheEnginesAnswer_IsRead()
    {
        Assert.Equal(SqlAnalysisOutcome.Allowed, EngineGateway.ParseAnalysis("{\"allowed\":true,\"issues\":[]}"u8.ToArray()).Outcome);
        var refused = EngineGateway.ParseAnalysis("{\"allowed\":false,\"issues\":[{\"reason\":\"syntax\",\"message\":\"syntax error at or near \\\"FORM\\\"\",\"position\":{\"offset\":9,\"line\":1,\"column\":10}}]}"u8.ToArray());
        Assert.Equal(SqlAnalysisOutcome.Refused, refused.Outcome);
        Assert.Equal(new WorksheetPositionInfo(9, 1, 10), refused.Issues[0].Position);
    }

    [Fact]
    public void TheQueryPath_GetsTheLargerBodyLimit()
    {
        Assert.True(WorksheetEndpoints.IsQueryPath($"/api/v1/projects/{Project}/worksheet-sessions/{Guid.CreateVersion7()}/queries"));
        Assert.False(WorksheetEndpoints.IsQueryPath($"/api/v1/projects/{Project}/worksheet-sessions"));
        Assert.False(WorksheetEndpoints.IsQueryPath($"/api/v1/projects/{Project}/worksheet-sessions/{Guid.CreateVersion7()}/queries/{Guid.CreateVersion7()}"));
    }

    private sealed class FakeProjects : IProjects
    {
        public ProjectInfo? Info { get; set; }
        public int Calls { get; private set; }

        public Task<Upstream<ProjectInfo>> GetProjectAsync(Guid projectId, string accessToken, string correlationId, CancellationToken cancellationToken)
        {
            Calls++;
            return Task.FromResult(Info is { } info && info.Id == projectId ? Upstream.Of(info) : Upstream.Failed<ProjectInfo>(UpstreamFailure.NotFound));
        }

        public Task<Upstream<byte[]>> GetDocumentAsync(Guid projectId, int revision, string accessToken, string correlationId, CancellationToken cancellationToken) =>
            Task.FromResult(Upstream.Of("{\"formatVersion\":1}"u8.ToArray()));
    }

    private sealed class FakeEngine : IEngine
    {
        public Generation Answer { get; set; } = Generation.Failed(GenerationOutcome.Unavailable);

        public Task<Generation> GenerateSqlAsync(byte[] document, string correlationId, CancellationToken cancellationToken) => Task.FromResult(Answer);
    }

    private sealed class FakeGate : ISqlGate
    {
        public SqlAnalysisResult Answer { get; set; } = SqlAnalysisResult.Of(SqlAnalysisOutcome.Allowed);
        public int Calls { get; private set; }
        public IReadOnlyList<string>? LastTables { get; private set; }

        public Task<SqlAnalysisResult> AnalyzeAsync(string sql, IReadOnlyList<string> tables, string correlationId, CancellationToken cancellationToken)
        {
            Calls++;
            LastTables = tables;
            return Task.FromResult(Answer);
        }
    }

    private class FakeStore : IWorksheetStore
    {
        public Dictionary<Guid, WorksheetSession> Sessions { get; } = [];
        public WorksheetQuotaDecision SessionDecision { get; set; } = WorksheetQuotaDecision.Allowed;
        public WorksheetQuotaDecision QueryDecision { get; set; } = WorksheetQuotaDecision.Allowed;
        public int Unreserved { get; private set; }
        public int ReleasedSessions { get; private set; }
        public int Reserved { get; private set; }
        public int Counted { get; protected set; }
        public HashSet<Guid> Running { get; } = [];

        public Task<WorksheetQuotaDecision> ReserveSessionAsync(OwnerId owner, Guid sessionId, DateTimeOffset now, WorksheetLimits limits, CancellationToken cancellationToken) => Task.FromResult(SessionDecision);

        public Task UnreserveSessionAsync(OwnerId owner, Guid sessionId, CancellationToken cancellationToken)
        {
            Unreserved++;
            return Task.CompletedTask;
        }

        public Task ReleaseSessionAsync(OwnerId owner, Guid sessionId, CancellationToken cancellationToken)
        {
            ReleasedSessions++;
            return Task.CompletedTask;
        }

        public Task SaveAsync(WorksheetSession session, CancellationToken cancellationToken)
        {
            Sessions[session.Id] = session;
            return Task.CompletedTask;
        }

        public Task<WorksheetSession?> GetAsync(Guid sessionId, CancellationToken cancellationToken) =>
            Task.FromResult(Sessions.GetValueOrDefault(sessionId));

        public Task<IReadOnlyList<Guid>> ActiveAsync(OwnerId owner, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<Guid>>([.. Sessions.Values.Where(s => s.Owner == owner && s.EndedAt is null).Select(s => s.Id)]);

        public Task<IReadOnlyList<Guid>> DueAsync(DateTimeOffset now, int max, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<Guid>>([.. Sessions.Values.Where(s => s.EndedAt is null && s.ExpiresAt <= now).Select(s => s.Id)]);

        public virtual Task<WorksheetQuotaDecision> ReserveQueryAsync(OwnerId owner, string workerId, Guid queryId, DateTimeOffset now, WorksheetLimits limits, CancellationToken cancellationToken)
        {
            if (!QueryDecision.IsAllowed)
            {
                return Task.FromResult(QueryDecision);
            }

            Reserved++;
            Counted++;
            Running.Add(queryId);
            return Task.FromResult(QueryDecision);
        }

        public Task ReleaseQueryAsync(OwnerId owner, string workerId, Guid queryId, bool uncount, CancellationToken cancellationToken)
        {
            Running.Remove(queryId);
            if (uncount)
            {
                Counted--;
            }

            return Task.CompletedTask;
        }
    }

    /// <summary>A store that applies the limits as the Lua script does.</summary>
    private sealed class RealisticStore : FakeStore
    {
        public override Task<WorksheetQuotaDecision> ReserveQueryAsync(OwnerId owner, string workerId, Guid queryId, DateTimeOffset now, WorksheetLimits limits, CancellationToken cancellationToken)
        {
            if (Counted >= limits.QueriesPerHour)
            {
                return Task.FromResult(new WorksheetQuotaDecision(WorksheetQuotaOutcome.Queries, 3600));
            }

            if (Running.Count >= limits.ConcurrentPerUser)
            {
                return Task.FromResult(WorksheetQuotaDecision.Parse("busy"));
            }

            Counted++;
            Running.Add(queryId);
            return Task.FromResult(WorksheetQuotaDecision.Allowed);
        }
    }

    private sealed class FakeBroker : IWorksheetBroker
    {
        public WorksheetStartReply? Start { get; set; }
        public WorksheetLimits? StartLimits { get; private set; }
        public WorksheetQueryReply? Query { get; set; }
        public BrokerOutcome QueryOutcome { get; set; } = BrokerOutcome.Answered;
        public TaskCompletionSource? Hold { get; set; }
        public int Queries { get; private set; }
        public List<Guid> Cancelled { get; } = [];
        public List<ApiEndReason> Ended { get; } = [];

        public Task<(BrokerOutcome Outcome, WorksheetStartReply? Reply)> StartWorksheetAsync(Guid sessionId, OwnerId owner, Guid projectId, int revision, string script, WorksheetLimits limits, string correlationId, CancellationToken cancellationToken)
        {
            StartLimits = limits;
            return Task.FromResult<(BrokerOutcome, WorksheetStartReply?)>((BrokerOutcome.Answered, Start));
        }

        public async Task<(BrokerOutcome Outcome, WorksheetQueryReply? Reply)> QueryAsync(WorksheetSession session, Guid queryId, string sql, WorksheetLimits limits, string correlationId, CancellationToken cancellationToken)
        {
            Queries++;
            if (Hold is { } hold)
            {
                Hold = null;
                await hold.Task;
            }

            return (QueryOutcome, QueryOutcome == BrokerOutcome.Answered ? Query : null);
        }

        public Task CancelQueryAsync(WorksheetSession session, Guid queryId, string correlationId, CancellationToken cancellationToken)
        {
            Cancelled.Add(queryId);
            return Task.CompletedTask;
        }

        public Task EndWorksheetAsync(WorksheetSession session, ApiEndReason reason, string correlationId, CancellationToken cancellationToken)
        {
            Ended.Add(reason);
            return Task.CompletedTask;
        }
    }
}
