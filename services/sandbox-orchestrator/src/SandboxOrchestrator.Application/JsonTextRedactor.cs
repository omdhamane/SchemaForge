using System.Text.Json;
using System.Text.Json.Nodes;
using SandboxOrchestrator.Domain;

namespace SandboxOrchestrator.Application;

/// <summary>
/// Applies <see cref="StoredTextScan"/> to every string value of a JSON document (a run's log or
/// result) before it is stored (research R12). Structure and property names are kept.
/// </summary>
public static class JsonTextRedactor
{
    public static string Redact(string json)
    {
        var node = JsonNode.Parse(json);
        return node is null ? json : Walk(node)!.ToJsonString();
    }

    private static JsonNode? Walk(JsonNode? node)
    {
        switch (node)
        {
            case JsonObject obj:
                foreach (var key in obj.Select(pair => pair.Key).ToList())
                {
                    obj[key] = Walk(obj[key]?.DeepClone());
                }

                return obj;
            case JsonArray array:
                for (var i = 0; i < array.Count; i++)
                {
                    array[i] = Walk(array[i]?.DeepClone());
                }

                return array;
            case JsonValue value when value.GetValueKind() == JsonValueKind.String:
                return JsonValue.Create(StoredTextScan.Redact(value.GetValue<string>()));
            default:
                return node;
        }
    }
}
