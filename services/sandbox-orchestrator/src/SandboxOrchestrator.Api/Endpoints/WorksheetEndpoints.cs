using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using SandboxOrchestrator.Api.Hosting;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.Domain;

namespace SandboxOrchestrator.Api.Endpoints;

/// <summary>
/// SQL Worksheet sessions (feature 018; packages/contracts/openapi/sandbox.v1.yaml; ADR-0018).
/// The owner is always the verified token's subject. Starting takes only
/// <c>{ "revision": n | null }</c>; a query is <c>{ queryId, sql }</c>. The SQL text is never
/// logged: only its length and SHA-256, the outcome, rows, truncation and time (FR-033).
/// </summary>
public static class WorksheetEndpoints
{
    private const string Sessions = "/api/v1/projects/{projectId}/worksheet-sessions";
    private const string Session = Sessions + "/{sessionId}";
    private const string LogCategory = "SandboxOrchestrator.Worksheet";

    public static void Map(IEndpointRouteBuilder endpoints)
    {
        ArgumentNullException.ThrowIfNull(endpoints);
        endpoints.MapPost(Sessions, StartAsync);
        endpoints.MapGet(Session, GetAsync);
        endpoints.MapDelete(Session, EndAsync);
        endpoints.MapPost(Session + "/queries", QueryAsync);
        endpoints.MapDelete(Session + "/queries/{queryId}", CancelAsync);
    }

    /// <summary>True for the query path, whose body may be up to <see cref="WorksheetLimits.MaxQueryRequestBytes"/>.</summary>
    public static bool IsQueryPath(string path) =>
        path.Contains("/worksheet-sessions/", StringComparison.Ordinal) && path.EndsWith("/queries", StringComparison.Ordinal);

    private static async Task<IResult> StartAsync(HttpContext context, string projectId, WorksheetSessions sessions, ILoggerFactory loggers, CancellationToken cancellationToken)
    {
        if (!context.Request.HasJsonContentType())
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status415UnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE");
        }

        var body = await RunRequestBody.ReadAsync(context.Request, cancellationToken).ConfigureAwait(false);
        if (!body.Valid)
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status422UnprocessableEntity, "VALIDATION_FAILED", body.Path);
        }

        if (!Guid.TryParse(projectId, out var project))
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status404NotFound, "PROJECT_NOT_FOUND");
        }

        var owner = UserAuthenticationMiddleware.Owner(context);
        var result = await sessions.StartAsync(owner, UserAuthenticationMiddleware.AccessToken(context), project, body.Revision, context.TraceIdentifier, cancellationToken).ConfigureAwait(false);
        if (result.Session is { } started)
        {
            var startLog = loggers.CreateLogger(LogCategory);
            var tables = started.Tables.Count;
            WorksheetLog.SessionStarted(startLog, started.Id, tables);
            context.Response.Headers.Location = $"/api/v1/projects/{project}/worksheet-sessions/{started.Id}";
            return Json(context, StatusCodes.Status201Created, SessionJson(started, sessions.Limits, DateTimeOffset.UtcNow));
        }

        return result.Refusal switch
        {
            WorksheetRefusal.ProjectNotFound => ErrorEnvelope.Result(context, StatusCodes.Status404NotFound, "PROJECT_NOT_FOUND"),
            WorksheetRefusal.RevisionNotFound => ErrorEnvelope.Result(context, StatusCodes.Status404NotFound, "REVISION_NOT_FOUND"),
            WorksheetRefusal.ProjectArchived => ErrorEnvelope.Result(context, StatusCodes.Status409Conflict, "PROJECT_ARCHIVED"),
            WorksheetRefusal.ModelInvalid => Json(context, StatusCodes.Status422UnprocessableEntity, new JsonObject
            {
                ["code"] = "MODEL_INVALID",
                ["message"] = ErrorEnvelope.MessageFor("MODEL_INVALID"),
                ["correlationId"] = context.TraceIdentifier,
                ["issues"] = JsonNode.Parse(result.IssuesJson ?? "[]"),
            }),
            WorksheetRefusal.Failed => ErrorEnvelope.Result(context, StatusCodes.Status422UnprocessableEntity, "WORKSHEET_SESSION_FAILED", message: result.FailureMessage),
            WorksheetRefusal.Quota when result.Quota is { } quota => Limited(context, quota.Status, quota.Code!, quota.RetryAfterSeconds, quota.Message),
            WorksheetRefusal.Busy => Limited(context, StatusCodes.Status503ServiceUnavailable, "SANDBOX_BUSY", QuotaDecision.BusyRetrySeconds),
            WorksheetRefusal.Internal => ErrorEnvelope.Result(context, StatusCodes.Status500InternalServerError, "INTERNAL_ERROR"),
            _ => Limited(context, StatusCodes.Status503ServiceUnavailable, "SANDBOX_UNAVAILABLE", 10),
        };
    }

    private static async Task<IResult> GetAsync(HttpContext context, string projectId, string sessionId, WorksheetSessions sessions, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(projectId, out var project) || !Guid.TryParse(sessionId, out var id))
        {
            return NotFound(context);
        }

        var session = await sessions.GetAsync(UserAuthenticationMiddleware.Owner(context), project, id, cancellationToken).ConfigureAwait(false);
        return session is null
            ? NotFound(context)
            : Json(context, StatusCodes.Status200OK, SessionJson(session, sessions.Limits, DateTimeOffset.UtcNow));
    }

    private static async Task<IResult> EndAsync(HttpContext context, string projectId, string sessionId, WorksheetSessions sessions, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(projectId, out var project) || !Guid.TryParse(sessionId, out var id))
        {
            return NotFound(context);
        }

        var ended = await sessions.EndAsync(UserAuthenticationMiddleware.Owner(context), project, id, context.TraceIdentifier, cancellationToken).ConfigureAwait(false);
        return ended ? Results.StatusCode(StatusCodes.Status204NoContent) : NotFound(context);
    }

    private static async Task<IResult> CancelAsync(HttpContext context, string projectId, string sessionId, string queryId, WorksheetSessions sessions, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(projectId, out var project) || !Guid.TryParse(sessionId, out var id) || !Guid.TryParse(queryId, out var query))
        {
            return NotFound(context);
        }

        var known = await sessions.CancelAsync(UserAuthenticationMiddleware.Owner(context), project, id, query, context.TraceIdentifier, cancellationToken).ConfigureAwait(false);
        return known ? Results.StatusCode(StatusCodes.Status202Accepted) : NotFound(context);
    }

    private static async Task<IResult> QueryAsync(HttpContext context, string projectId, string sessionId, WorksheetSessions sessions, ILoggerFactory loggers, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(projectId, out var project) || !Guid.TryParse(sessionId, out var id))
        {
            return NotFound(context);
        }

        if (!context.Request.HasJsonContentType())
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status415UnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE");
        }

        using var buffer = new MemoryStream();
        await context.Request.Body.CopyToAsync(buffer, cancellationToken).ConfigureAwait(false);
        if (buffer.Length > WorksheetLimits.MaxQueryRequestBytes)
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status413PayloadTooLarge, "REQUEST_TOO_LARGE");
        }

        var (request, path) = ReadQuery(buffer.ToArray());
        if (request is null)
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status422UnprocessableEntity, "VALIDATION_FAILED", path);
        }

        var result = await sessions.QueryAsync(UserAuthenticationMiddleware.Owner(context), project, id, request.Value.QueryId, request.Value.Sql, context.TraceIdentifier, cancellationToken).ConfigureAwait(false);
        if (result is null)
        {
            return NotFound(context);
        }

        var log = loggers.CreateLogger(LogCategory);
        var length = Encoding.UTF8.GetByteCount(request.Value.Sql);
        var sha256 = Fingerprint(request.Value.Sql);
        var truncated = result.Truncated ?? "-";
        WorksheetLog.Query(
            log,
            id,
            length,
            sha256,
            result.Outcome,
            result.Status,
            result.Rows,
            truncated,
            result.ElapsedMs);
        context.Response.Headers.CacheControl = "no-store";
        if (result.RetryAfterSeconds is { } retry)
        {
            context.Response.Headers.RetryAfter = retry.ToString(CultureInfo.InvariantCulture);
        }

        return Results.Text(result.Body, "application/json", Encoding.UTF8, result.Status);
    }

    /// <summary>Reads <c>{ queryId, sql }</c> with no other members; public for tests.</summary>
    public static ((Guid QueryId, string Sql)? Request, string Path) ReadQuery(byte[] body)
    {
        ArgumentNullException.ThrowIfNull(body);
        try
        {
            using var document = JsonDocument.Parse(body);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                return (null, "/");
            }

            Guid? queryId = null;
            string? sql = null;
            foreach (var member in root.EnumerateObject())
            {
                switch (member.Name)
                {
                    case "queryId" when member.Value.ValueKind == JsonValueKind.String && Guid.TryParse(member.Value.GetString(), out var parsed):
                        queryId = parsed;
                        break;
                    case "sql" when member.Value.ValueKind == JsonValueKind.String:
                        sql = member.Value.GetString();
                        break;
                    default:
                        return (null, "/" + member.Name);
                }
            }

            if (queryId is null)
            {
                return (null, "/queryId");
            }

            return string.IsNullOrEmpty(sql) ? (null, "/sql") : ((queryId.Value, sql), string.Empty);
        }
        catch (JsonException)
        {
            return (null, "/");
        }
    }

    /// <summary>The SQL's SHA-256, the only trace of its text in logs (FR-033).</summary>
    public static string Fingerprint(string sql) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(sql)));

    /// <summary>The same answer for unknown, malformed and another user's IDs (spec FR-005).</summary>
    private static IResult NotFound(HttpContext context) => ErrorEnvelope.Result(context, StatusCodes.Status404NotFound, "WORKSHEET_SESSION_NOT_FOUND");

    private static IResult Limited(HttpContext context, int status, string code, int retryAfterSeconds, string? message = null)
    {
        context.Response.Headers.RetryAfter = retryAfterSeconds.ToString(CultureInfo.InvariantCulture);
        return ErrorEnvelope.Result(context, status, code, message: message);
    }

    private static IResult Json(HttpContext context, int status, JsonNode body)
    {
        context.Response.Headers.CacheControl = "no-store";
        return Results.Text(body.ToJsonString(), "application/json", statusCode: status);
    }

    /// <summary>The contract's WorksheetSession object (sandbox.v1.yaml), field by field.</summary>
    public static JsonObject SessionJson(WorksheetSession session, WorksheetLimits limits, DateTimeOffset now)
    {
        ArgumentNullException.ThrowIfNull(session);
        ArgumentNullException.ThrowIfNull(limits);
        var ended = session.IsEnded(now);
        var endedAt = session.EndedAt ?? (ended ? session.ExpiresAt : (DateTimeOffset?)null);
        var reason = session.EndReason ?? (ended ? ApiEndReason.Expired : (ApiEndReason?)null);
        return new JsonObject
        {
            ["id"] = session.Id.ToString(),
            ["projectId"] = session.ProjectId.ToString(),
            ["revision"] = session.Revision,
            ["status"] = ended ? "ended" : "ready",
            ["createdAt"] = Time(session.CreatedAt),
            ["expiresAt"] = Time(session.ExpiresAt),
            ["endedAt"] = endedAt is { } at ? Time(at) : null,
            ["endReason"] = reason is { } r ? ApiEndReasons.Name(r) : null,
            ["tables"] = new JsonArray([.. session.Tables.Select(table => (JsonNode)new JsonObject
            {
                ["name"] = table.Name,
                ["columns"] = new JsonArray([.. table.Columns.Select(c => (JsonNode)new JsonObject { ["name"] = c.Name, ["type"] = c.Type })]),
            })]),
            ["limits"] = new JsonObject
            {
                ["timeoutMs"] = limits.TimeoutMs,
                ["maxRows"] = limits.MaxRows,
                ["maxBytes"] = limits.MaxBytes,
                ["maxQueryBytes"] = limits.MaxQueryBytes,
                ["queriesPerHour"] = limits.QueriesPerHour,
                ["concurrentPerUser"] = limits.ConcurrentPerUser,
            },
        };
    }

    private static string Time(DateTimeOffset value) => value.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
}

/// <summary>Worksheet log lines (FR-033): IDs, sizes, fingerprints, outcomes and times, never SQL text or values.</summary>
internal static partial class WorksheetLog
{
    [LoggerMessage(EventId = 1801, EventName = "worksheet_session_started", Level = LogLevel.Information, Message = "Worksheet session {SessionId} started with {Tables} tables")]
    public static partial void SessionStarted(ILogger logger, Guid sessionId, int tables);

    [LoggerMessage(EventId = 1802, EventName = "worksheet_query", Level = LogLevel.Information, Message = "Worksheet query in {SessionId}: {Length} bytes, sha256 {Sha256}, {Outcome} ({Status}), {Rows} rows, truncated {Truncated}, {ElapsedMs} ms")]
    public static partial void Query(ILogger logger, Guid sessionId, int length, string sha256, string outcome, int status, int rows, string truncated, int elapsedMs);
}
