using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Json.Schema;
using YamlDotNet.RepresentationModel;

namespace SandboxOrchestrator.ContractTests;

/// <summary>
/// Reads an OpenAPI 3.1 document from packages/contracts and checks responses against it
/// (Constitution V.4): the status must be documented for the operation, documented headers must be
/// present, and the body must match the documented media type and, for JSON, validate against the
/// documented schema (JSON Schema 2020-12). References are inlined, including those into another
/// OpenAPI document (sandbox.v1.yaml takes Issue from schema-engine.v1.yaml).
/// </summary>
public sealed class OpenApiContract
{
    private readonly JsonNode _document;
    private readonly string _directory;
    private readonly Dictionary<string, JsonSchema> _schemas = new(StringComparer.Ordinal);

    private OpenApiContract(JsonNode document, string directory)
    {
        _document = document;
        _directory = directory;
    }

    public static OpenApiContract Load(string path) => new(ReadYaml(path), Path.GetDirectoryName(path)!);

    /// <summary>Asserts that <paramref name="response"/> matches the operation's documented response.</summary>
    public async Task AssertResponseAsync(string path, string method, HttpResponseMessage response)
    {
        ArgumentNullException.ThrowIfNull(response);
        var operation = _document["paths"]?[path]?[method.ToLowerInvariant()]
            ?? throw new InvalidOperationException($"{method} {path} is not in the contract.");
        var status = ((int)response.StatusCode).ToString(CultureInfo.InvariantCulture);
        var documented = Resolve(operation["responses"]?[status], _document);
        Assert.True(documented is not null, $"{method} {path} does not document status {status}");

        if (documented!["headers"] is JsonObject headers)
        {
            foreach (var (name, _) in headers)
            {
                if (name == "Retry-After" && (int)response.StatusCode is not (429 or 503))
                {
                    continue;
                }

                var present = response.Headers.NonValidated.Contains(name) || response.Content.Headers.NonValidated.Contains(name);
                Assert.True(present, $"{method} {path} {status}: header {name} is missing");
            }
        }

        var body = await response.Content.ReadAsStringAsync();
        if (documented["content"] is not JsonObject content)
        {
            Assert.True(body.Length == 0, $"{method} {path} {status}: no body is documented, got {body}");
            return;
        }

        var mediaType = response.Content.Headers.ContentType?.MediaType ?? string.Empty;
        Assert.True(content.ContainsKey(mediaType), $"{method} {path} {status}: {mediaType} is not a documented media type");
        if (mediaType != "application/json")
        {
            return;
        }

        var key = $"{method} {path} {status}";
        JsonSchema schema;
        lock (_schemas)
        {
            if (!_schemas.TryGetValue(key, out schema!))
            {
                schema = JsonSchema.FromText(Inline(content["application/json"]!["schema"]!, _document, _directory).ToJsonString());
                _schemas[key] = schema;
            }
        }

        using var instance = JsonDocument.Parse(body);
        var result = schema.Evaluate(instance.RootElement, new EvaluationOptions { OutputFormat = OutputFormat.List, RequireFormatValidation = true });
        Assert.True(result.IsValid, $"{key}: body does not match the contract: {body}\n{JsonSerializer.Serialize(result)}");
    }

    private static JsonNode? Resolve(JsonNode? node, JsonNode document) =>
        node?["$ref"]?.GetValue<string>() is { } reference && reference.StartsWith("#/", StringComparison.Ordinal)
            ? Resolve(Pointer(document, reference[1..]), document)
            : node;

    private static JsonNode Pointer(JsonNode document, string pointer)
    {
        JsonNode? current = document;
        foreach (var part in pointer.TrimStart('/').Split('/'))
        {
            current = current?[part.Replace("~1", "/", StringComparison.Ordinal).Replace("~0", "~", StringComparison.Ordinal)];
        }

        return current ?? throw new InvalidOperationException($"Unresolved reference {pointer}");
    }

    /// <summary>A copy of <paramref name="node"/> with every reference replaced by its target.</summary>
    private static JsonNode Inline(JsonNode node, JsonNode document, string directory)
    {
        switch (node)
        {
            case JsonObject obj when obj["$ref"]?.GetValue<string>() is { } reference:
                if (reference.StartsWith("#/", StringComparison.Ordinal))
                {
                    return Inline(Pointer(document, reference[1..]), document, directory);
                }

                // Another document: "./other.v1.yaml#/components/schemas/X".
                var hash = reference.IndexOf('#', StringComparison.Ordinal);
                var file = Path.GetFullPath(Path.Combine(directory, hash < 0 ? reference : reference[..hash]));
                var other = ReadYaml(file);
                var target = hash < 0 ? other : Pointer(other, reference[(hash + 1)..]);
                return Inline(target, other, Path.GetDirectoryName(file)!);
            case JsonObject obj:
                var copy = new JsonObject();
                foreach (var (key, value) in obj)
                {
                    copy[key] = value is null ? null : Inline(value, document, directory);
                }

                return copy;
            case JsonArray array:
                return new JsonArray(array.Select(item => item is null ? null : Inline(item, document, directory)).ToArray());
            default:
                return node.DeepClone();
        }
    }

    private static JsonNode ReadYaml(string path)
    {
        var yaml = new YamlStream();
        using (var reader = File.OpenText(path))
        {
            yaml.Load(reader);
        }

        return ToJson(yaml.Documents[0].RootNode)!;
    }

    private static JsonNode? ToJson(YamlNode node) => node switch
    {
        YamlMappingNode map => new JsonObject(map.Children.Select(pair =>
            KeyValuePair.Create(((YamlScalarNode)pair.Key).Value!, ToJson(pair.Value)))),
        YamlSequenceNode sequence => new JsonArray(sequence.Children.Select(ToJson).ToArray()),
        YamlScalarNode scalar => Scalar(scalar),
        _ => null,
    };

    /// <summary>Plain scalars are typed like YAML 1.2's core schema; quoted ones stay strings.</summary>
    private static JsonValue? Scalar(YamlScalarNode scalar)
    {
        var value = scalar.Value ?? string.Empty;
        if (scalar.Style is not YamlDotNet.Core.ScalarStyle.Plain)
        {
            return JsonValue.Create(value);
        }

        return value switch
        {
            "null" or "~" or "" => null,
            "true" => JsonValue.Create(true),
            "false" => JsonValue.Create(false),
            _ when long.TryParse(value, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var integer) => JsonValue.Create(integer),
            _ when double.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out var number) => JsonValue.Create(number),
            _ => JsonValue.Create(value),
        };
    }
}
