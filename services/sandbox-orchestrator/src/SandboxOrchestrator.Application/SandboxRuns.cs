using System.Security.Cryptography;
using System.Text;
using SandboxOrchestrator.Domain;

namespace SandboxOrchestrator.Application;

/// <summary>Why a run request was refused, and what to answer (contracts/api.md §2).</summary>
public enum RequestRefusal
{
    ProjectNotFound,
    RevisionNotFound,
    ProjectArchived,
    ModelInvalid,
    Busy,
    Unavailable,
    Internal,

    /// <summary>A quota or a full queue (<see cref="RequestResult.Quota"/> says which).</summary>
    Quota,
}

public sealed record RequestResult(StoredRun? Accepted, RequestRefusal? Refusal, string? IssuesJson = null)
{
    public QuotaDecision? Quota { get; init; }
}

public enum ReadOutcome
{
    Found,
    NotFound,
    Expired,
}

public sealed record RunRead(ReadOutcome Outcome, StoredRun? Run = null, string? LogJson = null, string? ResultJson = null);

public sealed record ListResult(IReadOnlyList<StoredRun>? Runs, RequestRefusal? Refusal);

/// <summary>A cancel request's answer (contracts/api.md §3): the run after it, or why there is none.</summary>
public sealed record CancelResult(ReadOutcome Outcome, StoredRun? Run = null, bool Unavailable = false);

/// <summary>
/// The sandbox run use cases (research R9 – R12; FR-001 – FR-026). The orchestrator never takes a
/// script or a document from the client: it reads the saved revision from project-service as the
/// user and has the engine generate the script (FR-001 – FR-005, IV.6).
/// </summary>
public sealed class SandboxRuns(IProjects projects, IEngine engine, IRunStore store, IJobPublisher queue, IQuotaStore quota, TimeProvider clock, RunLimits limits)
{
    public const int ListLimit = 100;

    /// <summary>Request a run of the saved revision (latest when <paramref name="revision"/> is null).</summary>
    public async Task<RequestResult> RequestAsync(OwnerId owner, string accessToken, Guid projectId, int? revision, string correlationId, CancellationToken cancellationToken)
    {
        // Quotas first: nothing about the project is read before the reservation (FR-033).
        var runId = Guid.CreateVersion7();
        var decision = await quota.ReserveAsync(owner, runId, clock.GetUtcNow(), limits, cancellationToken).ConfigureAwait(false);
        if (!decision.IsReserved)
        {
            return new RequestResult(null, RequestRefusal.Quota) { Quota = decision };
        }

        RequestResult result;
        try
        {
            result = await PrepareAsync(runId, owner, accessToken, projectId, revision, correlationId, cancellationToken).ConfigureAwait(false);
        }
        catch
        {
            await quota.UnreserveAsync(owner, runId, CancellationToken.None).ConfigureAwait(false);
            throw;
        }

        if (result.Accepted is null)
        {
            // Every refusal after the reservation releases it (contracts/api.md §2).
            await quota.UnreserveAsync(owner, runId, CancellationToken.None).ConfigureAwait(false);
            return result;
        }

        return result with { Accepted = result.Accepted with { QueuePosition = await quota.QueuePositionAsync(runId, cancellationToken).ConfigureAwait(false) } };
    }

    private async Task<RequestResult> PrepareAsync(Guid runId, OwnerId owner, string accessToken, Guid projectId, int? revision, string correlationId, CancellationToken cancellationToken)
    {
        var project = await projects.GetProjectAsync(projectId, accessToken, correlationId, cancellationToken).ConfigureAwait(false);
        if (project.Value is not { } info)
        {
            return Refused(project.Failure == UpstreamFailure.NotFound ? RequestRefusal.ProjectNotFound : RequestRefusal.Unavailable);
        }

        if (info.Archived)
        {
            return Refused(RequestRefusal.ProjectArchived);
        }

        var number = revision ?? info.LatestRevision;
        var document = await projects.GetDocumentAsync(projectId, number, accessToken, correlationId, cancellationToken).ConfigureAwait(false);
        if (document.Value is not { } bytes)
        {
            return Refused(document.Failure == UpstreamFailure.NotFound ? RequestRefusal.RevisionNotFound : RequestRefusal.Unavailable);
        }

        var generation = await engine.GenerateSqlAsync(bytes, correlationId, cancellationToken).ConfigureAwait(false);
        switch (generation.Outcome)
        {
            case GenerationOutcome.ModelInvalid:
                return new RequestResult(null, RequestRefusal.ModelInvalid, generation.IssuesJson ?? "[]");
            case GenerationOutcome.DocumentRefused:
                // A document project-service accepted that the engine refuses: a bug, not the user's.
                return Refused(RequestRefusal.Internal);
            case GenerationOutcome.Unavailable:
                return Refused(RequestRefusal.Unavailable);
        }

        var script = generation.Sql!;
        var scriptBytes = Encoding.UTF8.GetBytes(script);
        var run = Run.Create(
            runId,
            owner,
            projectId,
            number,
            Convert.ToHexStringLower(SHA256.HashData(scriptBytes)),
            scriptBytes.Length,
            correlationId,
            clock.GetUtcNow());
        await store.CreateAsync(run, script, generation.WarningsJson, cancellationToken).ConfigureAwait(false);
        var published = await queue.PublishRunAsync(run, script, limits.TimeSeconds, cancellationToken).ConfigureAwait(false);
        if (published != PublishOutcome.Published)
        {
            await store.DeleteAsync(run, cancellationToken).ConfigureAwait(false);
            return Refused(published == PublishOutcome.Rejected ? RequestRefusal.Busy : RequestRefusal.Unavailable);
        }

        return new RequestResult(new StoredRun(run, generation.WarningsJson), null);
    }

    /// <summary>A worker's RunStarted (FR-020). False when it changed nothing (duplicate, late, unknown run).</summary>
    public async Task<bool> ApplyStartedAsync(Guid runId, DateTimeOffset startedAt, CancellationToken cancellationToken)
    {
        var stored = await store.GetAsync(runId, cancellationToken).ConfigureAwait(false);
        if (stored?.Run.Start(startedAt) is not { } next)
        {
            return false;
        }

        if (!await store.TryUpdateAsync(stored.Run, next, null, null, cancellationToken).ConfigureAwait(false))
        {
            return false;
        }

        await quota.StartedAsync(stored.Run.Owner, runId, cancellationToken).ConfigureAwait(false);
        return true;
    }

    /// <summary>
    /// A worker's RunFinished (FR-020 – FR-023). The log and result pass the second sanitization
    /// scan before they are stored (research R12). False when it changed nothing.
    /// </summary>
    public async Task<bool> ApplyFinishedAsync(Guid runId, RunStatus status, FailureCode? failure, string? limitReached, DateTimeOffset finishedAt, string logJson, string? resultJson, CancellationToken cancellationToken)
    {
        var stored = await store.GetAsync(runId, cancellationToken).ConfigureAwait(false);
        if (stored?.Run.Finish(status, failure, limitReached, finishedAt, limits.Retention) is not { } next)
        {
            return false;
        }

        var log = JsonTextRedactor.Redact(logJson);
        var result = status == RunStatus.Succeeded && resultJson is not null ? JsonTextRedactor.Redact(resultJson) : null;
        if (!await store.TryUpdateAsync(stored.Run, next, log, result, cancellationToken).ConfigureAwait(false))
        {
            return false;
        }

        await quota.FinishedAsync(stored.Run.Owner, runId, cancellationToken).ConfigureAwait(false);
        return true;
    }

    /// <summary>
    /// A job no worker started within the queue's 5 minutes, dead-lettered by the broker (FR-032,
    /// research R6): failed / <c>QUEUE_EXPIRED</c>, and its quota released. False when it changed nothing.
    /// </summary>
    public async Task<bool> ApplyExpiredAsync(Guid runId, CancellationToken cancellationToken)
    {
        var stored = await store.GetAsync(runId, cancellationToken).ConfigureAwait(false);
        if (stored is not { Run.Status: RunStatus.Queued } || stored.Run.Finish(RunStatus.Failed, FailureCode.QueueExpired, null, clock.GetUtcNow(), limits.Retention) is not { } next)
        {
            return false;
        }

        if (!await store.TryUpdateAsync(stored.Run, next, Timeline("[{\"at\":\"{0}\",\"kind\":\"timeline\",\"message\":\"No sandbox could start this run within 5 minutes\"}]"), null, cancellationToken).ConfigureAwait(false))
        {
            return false;
        }

        await quota.FinishedAsync(stored.Run.Owner, runId, cancellationToken).ConfigureAwait(false);
        return true;
    }

    /// <summary>
    /// Cancels the owner's queued or running run (FR-026; contracts/api.md §3). Every worker is told
    /// first; a queued run is then cancelled at once and its quota released, a running one is
    /// cancelled by its worker. A finished run is returned unchanged. The same "not found" rules as
    /// <see cref="GetAsync"/> apply.
    /// </summary>
    public async Task<CancelResult> CancelAsync(OwnerId owner, Guid projectId, Guid runId, CancellationToken cancellationToken)
    {
        var read = await GetAsync(owner, projectId, runId, cancellationToken).ConfigureAwait(false);
        if (read.Outcome != ReadOutcome.Found)
        {
            return new CancelResult(read.Outcome);
        }

        var stored = read.Run!;
        if (stored.Run.IsFinished)
        {
            return new CancelResult(ReadOutcome.Found, stored);
        }

        if (await queue.PublishCancelAsync(stored.Run, cancellationToken).ConfigureAwait(false) != PublishOutcome.Published)
        {
            return new CancelResult(ReadOutcome.Found, stored, Unavailable: true);
        }

        if (stored.Run.Status == RunStatus.Queued
            && stored.Run.Finish(RunStatus.Cancelled, null, null, clock.GetUtcNow(), limits.Retention) is { } cancelled
            && await store.TryUpdateAsync(stored.Run, cancelled, Timeline("[{\"at\":\"{0}\",\"kind\":\"timeline\",\"message\":\"Cancelled before it started\"}]"), null, cancellationToken).ConfigureAwait(false))
        {
            await quota.FinishedAsync(owner, runId, cancellationToken).ConfigureAwait(false);
            return new CancelResult(ReadOutcome.Found, new StoredRun(cancelled, stored.WarningsJson));
        }

        // Running (or it has just started): its worker reports "cancelled" within seconds.
        var current = await GetAsync(owner, projectId, runId, cancellationToken).ConfigureAwait(false);
        return new CancelResult(ReadOutcome.Found, current.Run ?? stored);
    }

    /// <summary>
    /// Feature 015: the project is being deleted permanently. The owner's finished runs of it are
    /// deleted at once; queued and running ones are cancelled and expire after their retention.
    /// Returns how many runs were found.
    /// </summary>
    public async Task<int> ForgetProjectAsync(OwnerId owner, Guid projectId, CancellationToken cancellationToken)
    {
        var runs = await store.ListAsync(owner, projectId, int.MaxValue, cancellationToken).ConfigureAwait(false);
        foreach (var stored in runs)
        {
            if (stored.Run.IsFinished)
            {
                await store.DeleteAsync(stored.Run, cancellationToken).ConfigureAwait(false);
            }
            else
            {
                await CancelAsync(owner, projectId, stored.Run.Id, cancellationToken).ConfigureAwait(false);
            }
        }

        return runs.Count;
    }

    private string Timeline(string template) =>
        template.Replace("{0}", clock.GetUtcNow().UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture), StringComparison.Ordinal);

    /// <summary>
    /// A run of the owner's project (FR-002, FR-024): anything not the caller's, not this project's,
    /// or unknown is "not found"; an expired run is "expired" for its owner only.
    /// </summary>
    public async Task<RunRead> GetAsync(OwnerId owner, Guid projectId, Guid runId, CancellationToken cancellationToken)
    {
        var stored = await store.GetAsync(runId, cancellationToken).ConfigureAwait(false);
        if (stored is null)
        {
            var tombstone = await store.TombstoneOwnerAsync(runId, cancellationToken).ConfigureAwait(false);
            return new RunRead(tombstone == owner.Value ? ReadOutcome.Expired : ReadOutcome.NotFound);
        }

        if (stored.Run.Owner != owner || stored.Run.ProjectId != projectId)
        {
            return new RunRead(ReadOutcome.NotFound);
        }

        var (log, result) = await store.GetOutputAsync(runId, cancellationToken).ConfigureAwait(false);
        return new RunRead(ReadOutcome.Found, await WithPositionAsync(stored, cancellationToken).ConfigureAwait(false), log, stored.Run.Status == RunStatus.Succeeded ? result : null);
    }

    /// <summary>The exact script a run executed (FR-024a), under the same rules as <see cref="GetAsync"/>.</summary>
    public async Task<(ReadOutcome Outcome, string? Script)> GetScriptAsync(OwnerId owner, Guid projectId, Guid runId, CancellationToken cancellationToken)
    {
        var read = await GetAsync(owner, projectId, runId, cancellationToken).ConfigureAwait(false);
        if (read.Outcome != ReadOutcome.Found)
        {
            return (read.Outcome, null);
        }

        var script = await store.GetScriptAsync(runId, cancellationToken).ConfigureAwait(false);
        return script is null ? (ReadOutcome.Expired, null) : (ReadOutcome.Found, script);
    }

    /// <summary>
    /// The owner's unexpired runs of a project, newest first (FR-025). The project is checked at
    /// project-service first, so another user's project answers exactly like an unknown one (FR-002).
    /// </summary>
    public async Task<ListResult> ListAsync(OwnerId owner, string accessToken, Guid projectId, string correlationId, CancellationToken cancellationToken)
    {
        var project = await projects.GetProjectAsync(projectId, accessToken, correlationId, cancellationToken).ConfigureAwait(false);
        if (project.Value is null)
        {
            return new ListResult(null, project.Failure == UpstreamFailure.NotFound ? RequestRefusal.ProjectNotFound : RequestRefusal.Unavailable);
        }

        var runs = await store.ListAsync(owner, projectId, ListLimit, cancellationToken).ConfigureAwait(false);
        var withPositions = new List<StoredRun>(runs.Count);
        foreach (var run in runs)
        {
            withPositions.Add(await WithPositionAsync(run, cancellationToken).ConfigureAwait(false));
        }

        return new ListResult(withPositions, null);
    }

    private async Task<StoredRun> WithPositionAsync(StoredRun stored, CancellationToken cancellationToken) =>
        stored.Run.Status == RunStatus.Queued
            ? stored with { QueuePosition = await quota.QueuePositionAsync(stored.Run.Id, cancellationToken).ConfigureAwait(false) }
            : stored;

    private static RequestResult Refused(RequestRefusal refusal) => new(null, refusal);
}
