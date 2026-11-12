using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Json.Schema;
using YamlDotNet.RepresentationModel;

namespace ProjectService.ContractTests;

/// <summary>
/// Reads an OpenAPI 3.1 document from packages/contracts and checks responses against it
/// (Constitution V.4): the status must be documented for the operation, documented headers must be
/// present, and a JSON body must validate against the documented schema (JSON Schema 2020-12).
/// Local <c>$ref</c>s are inlined; file references are loaded as embedded schemas with their own
/// <c>$id</c>, so their internal references still resolve.
/// </summary>
public sealed class OpenApiContract
{
    private readonly JsonNode _document;
    private readonly string _directory;

    // A schema is built once per operation and status: JsonSchema.Net registers embedded $ids
    // (the canonical schema) globally, so building the same one twice would throw.
    private readonly Dictionary<string, JsonSchema> _schemas = new(StringComparer.Ordinal);

    private OpenApiContract(JsonNode document, string directory)
    {
        _document = document;
        _directory = directory;
    }

    public static OpenApiContract Load(string path)
    {
        var yaml = new YamlStream();
        using (var reader = File.OpenText(path))
        {
            yaml.Load(reader);
        }

        return new OpenApiContract(ToJson(yaml.Documents[0].RootNode)!, Path.GetDirectoryName(path)!);
    }

    /// <summary>Asserts that <paramref name="response"/> matches the operation's documented response.</summary>
    public async Task AssertResponseAsync(string path, string method, HttpResponseMessage response)
    {
        ArgumentNullException.ThrowIfNull(response);
        var operation = _document["paths"]?[path]?[method.ToLowerInvariant()]
            ?? throw new InvalidOperationException($"{method} {path} is not in the contract.");
        var status = ((int)response.StatusCode).ToString(CultureInfo.InvariantCulture);
        var documented = Resolve(operation["responses"]?[status]);
        Assert.True(documented is not null, $"{method} {path} does not document status {status}");

        if (documented!["headers"] is JsonObject headers)
        {
            foreach (var (name, _) in headers)
            {
                if (name == "Retry-After" && response.StatusCode != System.Net.HttpStatusCode.TooManyRequests)
                {
                    continue;
                }

                var present = response.Headers.Contains(name) || response.Content.Headers.Contains(name);
                Assert.True(present, $"{method} {path} {status}: header {name} is missing");
            }
        }

        var schemaNode = documented["content"]?["application/json"]?["schema"];
        var body = await response.Content.ReadAsStringAsync();
        if (schemaNode is null)
        {
            Assert.True(body.Length == 0, $"{method} {path} {status}: no body is documented, got {body}");
            return;
        }

        Assert.StartsWith("application/json", response.Content.Headers.ContentType?.MediaType ?? string.Empty, StringComparison.Ordinal);
        var key = $"{method} {path} {status}";
        JsonSchema schema;
        lock (_schemas)
        {
            if (!_schemas.TryGetValue(key, out schema!))
            {
                schema = JsonSchema.FromText(Inline(schemaNode).ToJsonString());
                _schemas[key] = schema;
            }
        }
        using var instance = JsonDocument.Parse(body);
        var result = schema.Evaluate(instance.RootElement, new EvaluationOptions { OutputFormat = OutputFormat.List });
        Assert.True(result.IsValid, $"{method} {path} {status}: body does not match the contract: {body}\n{JsonSerializer.Serialize(result)}");
    }

    private JsonNode? Resolve(JsonNode? node)
    {
        if (node?["$ref"]?.GetValue<string>() is { } reference && reference.StartsWith("#/", StringComparison.Ordinal))
        {
            return Resolve(Pointer(reference));
        }

        return node;
    }

    private JsonNode Pointer(string reference)
    {
        JsonNode? current = _document;
        foreach (var part in reference[2..].Split('/'))
        {
            current = current?[part.Replace("~1", "/", StringComparison.Ordinal).Replace("~0", "~", StringComparison.Ordinal)];
        }

        return current ?? throw new InvalidOperationException($"Unresolved reference {reference}");
    }

    /// <summary>A copy of <paramref name="node"/> with every reference replaced by its target.</summary>
    private JsonNode Inline(JsonNode node)
    {
        switch (node)
        {
            case JsonObject obj when obj["$ref"]?.GetValue<string>() is { } reference:
                if (reference.StartsWith("#/", StringComparison.Ordinal))
                {
                    return Inline(Pointer(reference));
                }

                // A file reference (the canonical schema): embed it with its own $id.
                var file = Path.GetFullPath(Path.Combine(_directory, reference));
                var embedded = JsonNode.Parse(File.ReadAllText(file))!.AsObject();
                embedded["$id"] = new Uri(file).AbsoluteUri;
                return embedded;
            case JsonObject obj:
                var copy = new JsonObject();
                foreach (var (key, value) in obj)
                {
                    copy[key] = value is null ? null : Inline(value);
                }

                return copy;
            case JsonArray array:
                return new JsonArray(array.Select(item => item is null ? null : Inline(item)).ToArray());
            default:
                return node.DeepClone();
        }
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
