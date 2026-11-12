namespace ProjectService.Api.Hosting;

/// <summary>
/// The error envelope <c>{ code, message, path?, correlationId }</c> (Constitution III.6;
/// packages/contracts/openapi/projects.v1.yaml).
/// </summary>
public static class ErrorEnvelope
{
    private static readonly Dictionary<string, string> Messages = new(StringComparer.Ordinal)
    {
        ["PROJECT_NOT_FOUND"] = "Project not found.",
        ["REVISION_NOT_FOUND"] = "Revision not found.",
        ["NAME_INVALID"] = "Use a name of 1 to 100 characters.",
        ["DOCUMENT_REFUSED"] = "This file is not a valid SchemaForge model.",
        ["REVISION_CONFLICT"] = "This project changed elsewhere.",
        ["PROJECT_ARCHIVED"] = "This project is archived and read-only.",
        ["NOT_SIGNED_IN"] = "Sign in to continue.",
        ["TOKEN_EXPIRED"] = "Your sign-in has expired.",
        ["UNSUPPORTED_MEDIA_TYPE"] = "Send the request as application/json.",
        ["VALIDATION_FAILED"] = "The request is not valid.",
        ["DOCUMENT_TOO_LARGE"] = "The file is larger than 10 MB.",
        ["SERVICE_UNAUTHORIZED"] = "Unauthorized.",
        ["CALLER_NOT_ALLOWED"] = "This service may not use this operation.",
        ["NOT_FOUND"] = "Not found.",
        ["INTERNAL_ERROR"] = "Something went wrong. Try again later.",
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
        413 => "DOCUMENT_TOO_LARGE",
        415 => "UNSUPPORTED_MEDIA_TYPE",
        _ => "INTERNAL_ERROR",
    };
}
