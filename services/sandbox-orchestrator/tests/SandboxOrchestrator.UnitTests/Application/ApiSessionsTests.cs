using System.Text.Json;
using Microsoft.Extensions.Time.Testing;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.Domain;

namespace SandboxOrchestrator.UnitTests.Application;

/// <summary>
/// T017 (feature 013; spec FR-001 – FR-006, FR-014, FR-021): quotas before anything is read,
/// owner checks, call mapping, ended sessions and expiry.
/// </summary>
public sealed class ApiSessionsTests
{
    private static readonly OwnerId Owner = OwnerId.FromVerifiedSubject(Guid.CreateVersion7().ToString())!.Value;
    private static readonly OwnerId Other = OwnerId.FromVerifiedSubject(Guid.CreateVersion7().ToString())!.Value;
    private static readonly Guid Project = Guid.CreateVersion7();
    private static readonly IReadOnlyList<ApiTableInfo> Tables = [new("public", "a", "a", [new("id", "bigint", false, false)], ["id"])];

    private readonly FakeTimeProvider _clock = new(new DateTimeOffset(2026, 12, 20, 10, 0, 0, TimeSpan.Zero));
    private readonly FakeProjects _projects = new();
    private readonly FakeEngine _engine = new();
    private readonly FakeStore _store = new();
    private readonly FakeBroker _broker = new();

    public ApiSessionsTests()
    {
        _projects.Info = new ProjectInfo(Project, Archived: false, LatestRevision: 2);
        _engine.Answer = new Generation(GenerationOutcome.Script, "CREATE TABLE a (id bigint PRIMARY KEY);", "[]", null);
        _broker.Start = new ApiStartReply("main", true, null, Tables);
    }

    private ApiSessions Use() => new(_projects, _engine, _store, _broker, _clock, ApiSessionLimits.Default);

    private static async Task<ApiSession> StartedAsync(ApiSessions sessions)
    {
        var result = await sessions.StartAsync(Owner, "token", Project, null, "corr", default);
        return result.Session!;
    }

    [Fact]
    public async Task Start_ReadsTheLatestRevision_AndStoresAReadySession()
    {
        var session = await StartedAsync(Use());
        Assert.Equal(2, session.Revision);
        Assert.Equal("main", session.WorkerId);
        Assert.Equal(_clock.GetUtcNow() + TimeSpan.FromMinutes(15), session.ExpiresAt);
        Assert.Same(session, _store.Sessions[session.Id]);
        Assert.Equal("CREATE TABLE a (id bigint PRIMARY KEY);", _broker.Script);
    }

    [Fact]
    public async Task Start_QuotaFirst_NothingIsRead()
    {
        _store.Decision = new ApiQuotaDecision(ApiQuotaOutcome.Active, 60);
        var result = await Use().StartAsync(Owner, "token", Project, null, "corr", default);
        Assert.Equal(ApiRefusal.Quota, result.Refusal);
        Assert.Equal("API_SESSION_QUOTA", result.Quota!.Code);
        Assert.Equal(0, _projects.Calls);
    }

    [Theory]
    [InlineData("notFound", ApiRefusal.ProjectNotFound)]
    [InlineData("archived", ApiRefusal.ProjectArchived)]
    [InlineData("invalid", ApiRefusal.ModelInvalid)]
    [InlineData("failed", ApiRefusal.Failed)]
    [InlineData("busy", ApiRefusal.Busy)]
    public async Task Start_Refusals_ReleaseTheReservation(string what, ApiRefusal refusal)
    {
        switch (what)
        {
            case "notFound": _projects.Info = null; break;
            case "archived": _projects.Info = _projects.Info! with { Archived = true }; break;
            case "invalid": _engine.Answer = Generation.Failed(GenerationOutcome.ModelInvalid, "[]"); break;
            case "failed": _broker.Start = new ApiStartReply("main", false, "The script failed at line 2: boom", []); break;
            default: _broker.StartOutcome = BrokerOutcome.Busy; break;
        }

        var result = await Use().StartAsync(Owner, "token", Project, null, "corr", default);
        Assert.Equal(refusal, result.Refusal);
        Assert.Equal(1, _store.Unreserved);
        Assert.Empty(_store.Sessions);
        if (what == "failed")
        {
            Assert.Equal("The script failed at line 2: boom", result.FailureMessage);
        }
    }

    [Fact]
    public async Task AnotherUsersSession_IsNotFound()
    {
        var sessions = Use();
        var session = await StartedAsync(sessions);
        Assert.Null(await sessions.GetAsync(Other, Project, session.Id, default));
        Assert.Null(await sessions.GetAsync(Owner, Guid.CreateVersion7(), session.Id, default));
        Assert.Null(await sessions.CallAsync(Other, Project, session.Id, new ApiCallRequest("GET", "a", null, [], null), "corr", default));
        Assert.False(await sessions.EndAsync(Other, Project, session.Id, "corr", default));
        Assert.Null(await sessions.OpenApiAsync(Other, Project, session.Id, default));
    }

    [Fact]
    public async Task EndForProject_EndsTheOwnersSessionsOfThatProjectOnly()
    {
        var sessions = Use();
        var session = await StartedAsync(sessions);
        Assert.Equal(0, await sessions.EndForProjectAsync(Other, Project, "corr", default));
        Assert.Equal(0, await sessions.EndForProjectAsync(Owner, Guid.CreateVersion7(), "corr", default));
        Assert.Null(_store.Sessions[session.Id].EndedAt);

        Assert.Equal(1, await sessions.EndForProjectAsync(Owner, Project, "corr", default));
        Assert.Equal(ApiEndReason.Closed, _store.Sessions[session.Id].EndReason);
        Assert.Equal(0, await sessions.EndForProjectAsync(Owner, Project, "corr", default));
    }

    [Fact]
    public async Task Call_PassesTheStructuredRequest_AndAddsTheCorrelationIdToErrors()
    {
        var sessions = Use();
        var session = await StartedAsync(sessions);
        _broker.Call = new ApiCallReply(409, "{\"code\":\"CONSTRAINT_VIOLATION\",\"message\":\"duplicate\"}", 3);

        var result = await sessions.CallAsync(Owner, Project, session.Id, new ApiCallRequest("POST", "a", null, [], "{\"id\":1}"), "corr-1", default);

        Assert.Equal(409, result!.Status);
        using var body = JsonDocument.Parse(result.Body!);
        Assert.Equal("corr-1", body.RootElement.GetProperty("correlationId").GetString());
        Assert.Equal("POST", _broker.LastCall!.Method);
        Assert.Equal(3, result.ElapsedMs);
    }

    [Fact]
    public async Task Call_SuccessBodies_PassUnchanged()
    {
        var sessions = Use();
        var session = await StartedAsync(sessions);
        _broker.Call = new ApiCallReply(200, "{\"items\":[{\"ip\":\"10.1.2.3\"}],\"limit\":25,\"offset\":0,\"hasMore\":false}", 1);
        var result = await sessions.CallAsync(Owner, Project, session.Id, new ApiCallRequest("GET", "a", null, [], null), "corr", default);
        Assert.Equal(_broker.Call.Body, result!.Body);
    }

    [Fact]
    public async Task Call_RequestQuota_Is429WithRetryAfter()
    {
        var sessions = Use();
        var session = await StartedAsync(sessions);
        _store.RequestDecision = new ApiQuotaDecision(ApiQuotaOutcome.Requests, 12);
        var result = await sessions.CallAsync(Owner, Project, session.Id, new ApiCallRequest("GET", "a", null, [], null), "corr", default);
        Assert.Equal(429, result!.Status);
        Assert.Equal(12, result.RetryAfterSeconds);
        Assert.Null(_broker.LastCall);
    }

    [Theory]
    [InlineData(BrokerOutcome.Timeout, 504)]
    [InlineData(BrokerOutcome.Unavailable, 503)]
    [InlineData(BrokerOutcome.Gone, 410)]
    public async Task Call_BrokerOutcomes(BrokerOutcome outcome, int status)
    {
        var sessions = Use();
        var session = await StartedAsync(sessions);
        _broker.CallOutcome = outcome;
        var result = await sessions.CallAsync(Owner, Project, session.Id, new ApiCallRequest("GET", "a", null, [], null), "corr", default);
        Assert.Equal(status, result!.Status);
        if (outcome == BrokerOutcome.Gone)
        {
            Assert.Equal(ApiEndReason.Lost, _store.Sessions[session.Id].EndReason);
            Assert.Empty(_broker.Ended);
        }
    }

    [Fact]
    public async Task End_IsIdempotent_ReleasesAndTellsTheWorker()
    {
        var sessions = Use();
        var session = await StartedAsync(sessions);
        Assert.True(await sessions.EndAsync(Owner, Project, session.Id, "corr", default));
        Assert.True(await sessions.EndAsync(Owner, Project, session.Id, "corr", default));
        Assert.Equal(ApiEndReason.Closed, _store.Sessions[session.Id].EndReason);
        Assert.Equal(1, _store.Released);
        Assert.Single(_broker.Ended);

        var after = await sessions.CallAsync(Owner, Project, session.Id, new ApiCallRequest("GET", "a", null, [], null), "corr", default);
        Assert.Equal(410, after!.Status);
    }

    [Fact]
    public async Task Expiry_TheReaperEndsDueSessions()
    {
        var sessions = Use();
        var session = await StartedAsync(sessions);
        Assert.Equal(0, await sessions.ExpireDueAsync(default));
        _clock.Advance(TimeSpan.FromMinutes(15));
        Assert.Equal(1, await sessions.ExpireDueAsync(default));
        Assert.Equal(ApiEndReason.Expired, _store.Sessions[session.Id].EndReason);
        Assert.Equal(session.ExpiresAt, _store.Sessions[session.Id].EndedAt);
        Assert.Equal(ApiEndReason.Expired, Assert.Single(_broker.Ended));
    }

    [Fact]
    public async Task Call_AfterExpiry_Is410_EvenBeforeTheReaper()
    {
        var sessions = Use();
        var session = await StartedAsync(sessions);
        _clock.Advance(TimeSpan.FromMinutes(16));
        var result = await sessions.CallAsync(Owner, Project, session.Id, new ApiCallRequest("GET", "a", null, [], null), "corr", default);
        Assert.Equal(410, result!.Status);
        Assert.Null(_broker.LastCall);
    }

    [Fact]
    public void QuotaDecision_ParsesTheScriptAnswers()
    {
        Assert.True(ApiQuotaDecision.Parse("ok").IsAllowed);
        Assert.Equal(ApiQuotaOutcome.Active, ApiQuotaDecision.Parse("active").Outcome);
        var hourly = ApiQuotaDecision.Parse("hourly 125");
        Assert.Equal(125, hourly.RetryAfterSeconds);
        Assert.Equal("You can start another API session in 3 minutes.", hourly.Message);
        Assert.Throws<FormatException>(() => ApiQuotaDecision.Parse("nope"));
    }

    // ---------------------------------------------------------------------------------------------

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

    private sealed class FakeStore : IApiSessionStore
    {
        public Dictionary<Guid, ApiSession> Sessions { get; } = [];
        public ApiQuotaDecision Decision { get; set; } = ApiQuotaDecision.Allowed;
        public ApiQuotaDecision RequestDecision { get; set; } = ApiQuotaDecision.Allowed;
        public int Unreserved { get; private set; }
        public int Released { get; private set; }

        public Task<ApiQuotaDecision> ReserveAsync(OwnerId owner, Guid sessionId, DateTimeOffset now, ApiSessionLimits limits, CancellationToken cancellationToken) => Task.FromResult(Decision);

        public Task UnreserveAsync(OwnerId owner, Guid sessionId, CancellationToken cancellationToken)
        {
            Unreserved++;
            return Task.CompletedTask;
        }

        public Task ReleaseAsync(OwnerId owner, Guid sessionId, CancellationToken cancellationToken)
        {
            Released++;
            return Task.CompletedTask;
        }

        public Task<ApiQuotaDecision> CountRequestAsync(OwnerId owner, DateTimeOffset now, ApiSessionLimits limits, CancellationToken cancellationToken) => Task.FromResult(RequestDecision);

        public Task SaveAsync(ApiSession session, CancellationToken cancellationToken)
        {
            Sessions[session.Id] = session;
            return Task.CompletedTask;
        }

        public Task<ApiSession?> GetAsync(Guid sessionId, CancellationToken cancellationToken) => Task.FromResult(Sessions.GetValueOrDefault(sessionId));

        public Task<IReadOnlyList<Guid>> ActiveAsync(OwnerId owner, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<Guid>>(Sessions.Values.Where(s => s.Owner == owner && s.EndedAt is null).Select(s => s.Id).ToList());

        public Task<IReadOnlyList<Guid>> DueAsync(DateTimeOffset now, int max, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<Guid>>([.. Sessions.Values.Where(s => s.EndedAt is null && s.ExpiresAt <= now).Select(s => s.Id)]);
    }

    private sealed class FakeBroker : IApiBroker
    {
        public ApiStartReply? Start { get; set; }
        public BrokerOutcome StartOutcome { get; set; } = BrokerOutcome.Answered;
        public ApiCallReply Call { get; set; } = new(200, "{}", 1);
        public BrokerOutcome CallOutcome { get; set; } = BrokerOutcome.Answered;
        public string? Script { get; private set; }
        public ApiCallRequest? LastCall { get; private set; }
        public List<ApiEndReason> Ended { get; } = [];

        public Task<(BrokerOutcome Outcome, ApiStartReply? Reply)> StartAsync(Guid sessionId, OwnerId owner, Guid projectId, int revision, string script, ApiSessionLimits limits, string correlationId, CancellationToken cancellationToken)
        {
            Script = script;
            return Task.FromResult<(BrokerOutcome, ApiStartReply?)>((StartOutcome, StartOutcome == BrokerOutcome.Answered ? Start : null));
        }

        public Task<(BrokerOutcome Outcome, ApiCallReply? Reply)> CallAsync(ApiSession session, ApiCallRequest request, ApiSessionLimits limits, string correlationId, CancellationToken cancellationToken)
        {
            LastCall = request;
            return Task.FromResult<(BrokerOutcome, ApiCallReply?)>((CallOutcome, CallOutcome == BrokerOutcome.Answered ? Call : null));
        }

        public Task EndAsync(ApiSession session, ApiEndReason reason, string correlationId, CancellationToken cancellationToken)
        {
            Ended.Add(reason);
            return Task.CompletedTask;
        }
    }
}
