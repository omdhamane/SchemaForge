using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using SandboxOrchestrator.Api.Hosting;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.Domain;

namespace SandboxOrchestrator.Api.Endpoints;

/// <summary>
/// The sandbox API (packages/contracts/openapi/sandbox.v1.yaml; contracts/api.md). The owner is
/// always the verified token's subject; a request never carries SQL, a document or a script: the
/// body is <c>{ "revision": n | null }</c> and nothing else (FR-001, SC-005).
/// </summary>
public static class SandboxRunEndpoints
{
    private const string Runs = "/api/v1/projects/{projectId}/sandbox-runs";

    public static void Map(IEndpointRouteBuilder endpoints)
    {
        ArgumentNullException.ThrowIfNull(endpoints);
        endpoints.MapPost(Runs, RequestAsync);
        endpoints.MapGet(Runs, ListAsync);
        endpoints.MapGet(Runs + "/{runId}", GetAsync);
        endpoints.MapGet(Runs + "/{runId}/script", ScriptAsync);
        endpoints.MapPost(Runs + "/{runId}/cancel", CancelAsync);
        endpoints.MapDelete("/api/v1/projects/{projectId}/sandbox", ForgetAsync);
    }

    /// <summary>
    /// Feature 015: called by the gateway before a project is deleted permanently. Ends the
    /// caller's API and worksheet sessions of the project and deletes (or cancels) the caller's runs of it. Owner
    /// only by construction: only the token subject's sessions and runs are touched. 204 always,
    /// also for an unknown project, so nothing is revealed.
    /// </summary>
    private static async Task<IResult> ForgetAsync(HttpContext context, string projectId, SandboxRuns runs, ApiSessions sessions, WorksheetSessions worksheets, CancellationToken cancellationToken)
    {
        if (Guid.TryParse(projectId, out var project))
        {
            var owner = UserAuthenticationMiddleware.Owner(context);
            await sessions.EndForProjectAsync(owner, project, context.TraceIdentifier, cancellationToken).ConfigureAwait(false);
            await worksheets.EndForProjectAsync(owner, project, context.TraceIdentifier, cancellationToken).ConfigureAwait(false);
            await runs.ForgetProjectAsync(owner, project, cancellationToken).ConfigureAwait(false);
        }

        return Results.NoContent();
    }

    private static async Task<IResult> RequestAsync(HttpContext context, string projectId, SandboxRuns runs, CancellationToken cancellationToken)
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
            return NotFound(context, "PROJECT_NOT_FOUND", projectId, "-");
        }

        var owner = UserAuthenticationMiddleware.Owner(context);
        var result = await runs.RequestAsync(owner, UserAuthenticationMiddleware.AccessToken(context), project, body.Revision, context.TraceIdentifier, cancellationToken).ConfigureAwait(false);
        if (result.Accepted is { } accepted)
        {
            context.Response.Headers.Location = $"/api/v1/projects/{project}/sandbox-runs/{accepted.Run.Id}";
            return Json(context, StatusCodes.Status202Accepted, RunJson(accepted));
        }

        return result.Refusal switch
        {
            RequestRefusal.ProjectNotFound => NotFound(context, "PROJECT_NOT_FOUND", projectId, "-"),
            RequestRefusal.RevisionNotFound => ErrorEnvelope.Result(context, StatusCodes.Status404NotFound, "REVISION_NOT_FOUND"),
            RequestRefusal.ProjectArchived => ErrorEnvelope.Result(context, StatusCodes.Status409Conflict, "PROJECT_ARCHIVED"),
            RequestRefusal.ModelInvalid => ModelInvalid(context, result.IssuesJson ?? "[]"),
            RequestRefusal.Quota when result.Quota is { } quota => Limited(context, quota.Status, quota.Code!, quota.RetryAfterSeconds, quota.Message),
            RequestRefusal.Busy => Limited(context, StatusCodes.Status503ServiceUnavailable, "SANDBOX_BUSY", QuotaDecision.BusyRetrySeconds),
            RequestRefusal.Internal => ErrorEnvelope.Result(context, StatusCodes.Status500InternalServerError, "INTERNAL_ERROR"),
            _ => Limited(context, StatusCodes.Status503ServiceUnavailable, "SANDBOX_UNAVAILABLE", 10),
        };
    }

    private static async Task<IResult> ListAsync(HttpContext context, string projectId, SandboxRuns runs, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(projectId, out var project))
        {
            return NotFound(context, "PROJECT_NOT_FOUND", projectId, "-");
        }

        var owner = UserAuthenticationMiddleware.Owner(context);
        var list = await runs.ListAsync(owner, UserAuthenticationMiddleware.AccessToken(context), project, context.TraceIdentifier, cancellationToken).ConfigureAwait(false);
        if (list.Runs is not { } found)
        {
            return list.Refusal == RequestRefusal.ProjectNotFound
                ? NotFound(context, "PROJECT_NOT_FOUND", projectId, "-")
                : Limited(context, StatusCodes.Status503ServiceUnavailable, "SANDBOX_UNAVAILABLE", 10);
        }

        var array = new JsonArray([.. found.Select(run => (JsonNode)RunJson(run))]);
        return Json(context, StatusCodes.Status200OK, new JsonObject { ["runs"] = array });
    }

    private static async Task<IResult> GetAsync(HttpContext context, string projectId, string runId, SandboxRuns runs, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(projectId, out var project) || !Guid.TryParse(runId, out var run))
        {
            return NotFound(context, "RUN_NOT_FOUND", projectId, runId);
        }

        var read = await runs.GetAsync(UserAuthenticationMiddleware.Owner(context), project, run, cancellationToken).ConfigureAwait(false);
        if (read.Outcome != ReadOutcome.Found)
        {
            return read.Outcome == ReadOutcome.Expired
                ? ErrorEnvelope.Result(context, StatusCodes.Status410Gone, "RUN_EXPIRED")
                : NotFound(context, "RUN_NOT_FOUND", projectId, runId);
        }

        var stored = read.Run!;
        var etag = ETag(stored);
        context.Response.Headers.ETag = etag;
        if (context.Request.Headers.IfNoneMatch.Any(value => string.Equals(value, etag, StringComparison.Ordinal)))
        {
            return Results.StatusCode(StatusCodes.Status304NotModified);
        }

        var json = RunJson(stored);
        json["log"] = read.LogJson is null ? new JsonArray() : JsonNode.Parse(read.LogJson);
        json["result"] = read.ResultJson is null ? null : JsonNode.Parse(read.ResultJson);
        return Json(context, StatusCodes.Status200OK, json);
    }

    private static async Task<IResult> CancelAsync(HttpContext context, string projectId, string runId, SandboxRuns runs, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(projectId, out var project) || !Guid.TryParse(runId, out var run))
        {
            return NotFound(context, "RUN_NOT_FOUND", projectId, runId);
        }

        var result = await runs.CancelAsync(UserAuthenticationMiddleware.Owner(context), project, run, cancellationToken).ConfigureAwait(false);
        return result.Outcome switch
        {
            ReadOutcome.Found when result.Unavailable => Limited(context, StatusCodes.Status503ServiceUnavailable, "SANDBOX_UNAVAILABLE", 10),
            ReadOutcome.Found => Json(context, StatusCodes.Status200OK, RunJson(result.Run!)),
            ReadOutcome.Expired => ErrorEnvelope.Result(context, StatusCodes.Status410Gone, "RUN_EXPIRED"),
            _ => NotFound(context, "RUN_NOT_FOUND", projectId, runId),
        };
    }

    private static async Task<IResult> ScriptAsync(HttpContext context, string projectId, string runId, SandboxRuns runs, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(projectId, out var project) || !Guid.TryParse(runId, out var run))
        {
            return NotFound(context, "RUN_NOT_FOUND", projectId, runId);
        }

        var (outcome, script) = await runs.GetScriptAsync(UserAuthenticationMiddleware.Owner(context), project, run, cancellationToken).ConfigureAwait(false);
        return outcome switch
        {
            ReadOutcome.Found => Results.Text(script!, "text/plain; charset=utf-8"),
            ReadOutcome.Expired => ErrorEnvelope.Result(context, StatusCodes.Status410Gone, "RUN_EXPIRED"),
            _ => NotFound(context, "RUN_NOT_FOUND", projectId, runId),
        };
    }

    /// <summary>The same answer for unknown, malformed and another user's IDs (FR-002); refusals are logged.</summary>
    private static IResult NotFound(HttpContext context, string code, string projectId, string runId)
    {
        var logger = context.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("SandboxOrchestrator.Security");
        SecurityLog.SandboxAccessRefused(logger, UserAuthenticationMiddleware.Owner(context).Value, Clip(projectId), Clip(runId));
        return ErrorEnvelope.Result(context, StatusCodes.Status404NotFound, code);
    }

    private static string Clip(string value) => value.Length <= 64 ? value : value[..64];

    private static IResult ModelInvalid(HttpContext context, string issuesJson)
    {
        var body = new JsonObject
        {
            ["code"] = "MODEL_INVALID",
            ["message"] = ErrorEnvelope.MessageFor("MODEL_INVALID"),
            ["correlationId"] = context.TraceIdentifier,
            ["issues"] = JsonNode.Parse(issuesJson),
        };
        return Json(context, StatusCodes.Status422UnprocessableEntity, body);
    }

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

    /// <summary>Changes with the status, the times and the queue position, so polling sees each of them.</summary>
    private static string ETag(StoredRun stored) =>
        $"\"{RunStatuses.Name(stored.Run.Status)}-{stored.Run.StartedAt?.ToUnixTimeMilliseconds() ?? 0}-{stored.Run.FinishedAt?.ToUnixTimeMilliseconds() ?? 0}-{stored.QueuePosition ?? 0}\"";

    /// <summary>The contract's Run object (sandbox.v1.yaml), field by field.</summary>
    public static JsonObject RunJson(StoredRun stored)
    {
        ArgumentNullException.ThrowIfNull(stored);
        var run = stored.Run;
        return new JsonObject
        {
            ["id"] = run.Id.ToString(),
            ["projectId"] = run.ProjectId.ToString(),
            ["revision"] = run.Revision,
            ["status"] = RunStatuses.Name(run.Status),
            ["failureCode"] = run.FailureCode is { } code ? FailureCodes.Name(code) : null,
            ["limitReached"] = run.LimitReached,
            ["queuePosition"] = stored.QueuePosition,
            ["scriptSha256"] = run.ScriptSha256,
            ["scriptBytes"] = run.ScriptBytes,
            ["queuedAt"] = Time(run.QueuedAt),
            ["startedAt"] = run.StartedAt is { } started ? Time(started) : null,
            ["finishedAt"] = run.FinishedAt is { } finished ? Time(finished) : null,
            ["expiresAt"] = Time(run.ExpiresAt),
            ["warnings"] = JsonNode.Parse(stored.WarningsJson),
        };
    }

    private static string Time(DateTimeOffset value) => value.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);
}

/// <summary>
/// The run request body, read strictly (FR-001, SC-005): a JSON object with at most the property
/// <c>revision</c>, null or an integer ≥ 1. Any other property, a duplicate key, another type or
/// malformed JSON is refused before anything else happens.
/// </summary>
public sealed record RunRequestBody(bool Valid, int? Revision, string? Path)
{
    public static async Task<RunRequestBody> ReadAsync(HttpRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        using var buffer = new MemoryStream();
        await request.Body.CopyToAsync(buffer, cancellationToken).ConfigureAwait(false);
        return Parse(buffer.ToArray());
    }

    public static RunRequestBody Parse(ReadOnlySpan<byte> json)
    {
        var reader = new Utf8JsonReader(json, new JsonReaderOptions { CommentHandling = JsonCommentHandling.Disallow, MaxDepth = 4 });
        try
        {
            if (!reader.Read() || reader.TokenType != JsonTokenType.StartObject)
            {
                return Invalid("/");
            }

            int? revision = null;
            var seen = false;
            while (reader.Read() && reader.TokenType != JsonTokenType.EndObject)
            {
                var name = reader.GetString();
                if (name != "revision" || seen)
                {
                    return Invalid("/" + name);
                }

                seen = true;
                reader.Read();
                if (reader.TokenType == JsonTokenType.Null)
                {
                    revision = null;
                }
                else if (reader.TokenType == JsonTokenType.Number && reader.TryGetInt32(out var number) && number >= 1)
                {
                    revision = number;
                }
                else
                {
                    return Invalid("/revision");
                }
            }

            return reader.Read() ? Invalid("/") : new RunRequestBody(true, revision, null);
        }
        catch (JsonException)
        {
            return Invalid("/");
        }
    }

    private static RunRequestBody Invalid(string path) => new(false, null, path);
}
