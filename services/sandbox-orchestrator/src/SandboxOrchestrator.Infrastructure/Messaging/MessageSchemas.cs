using System.Reflection;
using System.Text.Json;
using Json.Schema;

namespace SandboxOrchestrator.Infrastructure.Messaging;

/// <summary>
/// The message schemas of packages/contracts/asyncapi/schemas (Constitution III.2), embedded at
/// build time. Every received message is validated against its schema before it is used (T028);
/// a message that fails is dropped and logged, never applied.
/// </summary>
public static class MessageSchemas
{
    // Built once per process: JsonSchema.Net registers each schema's $id globally, and the $refs
    // between the files resolve through those registrations.
    private static readonly Lazy<IReadOnlyDictionary<string, JsonSchema>> Schemas = new(Load);

    /// <summary>True when <paramref name="message"/> is a valid <paramref name="eventType"/> message.</summary>
    public static bool IsValid(string eventType, JsonElement message)
    {
        var file = eventType switch
        {
            "RunRequested" => "run-requested.json",
            "RunStarted" => "run-started.json",
            "RunFinished" => "run-finished.json",
            "RunCancelRequested" => "run-cancel-requested.json",
            "ApiSessionStartRequested" => "api-session-start-requested.json",
            "ApiSessionStarted" => "api-session-started.json",
            "ApiCallRequested" => "api-call-requested.json",
            "ApiCallAnswered" => "api-call-answered.json",
            "ApiSessionEndRequested" => "api-session-end-requested.json",
            "WorksheetSessionStartRequested" => "worksheet-session-start-requested.json",
            "WorksheetSessionStarted" => "worksheet-session-started.json",
            "WorksheetQueryRequested" => "worksheet-query-requested.json",
            "WorksheetQueryAnswered" => "worksheet-query-answered.json",
            "WorksheetQueryCancelRequested" => "worksheet-query-cancel-requested.json",
            "WorksheetSessionEndRequested" => "worksheet-session-end-requested.json",
            _ => null,
        };
        return file is not null
            && Schemas.Value.TryGetValue(file, out var schema)
            && schema.Evaluate(message, new EvaluationOptions { OutputFormat = OutputFormat.Flag, RequireFormatValidation = true }).IsValid;
    }

    private static Dictionary<string, JsonSchema> Load()
    {
        var assembly = Assembly.GetExecutingAssembly();
        var schemas = new Dictionary<string, JsonSchema>(StringComparer.Ordinal);
        foreach (var name in assembly.GetManifestResourceNames().Where(n => n.StartsWith("SandboxSchemas.", StringComparison.Ordinal)).Order(StringComparer.Ordinal))
        {
            using var stream = assembly.GetManifestResourceStream(name)!;
            using var reader = new StreamReader(stream);
            schemas[name["SandboxSchemas.".Length..]] = JsonSchema.FromText(reader.ReadToEnd());
        }

        return schemas.Count == 17 ? schemas : throw new InvalidOperationException($"Expected 17 message schemas, found {schemas.Count}.");
    }
}
