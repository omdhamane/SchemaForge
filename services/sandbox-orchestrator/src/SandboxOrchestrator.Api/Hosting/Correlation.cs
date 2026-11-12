using System.Diagnostics;
using System.Text.RegularExpressions;

namespace SandboxOrchestrator.Api.Hosting;

/// <summary>
/// Correlation IDs and the request log line (Constitution VII.2). Same rule as the gateway, the
/// engine and Caddy: keep a well-formed <c>X-Request-ID</c> (1–64 of [A-Za-z0-9._-]), otherwise
/// generate one; echo it and log it as <c>correlationId</c>. One log line per request, without the
/// query string.
/// </summary>
public sealed partial class CorrelationMiddleware(RequestDelegate next, ILogger<CorrelationMiddleware> logger)
{
    public const string HeaderName = "X-Request-ID";

    [GeneratedRegex("^[A-Za-z0-9._-]{1,64}$")]
    private static partial Regex Valid();

    public static string CorrelationIdFrom(string? header) =>
        header is not null && Valid().IsMatch(header) ? header : Guid.NewGuid().ToString();

    public async Task InvokeAsync(HttpContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        var header = context.Request.Headers[HeaderName];
        var correlationId = CorrelationIdFrom(header.Count == 1 ? header[0] : null);
        context.TraceIdentifier = correlationId;
        context.Response.OnStarting(() =>
        {
            context.Response.Headers[HeaderName] = correlationId;
            return Task.CompletedTask;
        });
        Activity.Current?.SetTag("schemaforge.correlation_id", correlationId);

        using var scope = logger.BeginScope(new Dictionary<string, object?> { ["correlationId"] = correlationId });
        var started = Stopwatch.GetTimestamp();
        try
        {
            await next(context).ConfigureAwait(false);
        }
        finally
        {
            var durationMs = Math.Round(Stopwatch.GetElapsedTime(started).TotalMilliseconds, 1);
            var path = context.Request.Path.Value ?? "/";
            var caller = context.Items[ServiceCredential.CallerKey] as string ?? "-";
            LogRequest(logger, context.Request.Method, path, context.Response.StatusCode, durationMs, caller);
        }
    }

    // The message stays the fixed word "request" (as in the gateway and engine logs); the values
    // are separate JSON fields, so they are deliberately not in the message template.
#pragma warning disable SYSLIB1015
    [LoggerMessage(Level = LogLevel.Information, Message = "request")]
    private static partial void LogRequest(ILogger logger, string method, string path, int status, double durationMs, string caller);
#pragma warning restore SYSLIB1015
}
