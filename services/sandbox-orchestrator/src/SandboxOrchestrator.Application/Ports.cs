using SandboxOrchestrator.Domain;

namespace SandboxOrchestrator.Application;

/// <summary>What project-service says about a project the user asked for (research R9 step 4).</summary>
public sealed record ProjectInfo(Guid Id, bool Archived, int LatestRevision);

/// <summary>Why an upstream call gave no value: the owner check refused it, or it failed.</summary>
public enum UpstreamFailure
{
    NotFound,
    Unavailable,
}

/// <summary>A value, or why there is none.</summary>
public sealed record Upstream<T>(T? Value, UpstreamFailure? Failure)
    where T : class;

public static class Upstream
{
    public static Upstream<T> Of<T>(T value)
        where T : class => new(value, null);

    public static Upstream<T> Failed<T>(UpstreamFailure failure)
        where T : class => new(null, failure);
}

/// <summary>
/// project-service, called with the user's own access token so it checks the owner itself
/// (IV.1, IV.2) and the orchestrator's per-caller credential (ADR-0014).
/// </summary>
public interface IProjects
{
    Task<Upstream<ProjectInfo>> GetProjectAsync(Guid projectId, string accessToken, string correlationId, CancellationToken cancellationToken);

    /// <summary>The revision's stored document, byte for byte.</summary>
    Task<Upstream<byte[]>> GetDocumentAsync(Guid projectId, int revision, string accessToken, string correlationId, CancellationToken cancellationToken);
}

public enum GenerationOutcome
{
    Script,
    ModelInvalid,
    DocumentRefused,
    Unavailable,
}

/// <summary>
/// The engine's answer to generate-sql. <see cref="WarningsJson"/> and <see cref="IssuesJson"/>
/// are the engine's issue arrays exactly as it sent them (sandbox.v1.yaml Issue).
/// </summary>
public sealed record Generation(GenerationOutcome Outcome, string? Sql, string WarningsJson, string? IssuesJson)
{
    public static Generation Failed(GenerationOutcome outcome, string? issuesJson = null) => new(outcome, null, "[]", issuesJson);
}

/// <summary>The schema engine (feature 003): the only source of scripts (FR-003, IV.6).</summary>
public interface IEngine
{
    Task<Generation> GenerateSqlAsync(byte[] document, string correlationId, CancellationToken cancellationToken);
}

/// <summary>A run as stored, with what the API returns besides the run itself.</summary>
public sealed record StoredRun(Run Run, string WarningsJson)
{
    /// <summary>The run's 1-based place in the waiting queue while it is queued (FR-020).</summary>
    public int? QueuePosition { get; init; }
}

/// <summary>The orchestrator's run store (data-model.md §5; Redis in the stack).</summary>
public interface IRunStore
{
    Task CreateAsync(Run run, string script, string warningsJson, CancellationToken cancellationToken);

    Task<StoredRun?> GetAsync(Guid runId, CancellationToken cancellationToken);

    Task<string?> GetScriptAsync(Guid runId, CancellationToken cancellationToken);

    /// <summary>The run's log and result as JSON (null when there are none yet).</summary>
    Task<(string? LogJson, string? ResultJson)> GetOutputAsync(Guid runId, CancellationToken cancellationToken);

    /// <summary>
    /// Replaces <paramref name="expected"/> by <paramref name="replacement"/> only if the stored run is
    /// still exactly <paramref name="expected"/> (compare-and-set); stores the log and result with
    /// it. False when another event got there first.
    /// </summary>
    Task<bool> TryUpdateAsync(Run expected, Run replacement, string? logJson, string? resultJson, CancellationToken cancellationToken);

    /// <summary>The owner of an expired run (the 7-day tombstone, FR-024), or null.</summary>
    Task<Guid?> TombstoneOwnerAsync(Guid runId, CancellationToken cancellationToken);

    /// <summary>The owner's runs of the project that haven't expired, newest first, at most <paramref name="limit"/>.</summary>
    Task<IReadOnlyList<StoredRun>> ListAsync(OwnerId owner, Guid projectId, int limit, CancellationToken cancellationToken);

    /// <summary>Removes a run that was never queued (its publish failed).</summary>
    Task DeleteAsync(Run run, CancellationToken cancellationToken);
}

public enum PublishOutcome
{
    Published,

    /// <summary>The broker refused it: the queue is at its length limit (FR-032).</summary>
    Rejected,
    Unavailable,
}

/// <summary>The job queue to the workers (RabbitMQ in the stack, ADR-0013).</summary>
public interface IJobPublisher
{
    Task<PublishOutcome> PublishRunAsync(Run run, string script, int timeSeconds, CancellationToken cancellationToken);

    /// <summary>Asks every worker to cancel the run (the control fanout, research R13).</summary>
    Task<PublishOutcome> PublishCancelAsync(Run run, CancellationToken cancellationToken);
}

/// <summary>
/// The per-user quotas and the waiting queue (data-model.md §4; FR-030 – FR-034). A reservation
/// is taken before anything about the project is read (FR-033) and released on every later
/// refusal; the hourly count keeps every run that was queued, whatever its outcome (FR-031).
/// </summary>
public interface IQuotaStore
{
    /// <summary>Checks the limits and, if they allow it, reserves the run in one atomic step.</summary>
    Task<QuotaDecision> ReserveAsync(OwnerId owner, Guid runId, DateTimeOffset now, RunLimits limits, CancellationToken cancellationToken);

    /// <summary>Undoes a reservation of a run that was never queued: not active, not waiting, not counted.</summary>
    Task UnreserveAsync(OwnerId owner, Guid runId, CancellationToken cancellationToken);

    /// <summary>The run started: it no longer waits (it stays active and counted).</summary>
    Task StartedAsync(OwnerId owner, Guid runId, CancellationToken cancellationToken);

    /// <summary>The run finished: it is neither active nor waiting (it stays counted for the hour).</summary>
    Task FinishedAsync(OwnerId owner, Guid runId, CancellationToken cancellationToken);

    /// <summary>The run's 1-based place in the waiting queue, or null when it isn't waiting.</summary>
    Task<int?> QueuePositionAsync(Guid runId, CancellationToken cancellationToken);
}
