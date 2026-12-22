using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using SandboxOrchestrator.Api.Hosting;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.Domain;

namespace SandboxOrchestrator.Api.Endpoints;

/// <summary>
/// API sessions (feature 013; packages/contracts/openapi/sandbox.v1.yaml; ADR-0017). The owner is
/// always the verified token's subject. Starting takes only <c>{ "revision": n | null }</c>; calls
/// of the generated API are passed to the session's worker as structured requests (method, table,
/// key, query pairs, JSON body), never as SQL.
/// </summary>
public static class ApiSessionEndpoints
{
    private const string Sessions = "/api/v1/projects/{projectId}/api-sessions";
    private const string Session = Sessions + "/{sessionId}";
    private const string Rest = Session + "/rest/{table}";

    public static void Map(IEndpointRouteBuilder endpoints)
    {
        ArgumentNullException.ThrowIfNull(endpoints);
        endpoints.MapPost(Sessions, StartAsync);
        endpoints.MapGet(Session, GetAsync);
        endpoints.MapDelete(Session, EndAsync);
        endpoints.MapGet(Session + "/openapi.json", OpenApiAsync);
        endpoints.MapMethods(Rest, ["GET", "POST"], (HttpContext context, string projectId, string sessionId, string table, ApiSessions sessions, CancellationToken cancellationToken) =>
            CallAsync(context, projectId, sessionId, table, null, sessions, cancellationToken));
        endpoints.MapMethods(Rest + "/{key}", ["GET", "PATCH", "DELETE"], (HttpContext context, string projectId, string sessionId, string table, string key, ApiSessions sessions, CancellationToken cancellationToken) =>
            CallAsync(context, projectId, sessionId, table, key, sessions, cancellationToken));
    }

    private static async Task<IResult> StartAsync(HttpContext context, string projectId, ApiSessions sessions, CancellationToken cancellationToken)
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
            context.Response.Headers.Location = $"/api/v1/projects/{project}/api-sessions/{started.Id}";
            return Json(context, StatusCodes.Status201Created, SessionJson(started, sessions.Limits, DateTimeOffset.UtcNow));
        }

        return result.Refusal switch
        {
            ApiRefusal.ProjectNotFound => ErrorEnvelope.Result(context, StatusCodes.Status404NotFound, "PROJECT_NOT_FOUND"),
            ApiRefusal.RevisionNotFound => ErrorEnvelope.Result(context, StatusCodes.Status404NotFound, "REVISION_NOT_FOUND"),
            ApiRefusal.ProjectArchived => ErrorEnvelope.Result(context, StatusCodes.Status409Conflict, "PROJECT_ARCHIVED"),
            ApiRefusal.ModelInvalid => Json(context, StatusCodes.Status422UnprocessableEntity, new JsonObject
            {
                ["code"] = "MODEL_INVALID",
                ["message"] = ErrorEnvelope.MessageFor("MODEL_INVALID"),
                ["correlationId"] = context.TraceIdentifier,
                ["issues"] = JsonNode.Parse(result.IssuesJson ?? "[]"),
            }),
            ApiRefusal.Failed => ErrorEnvelope.Result(context, StatusCodes.Status422UnprocessableEntity, "API_SESSION_FAILED", message: result.FailureMessage),
            ApiRefusal.Quota when result.Quota is { } quota => Limited(context, StatusCodes.Status429TooManyRequests, quota.Code!, quota.RetryAfterSeconds, quota.Message),
            ApiRefusal.Busy => Limited(context, StatusCodes.Status503ServiceUnavailable, "SANDBOX_BUSY", QuotaDecision.BusyRetrySeconds),
            ApiRefusal.Internal => ErrorEnvelope.Result(context, StatusCodes.Status500InternalServerError, "INTERNAL_ERROR"),
            _ => Limited(context, StatusCodes.Status503ServiceUnavailable, "SANDBOX_UNAVAILABLE", 10),
        };
    }

    private static async Task<IResult> GetAsync(HttpContext context, string projectId, string sessionId, ApiSessions sessions, CancellationToken cancellationToken)
    {
        var session = await FindAsync(context, projectId, sessionId, sessions, cancellationToken).ConfigureAwait(false);
        return session is null
            ? NotFound(context)
            : Json(context, StatusCodes.Status200OK, SessionJson(session, sessions.Limits, DateTimeOffset.UtcNow));
    }

    private static async Task<IResult> EndAsync(HttpContext context, string projectId, string sessionId, ApiSessions sessions, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(projectId, out var project) || !Guid.TryParse(sessionId, out var session))
        {
            return NotFound(context);
        }

        var ended = await sessions.EndAsync(UserAuthenticationMiddleware.Owner(context), project, session, context.TraceIdentifier, cancellationToken).ConfigureAwait(false);
        return ended ? Results.StatusCode(StatusCodes.Status204NoContent) : NotFound(context);
    }

    private static async Task<IResult> OpenApiAsync(HttpContext context, string projectId, string sessionId, ApiSessions sessions, CancellationToken cancellationToken)
    {
        var session = await FindAsync(context, projectId, sessionId, sessions, cancellationToken).ConfigureAwait(false);
        if (session is null)
        {
            return NotFound(context);
        }

        if (session.IsEnded(DateTimeOffset.UtcNow))
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status410Gone, "API_SESSION_ENDED");
        }

        var document = OpenApiBuilder.Build(session, ApiSessions.BasePath(session), sessions.Limits);
        context.Response.Headers.ContentDisposition = "attachment; filename=\"openapi.json\"";
        return Json(context, StatusCodes.Status200OK, document);
    }

    private static async Task<IResult> CallAsync(HttpContext context, string projectId, string sessionId, string table, string? key, ApiSessions sessions, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(projectId, out var project) || !Guid.TryParse(sessionId, out var session))
        {
            return NotFound(context);
        }

        string? body = null;
        var method = context.Request.Method.ToUpperInvariant();
        if (method is "POST" or "PATCH")
        {
            if (!context.Request.HasJsonContentType())
            {
                return ErrorEnvelope.Result(context, StatusCodes.Status415UnsupportedMediaType, "UNSUPPORTED_MEDIA_TYPE");
            }

            using var buffer = new MemoryStream();
            await context.Request.Body.CopyToAsync(buffer, cancellationToken).ConfigureAwait(false);
            if (buffer.Length > sessions.Limits.MaxRequestBytes)
            {
                return ErrorEnvelope.Result(context, StatusCodes.Status413PayloadTooLarge, "REQUEST_TOO_LARGE");
            }

            try
            {
                body = new UTF8Encoding(false, true).GetString(buffer.ToArray());
            }
            catch (DecoderFallbackException)
            {
                return ErrorEnvelope.Result(context, StatusCodes.Status400BadRequest, "INVALID_BODY", message: "The body isn't UTF-8 text.");
            }
        }

        var query = new List<KeyValuePair<string, string>>();
        foreach (var (name, values) in context.Request.Query)
        {
            foreach (var value in values)
            {
                query.Add(new KeyValuePair<string, string>(name, value ?? string.Empty));
            }
        }

        if (query.Count > 64 || query.Any(p => p.Key.Length > 200 || p.Value.Length > 2000) || table.Length > 130 || (key?.Length ?? 0) > 1024)
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status400BadRequest, "INVALID_QUERY", message: "The request has too many or too long parameters.");
        }

        var call = new ApiCallRequest(method, table, key?.Split(','), query, body);
        var result = await sessions.CallAsync(UserAuthenticationMiddleware.Owner(context), project, session, call, context.TraceIdentifier, cancellationToken).ConfigureAwait(false);
        if (result is null)
        {
            return NotFound(context);
        }

        context.Response.Headers.CacheControl = "no-store";
        context.Response.Headers["Server-Timing"] = string.Create(CultureInfo.InvariantCulture, $"runner;dur={result.ElapsedMs}");
        if (result.RetryAfterSeconds is { } retry)
        {
            context.Response.Headers.RetryAfter = retry.ToString(CultureInfo.InvariantCulture);
        }

        return result.Body is null
            ? Results.StatusCode(result.Status)
            : Results.Text(result.Body, "application/json", statusCode: result.Status);
    }

    private static async Task<ApiSession?> FindAsync(HttpContext context, string projectId, string sessionId, ApiSessions sessions, CancellationToken cancellationToken) =>
        Guid.TryParse(projectId, out var project) && Guid.TryParse(sessionId, out var session)
            ? await sessions.GetAsync(UserAuthenticationMiddleware.Owner(context), project, session, cancellationToken).ConfigureAwait(false)
            : null;

    /// <summary>The same answer for unknown, malformed and another user's IDs (spec FR-005).</summary>
    private static IResult NotFound(HttpContext context) => ErrorEnvelope.Result(context, StatusCodes.Status404NotFound, "API_SESSION_NOT_FOUND");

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

    /// <summary>The contract's ApiSession object (sandbox.v1.yaml), field by field.</summary>
    public static JsonObject SessionJson(ApiSession session, ApiSessionLimits limits, DateTimeOffset now)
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
                ["path"] = table.Path,
                ["columns"] = new JsonArray([.. table.Columns.Select(c => (JsonNode)new JsonObject
                {
                    ["name"] = c.Name,
                    ["type"] = c.Type,
                    ["nullable"] = c.Nullable,
                    ["generated"] = c.Generated,
                })]),
                ["primaryKey"] = new JsonArray([.. table.PrimaryKey.Select(k => (JsonNode)JsonValue.Create(k))]),
            })]),
            ["limits"] = new JsonObject
            {
                ["requestTimeoutMs"] = limits.RequestTimeoutMs,
                ["maxRequestBytes"] = limits.MaxRequestBytes,
                ["maxResponseBytes"] = limits.MaxResponseBytes,
                ["maxRows"] = limits.MaxRows,
                ["requestsPerMinute"] = limits.RequestsPerMinute,
            },
        };
    }

    private static string Time(DateTimeOffset value) => value.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
}
