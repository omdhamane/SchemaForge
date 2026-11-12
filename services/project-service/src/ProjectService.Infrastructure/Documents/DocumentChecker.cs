using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Json.Schema;

namespace ProjectService.Infrastructure.Documents;

/// <summary>Why a document was refused (the stages of contracts/document-checks.md).</summary>
public enum DocumentReason
{
    TooLarge,
    InvalidUtf8,
    InvalidJson,
    InvalidUnicode,
    NotAModel,
    UnsupportedFormatVersion,
    SchemaViolation,
}

/// <summary>An accepted document: the UTF-8 text without BOM, byte for byte, and its SHA-256.</summary>
public sealed record AcceptedDocument(string Text, byte[] Hash, int SizeBytes);

public sealed record DocumentCheckResult(AcceptedDocument? Accepted, DocumentReason? Reason, string? Path)
{
    public bool Ok => Accepted is not null;
}

/// <summary>
/// The document checks of FR-026 (contracts/document-checks.md, research R11). project-service
/// accepts and refuses a model document exactly as the editor opens a file and the schema engine
/// parses a request; the first failing stage wins. No validation rules run (FR-027).
/// </summary>
public sealed partial class DocumentChecker
{
    public const int MaxBytes = 10 * 1024 * 1024;
    private const string SchemaResource = "ProjectService.canonical-schema.v1.json";
    private static readonly byte[] Bom = [0xEF, 0xBB, 0xBF];
    private static readonly HashSet<string> DangerousKeys = new(StringComparer.Ordinal) { "__proto__", "constructor", "prototype" };
    private static readonly UTF8Encoding StrictUtf8 = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);
    // Built once per process: JsonSchema.Net registers a schema's $id globally, so a second
    // FromText of the same schema (another host in the same process) would throw.
    private static readonly Lazy<JsonSchema> SharedSchema = new(() =>
    {
        var schema = JsonNode.Parse(ReadSchema())!;
        RewritePatterns(schema);
        return JsonSchema.FromText(schema.ToJsonString());
    });

    private readonly JsonSchema _schema = SharedSchema.Value;

    private static string ReadSchema()
    {
        using var stream = typeof(DocumentChecker).Assembly.GetManifestResourceStream(SchemaResource)
            ?? throw new InvalidOperationException("The embedded canonical schema is missing.");
        using var reader = new StreamReader(stream, Encoding.UTF8);
        return reader.ReadToEnd();
    }

    /// <summary>Every <c>pattern</c> of the bundled schema as written (for tests).</summary>
    public static IReadOnlyList<string> SourcePatterns()
    {
        var patterns = new List<string>();
        Collect(JsonNode.Parse(ReadSchema()), patterns);
        return patterns;

        static void Collect(JsonNode? node, List<string> into)
        {
            switch (node)
            {
                case JsonObject obj:
                    foreach (var (key, value) in obj)
                    {
                        if (key == "pattern" && value is JsonValue v && v.TryGetValue<string>(out var p))
                        {
                            into.Add(p);
                        }
                        else
                        {
                            Collect(value, into);
                        }
                    }

                    break;
                case JsonArray array:
                    foreach (var item in array)
                    {
                        Collect(item, into);
                    }

                    break;
            }
        }
    }

    public DocumentCheckResult Check(ReadOnlySpan<byte> body)
    {
        // Stage 1: size.
        if (body.Length > MaxBytes)
        {
            return Refused(DocumentReason.TooLarge);
        }

        // Stage 2: UTF-8, with one leading BOM removed.
        var bytes = body.StartsWith(Bom) ? body[Bom.Length..] : body;
        string text;
        try
        {
            text = StrictUtf8.GetString(bytes);
        }
        catch (DecoderFallbackException)
        {
            return Refused(DocumentReason.InvalidUtf8);
        }

        // Stage 3: JSON, rebuilt the way JSON.parse with the editor's reviver sees it: the last of
        // a repeated key wins, dangerous keys are dropped, numbers are doubles.
        JsonNode? root;
        bool wellFormed;
        try
        {
            using var document = JsonDocument.Parse(text, new JsonDocumentOptions
            {
                AllowTrailingCommas = false,
                CommentHandling = JsonCommentHandling.Disallow,
                MaxDepth = 256,
            });
            wellFormed = true;
            root = Rebuild(document.RootElement, ref wellFormed);
        }
        catch (JsonException)
        {
            return Refused(DocumentReason.InvalidJson);
        }

        // Stage 4: well-formed Unicode in every key and string value.
        if (!wellFormed)
        {
            return Refused(DocumentReason.InvalidUnicode);
        }

        // Stage 5: an object with an own formatVersion.
        if (root is not JsonObject obj || !obj.ContainsKey("formatVersion"))
        {
            return Refused(DocumentReason.NotAModel);
        }

        // Stage 6: formatVersion is the number 1 (1.0 too; true is not a number).
        if (obj["formatVersion"] is not JsonValue version
            || version.GetValueKind() != JsonValueKind.Number
            || version.GetValue<double>() != 1)
        {
            return Refused(DocumentReason.UnsupportedFormatVersion);
        }

        // Stage 7: structure, against the same canonical schema.
        // Flag output first (no details are collected); the detailed list only for a refusal, to
        // report its first path. This keeps a valid save of a large model within budget (T067).
        var instance = JsonSerializer.SerializeToElement(root);
        if (!_schema.Evaluate(instance, new EvaluationOptions { OutputFormat = OutputFormat.Flag }).IsValid)
        {
            var evaluation = _schema.Evaluate(instance, new EvaluationOptions { OutputFormat = OutputFormat.List });
            var first = evaluation.Details?
                .Where(d => !d.IsValid && d.Errors is { Count: > 0 })
                .Select(d => d.InstanceLocation.ToString())
                .OrderBy(p => p, StringComparer.Ordinal)
                .FirstOrDefault();
            return new DocumentCheckResult(null, DocumentReason.SchemaViolation, string.IsNullOrEmpty(first) ? "/" : first);
        }

        var stored = Encoding.UTF8.GetBytes(text);
        return new DocumentCheckResult(new AcceptedDocument(text, SHA256.HashData(stored), stored.Length), null, null);
    }

    private static DocumentCheckResult Refused(DocumentReason reason) => new(null, reason, null);

    private static JsonNode? Rebuild(JsonElement element, ref bool wellFormed)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
                var obj = new JsonObject();
                foreach (var property in element.EnumerateObject())
                {
                    // An escaped lone surrogate in a key: System.Text.Json refuses to decode it.
                    string name;
                    try
                    {
                        name = property.Name;
                    }
                    catch (InvalidOperationException)
                    {
                        wellFormed = false;
                        continue;
                    }

                    wellFormed &= IsWellFormed(name);
                    if (DangerousKeys.Contains(name))
                    {
                        continue;
                    }

                    // Last one wins, like JSON.parse.
                    obj.Remove(name);
                    obj[name] = Rebuild(property.Value, ref wellFormed);
                }

                return obj;
            case JsonValueKind.Array:
                var array = new JsonArray();
                foreach (var item in element.EnumerateArray())
                {
                    array.Add(Rebuild(item, ref wellFormed));
                }

                return array;
            case JsonValueKind.String:
                // An escaped lone surrogate in a value can't be decoded either: stage 4, not 3.
                try
                {
                    var value = element.GetString()!;
                    wellFormed &= IsWellFormed(value);
                    return JsonValue.Create(value);
                }
                catch (InvalidOperationException)
                {
                    wellFormed = false;
                    return null;
                }

            case JsonValueKind.Number:
                // JavaScript reads every number as a double; 1e400 becomes Infinity, which no
                // schema number accepts, so it is kept as a non-number to fail stage 7.
                var number = element.GetDouble();
                return double.IsFinite(number) ? JsonValue.Create(number) : JsonValue.Create("Infinity");
            case JsonValueKind.True:
                return JsonValue.Create(true);
            case JsonValueKind.False:
                return JsonValue.Create(false);
            default:
                return null;
        }
    }

    /// <summary>No lone surrogate.</summary>
    private static bool IsWellFormed(string value)
    {
        for (var i = 0; i < value.Length; i++)
        {
            if (char.IsHighSurrogate(value[i]))
            {
                if (i + 1 >= value.Length || !char.IsLowSurrogate(value[i + 1]))
                {
                    return false;
                }

                i++;
            }
            else if (char.IsLowSurrogate(value[i]))
            {
                return false;
            }
        }

        return true;
    }

    [GeneratedRegex(@"(?<!\\)\$$")]
    private static partial Regex TrailingDollar();

    /// <summary>
    /// .NET's <c>$</c>, like Python's, also matches before a final newline; ECMAScript's doesn't.
    /// A trailing <c>$</c> becomes <c>\z</c> (end of string), so an ID ending in a newline is refused.
    /// </summary>
    private static void RewritePatterns(JsonNode? node)
    {
        switch (node)
        {
            case JsonObject obj:
                foreach (var key in obj.Select(p => p.Key).ToList())
                {
                    if (key == "pattern" && obj[key] is JsonValue v && v.TryGetValue<string>(out var pattern))
                    {
                        obj[key] = TrailingDollar().Replace(pattern, @"\z");
                    }
                    else
                    {
                        RewritePatterns(obj[key]);
                    }
                }

                break;
            case JsonArray array:
                foreach (var item in array)
                {
                    RewritePatterns(item);
                }

                break;
        }
    }
}
