using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using SandboxOrchestrator.Domain;

namespace SandboxOrchestrator.Application;

/// <summary>A structured call of a session's generated API (never SQL).</summary>
public sealed record ApiCallRequest(string Method, string Table, IReadOnlyList<string>? Key, IReadOnlyList<KeyValuePair<string, string>> Query, string? Body);

/// <summary>The worker's answer to a start request.</summary>
public sealed record ApiStartReply(string WorkerId, bool Ready, string? FailureMessage, IReadOnlyList<ApiTableInfo> Tables);

/// <summary>The worker's answer to a call.</summary>
public sealed record ApiCallReply(int Status, string? Body, int ElapsedMs);

public enum BrokerOutcome
{
    Answered,

    /// <summary>The start queue is full (reject-publish).</summary>
    Busy,

    /// <summary>The broker can't be reached.</summary>
    Unavailable,

    /// <summary>No answer in time.</summary>
    Timeout,

    /// <summary>No worker queue for the session: its worker is gone.</summary>
    Gone,
}

/// <summary>Request/reply with the workers over RabbitMQ (feature 013, ADR-0017).</summary>
public interface IApiBroker
{
    Task<(BrokerOutcome Outcome, ApiStartReply? Reply)> StartAsync(Guid sessionId, OwnerId owner, Guid projectId, int revision, string script, ApiSessionLimits limits, string correlationId, CancellationToken cancellationToken);

    Task<(BrokerOutcome Outcome, ApiCallReply? Reply)> CallAsync(ApiSession session, ApiCallRequest request, ApiSessionLimits limits, string correlationId, CancellationToken cancellationToken);

    /// <summary>Tells the session's worker to drop it now (one-way; the worker's own expiry is the backstop).</summary>
    Task EndAsync(ApiSession session, ApiEndReason reason, string correlationId, CancellationToken cancellationToken);
}

/// <summary>Sessions and the per-user API quotas (Redis in the stack).</summary>
public interface IApiSessionStore
{
    /// <summary>Checks the active and hourly session limits and reserves the session in one atomic step.</summary>
    Task<ApiQuotaDecision> ReserveAsync(OwnerId owner, Guid sessionId, DateTimeOffset now, ApiSessionLimits limits, CancellationToken cancellationToken);

    /// <summary>Undoes a reservation of a session that never started: it isn't active, and isn't counted.</summary>
    Task UnreserveAsync(OwnerId owner, Guid sessionId, CancellationToken cancellationToken);

    /// <summary>The session ended: it is no longer active (it stays counted for the hour).</summary>
    Task ReleaseAsync(OwnerId owner, Guid sessionId, CancellationToken cancellationToken);

    /// <summary>Counts one API request against the per-minute limit.</summary>
    Task<ApiQuotaDecision> CountRequestAsync(OwnerId owner, DateTimeOffset now, ApiSessionLimits limits, CancellationToken cancellationToken);

    /// <summary>Stores the session (created or ended); it stays readable for an hour after its expiry.</summary>
    Task SaveAsync(ApiSession session, CancellationToken cancellationToken);

    Task<ApiSession?> GetAsync(Guid sessionId, CancellationToken cancellationToken);

    /// <summary>Sessions that haven't been marked ended and whose expiry has passed.</summary>
    /// <summary>Feature 015: the IDs of the owner's active sessions (the per-owner quota set).</summary>
    Task<IReadOnlyList<Guid>> ActiveAsync(OwnerId owner, CancellationToken cancellationToken);

    Task<IReadOnlyList<Guid>> DueAsync(DateTimeOffset now, int max, CancellationToken cancellationToken);
}

public enum ApiRefusal
{
    ProjectNotFound,
    RevisionNotFound,
    ProjectArchived,
    ModelInvalid,
    Quota,
    Failed,
    Busy,
    Unavailable,
    Internal,
}

/// <summary>A start's answer: the ready session, or why there is none.</summary>
public sealed record ApiStartResult(ApiSession? Session, ApiRefusal? Refusal)
{
    public ApiQuotaDecision? Quota { get; init; }

    public string? IssuesJson { get; init; }

    public string? FailureMessage { get; init; }
}

/// <summary>A call's answer as sent to the client: status, JSON body (null for 204), Retry-After.</summary>
public sealed record ApiCallResult(int Status, string? Body, int? RetryAfterSeconds = null, int ElapsedMs = 0);

/// <summary>
/// The API session use cases (feature 013, ADR-0017). Like runs, a session is started from the
/// saved revision only: the orchestrator reads it from project-service as the user, the engine
/// generates the script (schema and rows), and a worker creates the database. The client never
/// sends SQL, and calls are structured requests the worker's runner turns into parameterized SQL.
/// Anything not the caller's is "not found" (spec FR-005).
/// </summary>
public sealed class ApiSessions(IProjects projects, IEngine engine, IApiSessionStore store, IApiBroker broker, TimeProvider clock, ApiSessionLimits limits)
{
    public ApiSessionLimits Limits => limits;

    public async Task<ApiStartResult> StartAsync(OwnerId owner, string accessToken, Guid projectId, int? revision, string correlationId, CancellationToken cancellationToken)
    {
        // Quotas first: nothing about the project is read before the reservation.
        var sessionId = Guid.CreateVersion7();
        var decision = await store.ReserveAsync(owner, sessionId, clock.GetUtcNow(), limits, cancellationToken).ConfigureAwait(false);
        if (!decision.IsAllowed)
        {
            return new ApiStartResult(null, ApiRefusal.Quota) { Quota = decision };
        }

        ApiStartResult result;
        try
        {
            result = await PrepareAsync(sessionId, owner, accessToken, projectId, revision, correlationId, cancellationToken).ConfigureAwait(false);
        }
        catch
        {
            await store.UnreserveAsync(owner, sessionId, CancellationToken.None).ConfigureAwait(false);
            throw;
        }

        if (result.Session is null)
        {
            await store.UnreserveAsync(owner, sessionId, CancellationToken.None).ConfigureAwait(false);
        }

        return result;
    }

    private async Task<ApiStartResult> PrepareAsync(Guid sessionId, OwnerId owner, string accessToken, Guid projectId, int? revision, string correlationId, CancellationToken cancellationToken)
    {
        var project = await projects.GetProjectAsync(projectId, accessToken, correlationId, cancellationToken).ConfigureAwait(false);
        if (project.Value is not { } info)
        {
            return Refused(project.Failure == UpstreamFailure.NotFound ? ApiRefusal.ProjectNotFound : ApiRefusal.Unavailable);
        }

        if (info.Archived)
        {
            return Refused(ApiRefusal.ProjectArchived);
        }

        var number = revision ?? info.LatestRevision;
        var document = await projects.GetDocumentAsync(projectId, number, accessToken, correlationId, cancellationToken).ConfigureAwait(false);
        if (document.Value is not { } bytes)
        {
            return Refused(document.Failure == UpstreamFailure.NotFound ? ApiRefusal.RevisionNotFound : ApiRefusal.Unavailable);
        }

        var generation = await engine.GenerateSqlAsync(bytes, correlationId, cancellationToken).ConfigureAwait(false);
        switch (generation.Outcome)
        {
            case GenerationOutcome.ModelInvalid:
                return new ApiStartResult(null, ApiRefusal.ModelInvalid) { IssuesJson = generation.IssuesJson ?? "[]" };
            case GenerationOutcome.DocumentRefused:
                return Refused(ApiRefusal.Internal);
            case GenerationOutcome.Unavailable:
                return Refused(ApiRefusal.Unavailable);
        }

        var createdAt = clock.GetUtcNow();
        var (outcome, reply) = await broker.StartAsync(sessionId, owner, projectId, number, generation.Sql!, limits, correlationId, cancellationToken).ConfigureAwait(false);
        if (outcome != BrokerOutcome.Answered || reply is null)
        {
            return Refused(outcome == BrokerOutcome.Busy ? ApiRefusal.Busy : ApiRefusal.Unavailable);
        }

        if (!reply.Ready)
        {
            return new ApiStartResult(null, ApiRefusal.Failed) { FailureMessage = StoredTextScan.Redact(reply.FailureMessage ?? "The script failed.") };
        }

        var session = new ApiSession(sessionId, owner, projectId, number, reply.WorkerId, createdAt, createdAt + limits.Lifetime, null, null, reply.Tables);
        await store.SaveAsync(session, cancellationToken).ConfigureAwait(false);
        return new ApiStartResult(session, null);
    }

    /// <summary>The owner's session of this project, or null (unknown, another user's, another project's).</summary>
    public async Task<ApiSession?> GetAsync(OwnerId owner, Guid projectId, Guid sessionId, CancellationToken cancellationToken)
    {
        var session = await store.GetAsync(sessionId, cancellationToken).ConfigureAwait(false);
        return session is not null && session.Owner == owner && session.ProjectId == projectId ? session : null;
    }

    /// <summary>Ends the owner's session (idempotent). False when it isn't the caller's.</summary>
    public async Task<bool> EndAsync(OwnerId owner, Guid projectId, Guid sessionId, string correlationId, CancellationToken cancellationToken)
    {
        var session = await GetAsync(owner, projectId, sessionId, cancellationToken).ConfigureAwait(false);
        if (session is null)
        {
            return false;
        }

        await EndSessionAsync(session, ApiEndReason.Closed, correlationId, cancellationToken).ConfigureAwait(false);
        return true;
    }

    /// <summary>
    /// Feature 015: the project is being deleted permanently; ends every active session of the
    /// owner for that project. Returns how many were ended.
    /// </summary>
    public async Task<int> EndForProjectAsync(OwnerId owner, Guid projectId, string correlationId, CancellationToken cancellationToken)
    {
        var ended = 0;
        foreach (var id in await store.ActiveAsync(owner, cancellationToken).ConfigureAwait(false))
        {
            var session = await GetAsync(owner, projectId, id, cancellationToken).ConfigureAwait(false);
            if (session is { EndedAt: null })
            {
                await EndSessionAsync(session, ApiEndReason.Closed, correlationId, cancellationToken).ConfigureAwait(false);
                ended++;
            }
        }

        return ended;
    }

    /// <summary>One call of the generated API (spec FR-010 – FR-021). Null when the session isn't the caller's.</summary>
    public async Task<ApiCallResult?> CallAsync(OwnerId owner, Guid projectId, Guid sessionId, ApiCallRequest call, string correlationId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(call);
        var session = await GetAsync(owner, projectId, sessionId, cancellationToken).ConfigureAwait(false);
        if (session is null)
        {
            return null;
        }

        var now = clock.GetUtcNow();
        if (session.IsEnded(now))
        {
            if (session.EndedAt is null)
            {
                await EndSessionAsync(session, ApiEndReason.Expired, correlationId, cancellationToken).ConfigureAwait(false);
            }

            return Error(410, "API_SESSION_ENDED", "This API session has ended. Start a new one.", correlationId);
        }

        var quota = await store.CountRequestAsync(owner, now, limits, cancellationToken).ConfigureAwait(false);
        if (!quota.IsAllowed)
        {
            return Error(429, quota.Code!, quota.Message!, correlationId) with { RetryAfterSeconds = quota.RetryAfterSeconds };
        }

        if (call.Body is not null && Encoding.UTF8.GetByteCount(call.Body) > limits.MaxRequestBytes)
        {
            return Error(413, "REQUEST_TOO_LARGE", $"The body is larger than {limits.MaxRequestBytes / 1024} KB.", correlationId);
        }

        var (outcome, reply) = await broker.CallAsync(session, call, limits, correlationId, cancellationToken).ConfigureAwait(false);
        switch (outcome)
        {
            case BrokerOutcome.Answered when reply is not null:
                if (reply.Status == 410)
                {
                    // The worker no longer holds it (it restarted): the session is gone.
                    await EndSessionAsync(session, ApiEndReason.Lost, correlationId, cancellationToken).ConfigureAwait(false);
                }

                return new ApiCallResult(reply.Status, WithCorrelation(reply.Status, reply.Body, correlationId), ElapsedMs: reply.ElapsedMs);
            case BrokerOutcome.Timeout:
                return Error(504, "API_TIMEOUT", "The request took longer than its time limit.", correlationId);
            case BrokerOutcome.Gone:
                await EndSessionAsync(session, ApiEndReason.Lost, correlationId, cancellationToken).ConfigureAwait(false);
                return Error(410, "API_SESSION_ENDED", "This API session has ended. Start a new one.", correlationId);
            default:
                return Error(503, "SANDBOX_UNAVAILABLE", "The sandbox can't be reached right now. Try again in a moment.", correlationId) with { RetryAfterSeconds = 10 };
        }
    }

    /// <summary>The session's OpenAPI 3.1 document, or null when the session isn't the caller's.</summary>
    public async Task<JsonObject?> OpenApiAsync(OwnerId owner, Guid projectId, Guid sessionId, CancellationToken cancellationToken)
    {
        var session = await GetAsync(owner, projectId, sessionId, cancellationToken).ConfigureAwait(false);
        return session is null ? null : OpenApiBuilder.Build(session, BasePath(session), limits);
    }

    /// <summary>Ends sessions past their expiry that weren't marked ended (the reaper, every 30 s).</summary>
    public async Task<int> ExpireDueAsync(CancellationToken cancellationToken)
    {
        var ended = 0;
        foreach (var id in await store.DueAsync(clock.GetUtcNow(), 100, cancellationToken).ConfigureAwait(false))
        {
            if (await store.GetAsync(id, cancellationToken).ConfigureAwait(false) is { EndedAt: null } session)
            {
                await EndSessionAsync(session, ApiEndReason.Expired, "reaper", cancellationToken).ConfigureAwait(false);
                ended++;
            }
        }

        return ended;
    }

    /// <summary>The base path of the session's generated API.</summary>
    public static string BasePath(ApiSession session)
    {
        ArgumentNullException.ThrowIfNull(session);
        return $"/api/v1/projects/{session.ProjectId}/api-sessions/{session.Id}/rest";
    }

    private async Task EndSessionAsync(ApiSession session, ApiEndReason reason, string correlationId, CancellationToken cancellationToken)
    {
        if (session.EndedAt is not null)
        {
            return;
        }

        var ended = session.End(reason, clock.GetUtcNow());
        await store.SaveAsync(ended, cancellationToken).ConfigureAwait(false);
        await store.ReleaseAsync(session.Owner, session.Id, cancellationToken).ConfigureAwait(false);
        if (reason != ApiEndReason.Lost)
        {
            await broker.EndAsync(ended, ended.EndReason ?? reason, correlationId, cancellationToken).ConfigureAwait(false);
        }
    }

    /// <summary>Error answers of the worker get the correlation ID; every string passes the second scan.</summary>
    private static string? WithCorrelation(int status, string? body, string correlationId)
    {
        if (body is null)
        {
            return null;
        }

        JsonNode? node;
        try
        {
            node = JsonNode.Parse(body);
        }
        catch (System.Text.Json.JsonException)
        {
            return null;
        }

        if (status >= 400 && node is JsonObject error)
        {
            error["correlationId"] = correlationId;
            return JsonTextRedactor.Redact(error.ToJsonString());
        }

        return body;
    }

    private static ApiCallResult Error(int status, string code, string message, string correlationId) =>
        new(status, new JsonObject { ["code"] = code, ["message"] = message, ["correlationId"] = correlationId }.ToJsonString());

    private static ApiStartResult Refused(ApiRefusal refusal) => new(null, refusal);

    /// <summary>The script's SHA-256, as the worker checks it.</summary>
    public static string Sha256(string script) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(script)));
}
