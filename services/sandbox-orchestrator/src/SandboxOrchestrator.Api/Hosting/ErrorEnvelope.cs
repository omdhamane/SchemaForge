namespace SandboxOrchestrator.Api.Hosting;

/// <summary>
/// The error envelope <c>{ code, message, path?, correlationId }</c> (Constitution III.6;
/// packages/contracts/openapi/sandbox.v1.yaml).
/// </summary>
public static class ErrorEnvelope
{
    private static readonly Dictionary<string, string> Messages = new(StringComparer.Ordinal)
    {
        ["PROJECT_NOT_FOUND"] = "Project not found.",
        ["REVISION_NOT_FOUND"] = "Revision not found.",
        ["RUN_NOT_FOUND"] = "Run not found.",
        ["RUN_EXPIRED"] = "This run has expired.",
        ["PROJECT_ARCHIVED"] = "This project is archived and read-only.",
        ["MODEL_INVALID"] = "This revision has errors. Fix them before running it.",
        ["VALIDATION_FAILED"] = "The request is not valid.",
        ["RUN_QUOTA"] = "You already have a run in progress.",
        ["SANDBOX_BUSY"] = "The sandbox is busy. Try again in a few minutes.",
        ["SANDBOX_UNAVAILABLE"] = "The sandbox can't prepare this run right now. Try again later.",
        ["NOT_SIGNED_IN"] = "Sign in to continue.",
        ["TOKEN_EXPIRED"] = "Your sign-in has expired.",
        ["UNSUPPORTED_MEDIA_TYPE"] = "Send the request as application/json.",
        ["REQUEST_TOO_LARGE"] = "The request is too large.",
        ["SERVICE_UNAUTHORIZED"] = "Unauthorized.",
        ["CALLER_NOT_ALLOWED"] = "This service may not use this operation.",
        ["NOT_FOUND"] = "Not found.",
        ["INTERNAL_ERROR"] = "Something went wrong. Try again later.",
        ["API_SESSION_NOT_FOUND"] = "API session not found.",
        ["API_SESSION_ENDED"] = "This API session has ended. Start a new one.",
        ["API_SESSION_FAILED"] = "The schema couldn't be created in the sandbox.",
        ["API_SESSION_QUOTA"] = "You already have an API session.",
        ["WORKSHEET_SESSION_NOT_FOUND"] = "Worksheet session not found.",
        ["WORKSHEET_SESSION_ENDED"] = "This worksheet session has ended. Start a new one.",
        ["WORKSHEET_SESSION_FAILED"] = "The schema couldn't be created in the sandbox.",
        ["WORKSHEET_SESSION_QUOTA"] = "You already have a worksheet session.",
    };

    public static string MessageFor(string code) => Messages.TryGetValue(code, out var message) ? message : "Error.";

    /// <summary>An <see cref="IResult"/> with the envelope and status.</summary>
    public static IResult Result(HttpContext context, int status, string code, string? path = null, string? message = null)
    {
        ArgumentNullException.ThrowIfNull(context);
        return Results.Json(Body(context, code, path, message), statusCode: status);
    }

    public static Dictionary<string, object> Body(HttpContext context, string code, string? path = null, string? message = null)
    {
        ArgumentNullException.ThrowIfNull(context);
        var body = new Dictionary<string, object>(StringComparer.Ordinal)
        {
            ["code"] = code,
            ["message"] = message ?? MessageFor(code),
        };
        if (path is not null)
        {
            body["path"] = path;
        }

        body["correlationId"] = context.TraceIdentifier;
        return body;
    }

    /// <summary>Writes the envelope directly (middleware that runs before endpoints).</summary>
    public static Task WriteAsync(HttpContext context, int status, string code)
    {
        ArgumentNullException.ThrowIfNull(context);
        context.Response.StatusCode = status;
        return context.Response.WriteAsJsonAsync(Body(context, code));
    }

    /// <summary>Envelope code for a framework-produced status without a body.</summary>
    public static string CodeForStatus(int status) => status switch
    {
        400 => "VALIDATION_FAILED",
        401 => "NOT_SIGNED_IN",
        404 or 405 => "NOT_FOUND",
        413 => "REQUEST_TOO_LARGE",
        415 => "UNSUPPORTED_MEDIA_TYPE",
        _ => "INTERNAL_ERROR",
    };
}
