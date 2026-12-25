using System.Text;
using System.Text.Json.Nodes;
using SandboxOrchestrator.Domain;

namespace SandboxOrchestrator.Application;

public enum WorksheetRefusal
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
public sealed record WorksheetStartResult(WorksheetSession? Session, WorksheetRefusal? Refusal)
{
    public WorksheetQuotaDecision? Quota { get; init; }

    public string? IssuesJson { get; init; }

    public string? FailureMessage { get; init; }
}

/// <summary>A query's answer as sent to the client: status, JSON body, Retry-After, and the outcome code for the log.</summary>
public sealed record WorksheetQueryResult(int Status, string Body, string Outcome, int? RetryAfterSeconds = null, int ElapsedMs = 0, int Rows = 0, string? Truncated = null);

/// <summary>
/// The SQL Worksheet use cases (feature 018, ADR-0018). A session is started like an API session,
/// from the saved revision only. A query is checked in this order, so that nothing reaches a
/// worker that the gate refuses, and a refusal is never counted (FR-030, FR-031):
/// owner and expiry, size (413), the engine's analysis (422), the quotas and the per-worker budget
/// in one atomic reservation (429/503), the worker, and the release. Anything not the caller's is
/// "not found" (FR-005).
/// </summary>
public sealed class WorksheetSessions(IProjects projects, IEngine engine, ISqlGate gate, IWorksheetStore store, IWorksheetBroker broker, TimeProvider clock, WorksheetLimits limits)
{
    private const string EndedMessage = "This worksheet session has ended. Start a new one.";

    public WorksheetLimits Limits => limits;

    public async Task<WorksheetStartResult> StartAsync(OwnerId owner, string accessToken, Guid projectId, int? revision, string correlationId, CancellationToken cancellationToken)
    {
        var sessionId = Guid.CreateVersion7();
        var decision = await store.ReserveSessionAsync(owner, sessionId, clock.GetUtcNow(), limits, cancellationToken).ConfigureAwait(false);
        if (!decision.IsAllowed)
        {
            return new WorksheetStartResult(null, WorksheetRefusal.Quota) { Quota = decision };
        }

        WorksheetStartResult result;
        try
        {
            result = await PrepareAsync(sessionId, owner, accessToken, projectId, revision, correlationId, cancellationToken).ConfigureAwait(false);
        }
        catch
        {
            await store.UnreserveSessionAsync(owner, sessionId, CancellationToken.None).ConfigureAwait(false);
            throw;
        }

        if (result.Session is null)
        {
            await store.UnreserveSessionAsync(owner, sessionId, CancellationToken.None).ConfigureAwait(false);
        }

        return result;
    }

    private async Task<WorksheetStartResult> PrepareAsync(Guid sessionId, OwnerId owner, string accessToken, Guid projectId, int? revision, string correlationId, CancellationToken cancellationToken)
    {
        var project = await projects.GetProjectAsync(projectId, accessToken, correlationId, cancellationToken).ConfigureAwait(false);
        if (project.Value is not { } info)
        {
            return Refused(project.Failure == UpstreamFailure.NotFound ? WorksheetRefusal.ProjectNotFound : WorksheetRefusal.Unavailable);
        }

        if (info.Archived)
        {
            return Refused(WorksheetRefusal.ProjectArchived);
        }

        var number = revision ?? info.LatestRevision;
        var document = await projects.GetDocumentAsync(projectId, number, accessToken, correlationId, cancellationToken).ConfigureAwait(false);
        if (document.Value is not { } bytes)
        {
            return Refused(document.Failure == UpstreamFailure.NotFound ? WorksheetRefusal.RevisionNotFound : WorksheetRefusal.Unavailable);
        }

        var generation = await engine.GenerateSqlAsync(bytes, correlationId, cancellationToken).ConfigureAwait(false);
        switch (generation.Outcome)
        {
            case GenerationOutcome.ModelInvalid:
                return new WorksheetStartResult(null, WorksheetRefusal.ModelInvalid) { IssuesJson = generation.IssuesJson ?? "[]" };
            case GenerationOutcome.DocumentRefused:
                return Refused(WorksheetRefusal.Internal);
            case GenerationOutcome.Unavailable:
                return Refused(WorksheetRefusal.Unavailable);
        }

        var createdAt = clock.GetUtcNow();
        var (outcome, reply) = await broker.StartWorksheetAsync(sessionId, owner, projectId, number, generation.Sql!, limits, correlationId, cancellationToken).ConfigureAwait(false);
        if (outcome != BrokerOutcome.Answered || reply is null)
        {
            return Refused(outcome == BrokerOutcome.Busy ? WorksheetRefusal.Busy : WorksheetRefusal.Unavailable);
        }

        if (!reply.Ready)
        {
            return new WorksheetStartResult(null, WorksheetRefusal.Failed) { FailureMessage = StoredTextScan.Redact(reply.FailureMessage ?? "The script failed.") };
        }

        var session = new WorksheetSession(sessionId, owner, projectId, number, reply.WorkerId, createdAt, createdAt + limits.Lifetime, null, null, reply.Tables);
        await store.SaveAsync(session, cancellationToken).ConfigureAwait(false);
        return new WorksheetStartResult(session, null);
    }

    /// <summary>The owner's session of this project, or null (unknown, another user's, another project's).</summary>
    public async Task<WorksheetSession?> GetAsync(OwnerId owner, Guid projectId, Guid sessionId, CancellationToken cancellationToken)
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

    /// <summary>The project is being deleted permanently: ends the owner's sessions of it.</summary>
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

    /// <summary>Cancels a running query of the owner's session (FR-025). False when the session isn't the caller's.</summary>
    public async Task<bool> CancelAsync(OwnerId owner, Guid projectId, Guid sessionId, Guid queryId, string correlationId, CancellationToken cancellationToken)
    {
        var session = await GetAsync(owner, projectId, sessionId, cancellationToken).ConfigureAwait(false);
        if (session is null)
        {
            return false;
        }

        if (!session.IsEnded(clock.GetUtcNow()))
        {
            await broker.CancelQueryAsync(session, queryId, correlationId, cancellationToken).ConfigureAwait(false);
        }

        return true;
    }

    /// <summary>One read-only query (FR-010 – FR-031). Null when the session isn't the caller's.</summary>
    public async Task<WorksheetQueryResult?> QueryAsync(OwnerId owner, Guid projectId, Guid sessionId, Guid queryId, string sql, string correlationId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(sql);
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

            return Error(410, "WORKSHEET_SESSION_ENDED", EndedMessage, correlationId);
        }

        if (sql.Length == 0)
        {
            return new WorksheetQueryResult(422, Envelope("QUERY_NOT_ALLOWED", "Type a query to run.", correlationId, "empty", null), "QUERY_NOT_ALLOWED");
        }

        if (Encoding.UTF8.GetByteCount(sql) > limits.MaxQueryBytes)
        {
            return Error(413, "QUERY_TOO_LARGE", $"The query is larger than {limits.MaxQueryBytes / 1024} KB.", correlationId);
        }

        var analysis = await gate.AnalyzeAsync(sql, [.. session.Tables.Select(t => t.Name)], correlationId, cancellationToken).ConfigureAwait(false);
        switch (analysis.Outcome)
        {
            case SqlAnalysisOutcome.TooLarge:
                return Error(413, "QUERY_TOO_LARGE", $"The query is larger than {limits.MaxQueryBytes / 1024} KB.", correlationId);
            case SqlAnalysisOutcome.Unavailable:
                return Error(503, "SANDBOX_UNAVAILABLE", "The query can't be checked right now. Try again in a moment.", correlationId) with { RetryAfterSeconds = 10 };
            case SqlAnalysisOutcome.Refused:
                var issue = analysis.Issues.Count > 0 ? analysis.Issues[0] : new SqlIssueInfo("not_select", "Only a single SELECT query can run here.", null);
                var code = issue.Reason == "syntax" ? "SQL_SYNTAX" : "QUERY_NOT_ALLOWED";
                return new WorksheetQueryResult(422, Envelope(code, issue.Message, correlationId, issue.Reason, issue.Position), code);
        }

        var quota = await store.ReserveQueryAsync(owner, session.WorkerId, queryId, now, limits, cancellationToken).ConfigureAwait(false);
        if (!quota.IsAllowed)
        {
            return Error(quota.Status, quota.Code!, quota.Message!, correlationId) with { RetryAfterSeconds = quota.RetryAfterSeconds };
        }

        var uncount = true;
        try
        {
            var (outcome, reply) = await broker.QueryAsync(session, queryId, sql, limits, correlationId, cancellationToken).ConfigureAwait(false);
            switch (outcome)
            {
                case BrokerOutcome.Answered when reply?.Rows is { } rows:
                    uncount = false;
                    return new WorksheetQueryResult(200, ResultJson(queryId, rows, reply.ElapsedMs), "ok", ElapsedMs: reply.ElapsedMs, Rows: rows.Rows.Count, Truncated: rows.Truncated);
                case BrokerOutcome.Answered when reply?.Error is { } error:
                    // Refusals of the worker's own budgets never ran: they don't count (FR-030, FR-031).
                    uncount = error.Code is "WORKSHEET_CAPACITY" or "WORKSHEET_BUSY" or "WORKSHEET_SESSION_ENDED";
                    if (error.Code == "WORKSHEET_SESSION_ENDED")
                    {
                        await EndSessionAsync(session, ApiEndReason.Lost, correlationId, cancellationToken).ConfigureAwait(false);
                    }

                    return Failure(error, correlationId) with { ElapsedMs = reply.ElapsedMs };
                case BrokerOutcome.Timeout:
                    uncount = false;
                    return Error(504, "QUERY_TIMEOUT", "The query took longer than its time limit.", correlationId);
                case BrokerOutcome.Gone:
                    await EndSessionAsync(session, ApiEndReason.Lost, correlationId, cancellationToken).ConfigureAwait(false);
                    return Error(410, "WORKSHEET_SESSION_ENDED", EndedMessage, correlationId);
                default:
                    return Error(503, "SANDBOX_UNAVAILABLE", "The sandbox can't be reached right now. Try again in a moment.", correlationId) with { RetryAfterSeconds = 10 };
            }
        }
        finally
        {
            await store.ReleaseQueryAsync(owner, session.WorkerId, queryId, uncount, CancellationToken.None).ConfigureAwait(false);
        }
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

    private async Task EndSessionAsync(WorksheetSession session, ApiEndReason reason, string correlationId, CancellationToken cancellationToken)
    {
        if (session.EndedAt is not null)
        {
            return;
        }

        var ended = session.End(reason, clock.GetUtcNow());
        await store.SaveAsync(ended, cancellationToken).ConfigureAwait(false);
        await store.ReleaseSessionAsync(session.Owner, session.Id, cancellationToken).ConfigureAwait(false);
        if (reason != ApiEndReason.Lost)
        {
            await broker.EndWorksheetAsync(ended, ended.EndReason ?? reason, correlationId, cancellationToken).ConfigureAwait(false);
        }
    }

    /// <summary>The status of each worker error code (FR-024, FR-030, FR-031).</summary>
    public static int StatusFor(string code) => code switch
    {
        "QUERY_TIMEOUT" => 504,
        "QUERY_RESOURCE_LIMIT" => 422,
        "QUERY_CANCELLED" => 409,
        "WORKSHEET_SESSION_ENDED" => 410,
        "WORKSHEET_BUSY" => 429,
        "WORKSHEET_CAPACITY" => 503,
        _ => 400,
    };

    private static WorksheetQueryResult Failure(WorksheetErrorReply error, string correlationId)
    {
        var code = StatusFor(error.Code) == 400 ? "QUERY_ERROR" : error.Code;
        var status = StatusFor(code);
        // The second scan: the worker's sanitiser ran first (FR-024).
        var message = StoredTextScan.Redact(error.Message);
        return new WorksheetQueryResult(status, Envelope(code, message, correlationId, null, error.Position), code)
        {
            RetryAfterSeconds = status is 429 or 503 ? WorksheetQuotaDecision.BusyRetrySeconds : null,
        };
    }

    /// <summary>The contract's WorksheetResult object (sandbox.v1.yaml).</summary>
    public static string ResultJson(Guid queryId, WorksheetRowsReply rows, int elapsedMs)
    {
        ArgumentNullException.ThrowIfNull(rows);
        return new JsonObject
        {
            ["queryId"] = queryId.ToString(),
            ["columns"] = new JsonArray([.. rows.Columns.Select(c => (JsonNode)new JsonObject { ["name"] = c.Name, ["type"] = c.Type })]),
            ["rows"] = new JsonArray([.. rows.Rows.Select(r => (JsonNode)new JsonArray([.. r.Select(v => v is null ? null : (JsonNode)JsonValue.Create(v))]))]),
            ["rowCount"] = rows.Rows.Count,
            ["truncated"] = rows.Truncated,
            ["elapsedMs"] = Math.Max(0, elapsedMs),
        }.ToJsonString(Json);
    }

    private static readonly System.Text.Json.JsonSerializerOptions Json = new() { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    private static string Envelope(string code, string message, string correlationId, string? reason, WorksheetPositionInfo? position)
    {
        var body = new JsonObject { ["code"] = code, ["message"] = message, ["correlationId"] = correlationId };
        if (reason is not null)
        {
            body["reason"] = reason;
        }

        if (position is not null)
        {
            body["position"] = new JsonObject { ["offset"] = position.Offset, ["line"] = position.Line, ["column"] = position.Column };
        }

        return body.ToJsonString();
    }

    private static WorksheetQueryResult Error(int status, string code, string message, string correlationId) =>
        new(status, Envelope(code, message, correlationId, null, null), code);

    private static WorksheetStartResult Refused(WorksheetRefusal refusal) => new(null, refusal);
}
