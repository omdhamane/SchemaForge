using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Time.Testing;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.Domain;

namespace SandboxOrchestrator.UnitTests.Application;

/// <summary>
/// T035/T036/T052 at the use-case level (research R9 – R12; FR-001 – FR-005, FR-020 – FR-025),
/// against in-memory fakes of project-service, the engine, the store and the queue.
/// </summary>
public sealed class SandboxRunsTests
{
    private static readonly OwnerId Ana = OwnerId.FromVerifiedSubject(Guid.CreateVersion7().ToString())!.Value;
    private static readonly OwnerId Ben = OwnerId.FromVerifiedSubject(Guid.CreateVersion7().ToString())!.Value;
    private const string Script = "BEGIN;\nCREATE TABLE a (id bigint);\nCOMMIT;\n";

    private readonly FakeProjects _projects = new();
    private readonly FakeEngine _engine = new();
    private readonly InMemoryRunStore _store = new();
    private readonly FakePublisher _queue = new();
    private readonly InMemoryQuotaStore _quota = new();

    // Most tests queue several runs of one user; the quota tests use the defaults.
    private RunLimits _limits = RunLimits.Default with { UnfinishedPerUser = 100, RunsPerHour = 100 };
    private readonly FakeTimeProvider _clock = new(new DateTimeOffset(2026, 11, 12, 10, 0, 0, TimeSpan.Zero));
    private readonly Guid _project = Guid.CreateVersion7();

    private SandboxRuns Runs() => new(_projects, _engine, _store, _queue, _quota, _clock, _limits);

    public SandboxRunsTests()
    {
        _projects.Projects[_project] = new ProjectInfo(_project, Archived: false, LatestRevision: 4);
        _projects.Documents[(_project, 4)] = "{\"formatVersion\":1}"u8.ToArray();
        _projects.Documents[(_project, 2)] = "{\"formatVersion\":1,\"r\":2}"u8.ToArray();
        _engine.Answer = new Generation(GenerationOutcome.Script, Script, "[{\"code\":\"SF-V100\"}]", null);
    }

    [Fact]
    public async Task Request_LatestRevision_GeneratesAndQueuesTheServersScript()
    {
        var result = await Runs().RequestAsync(Ana, "user-token", _project, null, "corr", default);

        var run = Assert.IsType<StoredRun>(result.Accepted).Run;
        Assert.Equal(4, run.Revision);
        Assert.Equal(RunStatus.Queued, run.Status);
        Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(Script))), run.ScriptSha256);
        Assert.Equal(Encoding.UTF8.GetByteCount(Script), run.ScriptBytes);
        Assert.Equal("user-token", _projects.LastToken);
        Assert.Equal("{\"formatVersion\":1}"u8.ToArray(), _engine.LastDocument);
        var (queued, script, timeSeconds) = Assert.Single(_queue.Published);
        Assert.Equal(run.Id, queued.Id);
        Assert.Equal(Script, script);
        Assert.Equal(30, timeSeconds);
        Assert.Equal(Script, await _store.GetScriptAsync(run.Id, default));
        Assert.Equal("[{\"code\":\"SF-V100\"}]", result.Accepted.WarningsJson);
    }

    [Fact]
    public async Task Request_ASpecificRevision_UsesIt()
    {
        var result = await Runs().RequestAsync(Ana, "t", _project, 2, "corr", default);
        Assert.Equal(2, result.Accepted!.Run.Revision);
        Assert.Equal("{\"formatVersion\":1,\"r\":2}"u8.ToArray(), _engine.LastDocument);
    }

    [Theory]
    [InlineData(UpstreamFailure.NotFound, RequestRefusal.ProjectNotFound)]
    [InlineData(UpstreamFailure.Unavailable, RequestRefusal.Unavailable)]
    public async Task Request_ProjectRefusals_QueueNothing(UpstreamFailure failure, RequestRefusal refusal)
    {
        _projects.ProjectFailure = failure;
        var result = await Runs().RequestAsync(Ana, "t", _project, null, "corr", default);
        Assert.Equal(refusal, result.Refusal);
        Assert.Empty(_queue.Published);
        Assert.Null(_engine.LastDocument);
    }

    [Fact]
    public async Task Request_ArchivedProject_IsRefused()
    {
        _projects.Projects[_project] = new ProjectInfo(_project, Archived: true, LatestRevision: 4);
        Assert.Equal(RequestRefusal.ProjectArchived, (await Runs().RequestAsync(Ana, "t", _project, null, "c", default)).Refusal);
        Assert.Empty(_queue.Published);
    }

    [Fact]
    public async Task Request_UnknownRevision_IsRevisionNotFound()
    {
        Assert.Equal(RequestRefusal.RevisionNotFound, (await Runs().RequestAsync(Ana, "t", _project, 9, "c", default)).Refusal);
    }

    [Fact]
    public async Task Request_DocumentUnavailable_IsUnavailable()
    {
        _projects.DocumentFailure = UpstreamFailure.Unavailable;
        Assert.Equal(RequestRefusal.Unavailable, (await Runs().RequestAsync(Ana, "t", _project, null, "c", default)).Refusal);
    }

    [Fact]
    public async Task Request_ModelWithErrors_IsRefusedWithTheEnginesIssues()
    {
        _engine.Answer = Generation.Failed(GenerationOutcome.ModelInvalid, "[{\"code\":\"SF-V001\"}]");
        var result = await Runs().RequestAsync(Ana, "t", _project, null, "c", default);
        Assert.Equal(RequestRefusal.ModelInvalid, result.Refusal);
        Assert.Equal("[{\"code\":\"SF-V001\"}]", result.IssuesJson);
        Assert.Empty(_queue.Published);
        Assert.Empty(_store.Runs);
    }

    [Theory]
    [InlineData(GenerationOutcome.DocumentRefused, RequestRefusal.Internal)]
    [InlineData(GenerationOutcome.Unavailable, RequestRefusal.Unavailable)]
    public async Task Request_EngineFailures_QueueNothing(GenerationOutcome outcome, RequestRefusal refusal)
    {
        _engine.Answer = Generation.Failed(outcome);
        Assert.Equal(refusal, (await Runs().RequestAsync(Ana, "t", _project, null, "c", default)).Refusal);
        Assert.Empty(_store.Runs);
    }

    [Theory]
    [InlineData(PublishOutcome.Rejected, RequestRefusal.Busy)]
    [InlineData(PublishOutcome.Unavailable, RequestRefusal.Unavailable)]
    public async Task Request_PublishRefused_LeavesNoRun(PublishOutcome outcome, RequestRefusal refusal)
    {
        _queue.Outcome = outcome;
        Assert.Equal(refusal, (await Runs().RequestAsync(Ana, "t", _project, null, "c", default)).Refusal);
        Assert.Empty(_store.Runs);
    }

    [Fact]
    public async Task ForgetProject_DeletesFinishedRunsAndCancelsUnfinishedOnes_OfTheOwnerOnly()
    {
        var finished = await QueuedRun();
        await Runs().CancelAsync(Ana, _project, finished.Id, default);
        var queued = await QueuedRun();
        var bens = (await Runs().RequestAsync(Ben, "t", _project, null, "c", default)).Accepted!.Run;

        Assert.Equal(2, await Runs().ForgetProjectAsync(Ana, _project, default));

        Assert.DoesNotContain(finished.Id, _store.Runs);
        Assert.Equal(RunStatus.Cancelled, (await _store.GetAsync(queued.Id, default))!.Run.Status);
        Assert.Equal(RunStatus.Queued, (await _store.GetAsync(bens.Id, default))!.Run.Status);
    }

    private async Task<Run> QueuedRun() => (await Runs().RequestAsync(Ana, "t", _project, null, "c", default)).Accepted!.Run;

    [Fact]
    public async Task Events_StartedThenFinished_UpdateTheRun_AndRedactTheirText()
    {
        var run = await QueuedRun();
        var runs = Runs();
        Assert.True(await runs.ApplyStartedAsync(run.Id, _clock.GetUtcNow().AddSeconds(1), default));
        Assert.False(await runs.ApplyStartedAsync(run.Id, _clock.GetUtcNow().AddSeconds(2), default));
        var log = "[{\"message\":\"connect to 10.0.0.5 failed\"}]";
        var result = "{\"tables\":[{\"name\":\"a\",\"note\":\"/var/lib/x/y\"}]}";
        Assert.True(await runs.ApplyFinishedAsync(run.Id, RunStatus.Succeeded, null, null, _clock.GetUtcNow().AddSeconds(3), log, result, default));
        Assert.False(await runs.ApplyFinishedAsync(run.Id, RunStatus.Failed, FailureCode.SqlError, null, _clock.GetUtcNow().AddSeconds(4), "[]", null, default));

        var read = await runs.GetAsync(Ana, _project, run.Id, default);
        Assert.Equal(ReadOutcome.Found, read.Outcome);
        Assert.Equal(RunStatus.Succeeded, read.Run!.Run.Status);
        Assert.Contains("[redacted]", read.LogJson, StringComparison.Ordinal);
        Assert.DoesNotContain("10.0.0.5", read.LogJson, StringComparison.Ordinal);
        Assert.Contains("[path]", read.ResultJson, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Events_ForAnUnknownRun_ChangeNothing()
    {
        var runs = Runs();
        Assert.False(await runs.ApplyStartedAsync(Guid.CreateVersion7(), _clock.GetUtcNow(), default));
        Assert.False(await runs.ApplyFinishedAsync(Guid.CreateVersion7(), RunStatus.Succeeded, null, null, _clock.GetUtcNow(), "[]", "{}", default));
    }

    [Fact]
    public async Task FailedRun_ShowsNoResult_EvenIfTheEventCarriesOne()
    {
        var run = await QueuedRun();
        var runs = Runs();
        await runs.ApplyStartedAsync(run.Id, _clock.GetUtcNow(), default);
        await runs.ApplyFinishedAsync(run.Id, RunStatus.Failed, FailureCode.SqlError, null, _clock.GetUtcNow(), "[]", "{\"tables\":[]}", default);
        Assert.Null((await runs.GetAsync(Ana, _project, run.Id, default)).ResultJson);
    }

    [Fact]
    public async Task Get_AnotherUsersRun_OrAnotherProject_OrUnknown_IsNotFound()
    {
        var run = await QueuedRun();
        var runs = Runs();
        Assert.Equal(ReadOutcome.NotFound, (await runs.GetAsync(Ben, _project, run.Id, default)).Outcome);
        Assert.Equal(ReadOutcome.NotFound, (await runs.GetAsync(Ana, Guid.CreateVersion7(), run.Id, default)).Outcome);
        Assert.Equal(ReadOutcome.NotFound, (await runs.GetAsync(Ana, _project, Guid.CreateVersion7(), default)).Outcome);
        Assert.Equal(ReadOutcome.NotFound, (await runs.GetScriptAsync(Ben, _project, run.Id, default)).Outcome);
    }

    [Fact]
    public async Task Get_AnExpiredRun_IsExpiredForItsOwnerOnly()
    {
        var run = await QueuedRun();
        _store.Expire(run.Id);
        var runs = Runs();
        Assert.Equal(ReadOutcome.Expired, (await runs.GetAsync(Ana, _project, run.Id, default)).Outcome);
        Assert.Equal(ReadOutcome.NotFound, (await runs.GetAsync(Ben, _project, run.Id, default)).Outcome);
    }

    [Fact]
    public async Task Script_IsTheExactGeneratedScript()
    {
        var run = await QueuedRun();
        var (outcome, script) = await Runs().GetScriptAsync(Ana, _project, run.Id, default);
        Assert.Equal(ReadOutcome.Found, outcome);
        Assert.Equal(Script, script);
    }

    [Fact]
    public async Task List_ChecksTheProjectFirst_AndListsOnlyTheOwnersRuns()
    {
        var first = await QueuedRun();
        _clock.Advance(TimeSpan.FromSeconds(1));
        var second = await QueuedRun();
        var runs = Runs();
        var list = await runs.ListAsync(Ana, "t", _project, "c", default);
        Assert.Equal([second.Id, first.Id], list.Runs!.Select(r => r.Run.Id));
        Assert.Empty((await runs.ListAsync(Ben, "t", _project, "c", default)).Runs!);

        _projects.ProjectFailure = UpstreamFailure.NotFound;
        Assert.Equal(RequestRefusal.ProjectNotFound, (await runs.ListAsync(Ana, "t", _project, "c", default)).Refusal);
        _projects.ProjectFailure = UpstreamFailure.Unavailable;
        Assert.Equal(RequestRefusal.Unavailable, (await runs.ListAsync(Ana, "t", _project, "c", default)).Refusal);
    }

    // ---- T065/T069 quotas (FR-030 – FR-033) -------------------------------------------------------

    [Fact]
    public async Task Quota_ASecondUnfinishedRun_IsRefusedBeforeAnyUpstreamCall()
    {
        _limits = RunLimits.Default;
        await QueuedRun();
        var calls = _projects.Calls;
        var refused = await Runs().RequestAsync(Ana, "t", _project, null, "c", default);
        Assert.Equal(RequestRefusal.Quota, refused.Refusal);
        Assert.Equal(QuotaOutcome.UserActive, refused.Quota!.Outcome);
        Assert.Equal(calls, _projects.Calls);
        Assert.Single(_queue.Published);
    }

    [Fact]
    public async Task Quota_EveryQueuedRunCountsTowardTheHour_WhateverItsOutcome()
    {
        _limits = RunLimits.Default with { RunsPerHour = 3 };
        var runs = Runs();
        for (var i = 0; i < 3; i++)
        {
            var run = await QueuedRun();
            await runs.ApplyStartedAsync(run.Id, _clock.GetUtcNow(), default);
            await runs.ApplyFinishedAsync(run.Id, i == 0 ? RunStatus.Succeeded : RunStatus.Failed, i == 0 ? null : FailureCode.SqlError, null, _clock.GetUtcNow(), "[]", null, default);
            _clock.Advance(TimeSpan.FromMinutes(10));
        }

        var refused = await runs.RequestAsync(Ana, "t", _project, null, "c", default);
        Assert.Equal(QuotaOutcome.UserHourly, refused.Quota!.Outcome);
        Assert.Equal(30 * 60, refused.Quota.RetryAfterSeconds);
        _clock.Advance(TimeSpan.FromMinutes(31));
        Assert.NotNull((await runs.RequestAsync(Ana, "t", _project, null, "c", default)).Accepted);
    }

    [Theory]
    [InlineData("notFound")]
    [InlineData("archived")]
    [InlineData("invalid")]
    [InlineData("unavailable")]
    [InlineData("rejected")]
    public async Task Quota_ARefusalAfterTheReservation_ReleasesIt(string refusal)
    {
        _limits = RunLimits.Default;
        switch (refusal)
        {
            case "notFound": _projects.ProjectFailure = UpstreamFailure.NotFound; break;
            case "archived": _projects.Projects[_project] = new ProjectInfo(_project, Archived: true, LatestRevision: 4); break;
            case "invalid": _engine.Answer = Generation.Failed(GenerationOutcome.ModelInvalid, "[]"); break;
            case "unavailable": _engine.Answer = Generation.Failed(GenerationOutcome.Unavailable); break;
            default: _queue.Outcome = PublishOutcome.Rejected; break;
        }

        Assert.Null((await Runs().RequestAsync(Ana, "t", _project, null, "c", default)).Accepted);
        Assert.Empty(_quota.Active(Ana));
        Assert.Equal(0, _quota.StartedInTheHour(Ana));
        Assert.Empty(_quota.Waiting);
    }

    [Fact]
    public async Task Quota_StartAndFinish_FreeTheQueueAndTheUser_AndThePositionIsShown()
    {
        _limits = RunLimits.Default;
        var accepted = (await Runs().RequestAsync(Ana, "t", _project, null, "c", default)).Accepted!;
        Assert.Equal(1, accepted.QueuePosition);
        var runs = Runs();
        Assert.Equal(1, (await runs.GetAsync(Ana, _project, accepted.Run.Id, default)).Run!.QueuePosition);
        await runs.ApplyStartedAsync(accepted.Run.Id, _clock.GetUtcNow(), default);
        Assert.Empty(_quota.Waiting);
        Assert.Null((await runs.GetAsync(Ana, _project, accepted.Run.Id, default)).Run!.QueuePosition);
        Assert.Single(_quota.Active(Ana));
        await runs.ApplyFinishedAsync(accepted.Run.Id, RunStatus.Succeeded, null, null, _clock.GetUtcNow(), "[]", null, default);
        Assert.Empty(_quota.Active(Ana));
        Assert.NotNull((await runs.RequestAsync(Ana, "t", _project, null, "c", default)).Accepted);
    }

    [Fact]
    public async Task Quota_AFullQueue_RefusesEveryone()
    {
        _limits = RunLimits.Default with { Waiting = 1 };
        await QueuedRun();
        var refused = await Runs().RequestAsync(Ben, "t", _project, null, "c", default);
        Assert.Equal(QuotaOutcome.Busy, refused.Quota!.Outcome);
    }

    [Fact]
    public async Task Expired_AQueuedRun_FailsAsQueueExpired_AndFreesTheUser()
    {
        _limits = RunLimits.Default;
        var run = await QueuedRun();
        var runs = Runs();
        Assert.True(await runs.ApplyExpiredAsync(run.Id, default));
        Assert.False(await runs.ApplyExpiredAsync(run.Id, default));
        var read = await runs.GetAsync(Ana, _project, run.Id, default);
        Assert.Equal(RunStatus.Failed, read.Run!.Run.Status);
        Assert.Equal(FailureCode.QueueExpired, read.Run.Run.FailureCode);
        Assert.Empty(_quota.Active(Ana));
    }

    [Fact]
    public async Task Expired_ARunningRun_IsNotExpired()
    {
        var run = await QueuedRun();
        var runs = Runs();
        await runs.ApplyStartedAsync(run.Id, _clock.GetUtcNow(), default);
        Assert.False(await runs.ApplyExpiredAsync(run.Id, default));
    }

    // ---- T075/T078 cancel (FR-026) ----------------------------------------------------------------

    [Fact]
    public async Task Cancel_AQueuedRun_IsCancelledAtOnce_TellsTheWorkers_AndReleasesTheQuota()
    {
        _limits = RunLimits.Default;
        var run = await QueuedRun();
        var result = await Runs().CancelAsync(Ana, _project, run.Id, default);
        Assert.Equal(RunStatus.Cancelled, result.Run!.Run.Status);
        Assert.Equal(run.Id, Assert.Single(_queue.Cancelled).Id);
        Assert.Empty(_quota.Active(Ana));
        Assert.Contains("Cancelled before it started", (await Runs().GetAsync(Ana, _project, run.Id, default)).LogJson, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Cancel_ARunningRun_TellsTheWorkers_AndStaysRunningUntilTheyReport()
    {
        var run = await QueuedRun();
        var runs = Runs();
        await runs.ApplyStartedAsync(run.Id, _clock.GetUtcNow(), default);
        var result = await runs.CancelAsync(Ana, _project, run.Id, default);
        Assert.Equal(RunStatus.Running, result.Run!.Run.Status);
        Assert.Single(_queue.Cancelled);
        Assert.True(await runs.ApplyFinishedAsync(run.Id, RunStatus.Cancelled, null, null, _clock.GetUtcNow(), "[]", null, default));
    }

    [Fact]
    public async Task Cancel_AFinishedRun_ReturnsItUnchanged_AndPublishesNothing()
    {
        var run = await QueuedRun();
        var runs = Runs();
        await runs.ApplyStartedAsync(run.Id, _clock.GetUtcNow(), default);
        await runs.ApplyFinishedAsync(run.Id, RunStatus.Succeeded, null, null, _clock.GetUtcNow(), "[]", null, default);
        var result = await runs.CancelAsync(Ana, _project, run.Id, default);
        Assert.Equal(RunStatus.Succeeded, result.Run!.Run.Status);
        Assert.Empty(_queue.Cancelled);
    }

    [Fact]
    public async Task Cancel_AnotherUsersRun_IsNotFound_AndChangesNothing()
    {
        var run = await QueuedRun();
        Assert.Equal(ReadOutcome.NotFound, (await Runs().CancelAsync(Ben, _project, run.Id, default)).Outcome);
        Assert.Empty(_queue.Cancelled);
        Assert.Equal(RunStatus.Queued, (await Runs().GetAsync(Ana, _project, run.Id, default)).Run!.Run.Status);
    }

    [Fact]
    public async Task Cancel_WhenTheBrokerIsDown_IsUnavailable_AndChangesNothing()
    {
        var run = await QueuedRun();
        _queue.CancelOutcome = PublishOutcome.Unavailable;
        var result = await Runs().CancelAsync(Ana, _project, run.Id, default);
        Assert.True(result.Unavailable);
        Assert.Equal(RunStatus.Queued, (await Runs().GetAsync(Ana, _project, run.Id, default)).Run!.Run.Status);
    }

    [Fact]
    public void JsonTextRedactor_KeepsStructureAndModelText()
    {
        Assert.Equal("{\"a\":[\"customer\",1,true,null,{\"b\":\"[redacted]\"}]}", JsonTextRedactor.Redact("{\"a\":[\"customer\",1,true,null,{\"b\":\"10.1.2.3\"}]}"));
        Assert.Equal("null", JsonTextRedactor.Redact("null"));
    }

    // ---------------------------------------------------------------------------------------------

    private sealed class FakeProjects : IProjects
    {
        public Dictionary<Guid, ProjectInfo> Projects { get; } = [];
        public Dictionary<(Guid, int), byte[]> Documents { get; } = [];
        public UpstreamFailure? ProjectFailure { get; set; }
        public UpstreamFailure? DocumentFailure { get; set; }
        public string? LastToken { get; private set; }
        public int Calls { get; private set; }

        public Task<Upstream<ProjectInfo>> GetProjectAsync(Guid projectId, string accessToken, string correlationId, CancellationToken cancellationToken)
        {
            Calls++;
            LastToken = accessToken;
            if (ProjectFailure is { } failure)
            {
                return Task.FromResult(Upstream.Failed<ProjectInfo>(failure));
            }

            return Task.FromResult(Projects.TryGetValue(projectId, out var info) ? Upstream.Of<ProjectInfo>(info) : Upstream.Failed<ProjectInfo>(UpstreamFailure.NotFound));
        }

        public Task<Upstream<byte[]>> GetDocumentAsync(Guid projectId, int revision, string accessToken, string correlationId, CancellationToken cancellationToken)
        {
            if (DocumentFailure is { } failure)
            {
                return Task.FromResult(Upstream.Failed<byte[]>(failure));
            }

            return Task.FromResult(Documents.TryGetValue((projectId, revision), out var bytes) ? Upstream.Of<byte[]>(bytes) : Upstream.Failed<byte[]>(UpstreamFailure.NotFound));
        }
    }

    private sealed class FakeEngine : IEngine
    {
        public Generation Answer { get; set; } = Generation.Failed(GenerationOutcome.Unavailable);
        public byte[]? LastDocument { get; private set; }

        public Task<Generation> GenerateSqlAsync(byte[] document, string correlationId, CancellationToken cancellationToken)
        {
            LastDocument = document;
            return Task.FromResult(Answer);
        }
    }

    private sealed class FakePublisher : IJobPublisher
    {
        public PublishOutcome Outcome { get; set; } = PublishOutcome.Published;
        public PublishOutcome CancelOutcome { get; set; } = PublishOutcome.Published;
        public List<(Run Run, string Script, int TimeSeconds)> Published { get; } = [];
        public List<Run> Cancelled { get; } = [];

        public Task<PublishOutcome> PublishCancelAsync(Run run, CancellationToken cancellationToken)
        {
            if (CancelOutcome == PublishOutcome.Published)
            {
                Cancelled.Add(run);
            }

            return Task.FromResult(CancelOutcome);
        }

        public Task<PublishOutcome> PublishRunAsync(Run run, string script, int timeSeconds, CancellationToken cancellationToken)
        {
            if (Outcome == PublishOutcome.Published)
            {
                Published.Add((run, script, timeSeconds));
            }

            return Task.FromResult(Outcome);
        }
    }
}

/// <summary>An in-memory <see cref="IRunStore"/> with the same compare-and-set rule as Redis.</summary>
public sealed class InMemoryRunStore : IRunStore
{
    private readonly Dictionary<Guid, (StoredRun Stored, string Script, string? Log, string? Result)> _runs = [];
    private readonly Dictionary<Guid, Guid> _tombstones = [];

    public IReadOnlyCollection<Guid> Runs => _runs.Keys;

    public void Expire(Guid runId) => _runs.Remove(runId);

    public Task CreateAsync(Run run, string script, string warningsJson, CancellationToken cancellationToken)
    {
        _runs[run.Id] = (new StoredRun(run, warningsJson), script, null, null);
        _tombstones[run.Id] = run.Owner.Value;
        return Task.CompletedTask;
    }

    public Task<StoredRun?> GetAsync(Guid runId, CancellationToken cancellationToken) =>
        Task.FromResult(_runs.TryGetValue(runId, out var entry) ? entry.Stored : null);

    public Task<string?> GetScriptAsync(Guid runId, CancellationToken cancellationToken) =>
        Task.FromResult(_runs.TryGetValue(runId, out var entry) ? entry.Script : null);

    public Task<(string? LogJson, string? ResultJson)> GetOutputAsync(Guid runId, CancellationToken cancellationToken) =>
        Task.FromResult(_runs.TryGetValue(runId, out var entry) ? (entry.Log, entry.Result) : ((string?)null, (string?)null));

    public Task<bool> TryUpdateAsync(Run expected, Run replacement, string? logJson, string? resultJson, CancellationToken cancellationToken)
    {
        if (!_runs.TryGetValue(expected.Id, out var entry) || entry.Stored.Run != expected)
        {
            return Task.FromResult(false);
        }

        _runs[expected.Id] = (entry.Stored with { Run = replacement }, entry.Script, logJson ?? entry.Log, resultJson ?? entry.Result);
        return Task.FromResult(true);
    }

    public Task<Guid?> TombstoneOwnerAsync(Guid runId, CancellationToken cancellationToken) =>
        Task.FromResult(_tombstones.TryGetValue(runId, out var owner) ? owner : (Guid?)null);

    public Task<IReadOnlyList<StoredRun>> ListAsync(OwnerId owner, Guid projectId, int limit, CancellationToken cancellationToken) =>
        Task.FromResult<IReadOnlyList<StoredRun>>([.. _runs.Values
            .Select(entry => entry.Stored)
            .Where(stored => stored.Run.Owner == owner && stored.Run.ProjectId == projectId)
            .OrderByDescending(stored => stored.Run.QueuedAt)
            .ThenByDescending(stored => stored.Run.Id)
            .Take(limit)]);

    public Task DeleteAsync(Run run, CancellationToken cancellationToken)
    {
        _runs.Remove(run.Id);
        _tombstones.Remove(run.Id);
        return Task.CompletedTask;
    }
}
