using System.Text.Json.Nodes;
using SandboxOrchestrator.Domain;

namespace SandboxOrchestrator.UnitTests.Domain;

/// <summary>T019 (feature 013; spec FR-030): the session's OpenAPI 3.1 document.</summary>
public sealed class OpenApiBuilderTests
{
    private static readonly OwnerId Owner = OwnerId.FromVerifiedSubject(Guid.CreateVersion7().ToString())!.Value;

    private static ApiSession Session() => new(
        Guid.CreateVersion7(),
        Owner,
        Guid.CreateVersion7(),
        3,
        "main",
        new DateTimeOffset(2026, 12, 20, 10, 0, 0, TimeSpan.Zero),
        new DateTimeOffset(2026, 12, 20, 10, 15, 0, TimeSpan.Zero),
        null,
        null,
        [
            new ApiTableInfo("public", "customer", "customer",
                [new("id", "bigint", false, true), new("name", "character varying(40)", false, false), new("note", "text", true, false), new("tags", "text[]", true, false)],
                ["id"]),
            new ApiTableInfo("audit", "log", "audit.log", [new("payload", "jsonb", true, false)], []),
        ]);

    [Fact]
    public void Document_Is31_WithTheSessionServer()
    {
        var doc = OpenApiBuilder.Build(Session(), "/api/v1/projects/p/api-sessions/s/rest", ApiSessionLimits.Default);
        Assert.Equal("3.1.0", doc["openapi"]!.GetValue<string>());
        Assert.Equal("/api/v1/projects/p/api-sessions/s/rest", doc["servers"]![0]!["url"]!.GetValue<string>());
        Assert.Equal("3", doc["info"]!["version"]!.GetValue<string>());
        Assert.Contains("2026-12-20T10:15:00Z", doc["info"]!["description"]!.GetValue<string>(), StringComparison.Ordinal);
    }

    [Fact]
    public void Paths_FiveOperationsWithAKey_TwoWithout()
    {
        var paths = OpenApiBuilder.Build(Session(), "/x", ApiSessionLimits.Default)["paths"]!.AsObject();
        Assert.Equal(["/customer", "/customer/{key}", "/audit.log"], paths.Select(p => p.Key));
        Assert.Equal(["get", "post"], paths["/customer"]!.AsObject().Select(p => p.Key));
        Assert.Equal(["parameters", "get", "patch", "delete"], paths["/customer/{key}"]!.AsObject().Select(p => p.Key));
        Assert.Equal("listCustomer", paths["/customer"]!["get"]!["operationId"]!.GetValue<string>());
        Assert.Equal("createAuditLog", paths["/audit.log"]!["post"]!["operationId"]!.GetValue<string>());
        var responses = paths["/customer"]!["post"]!["responses"]!.AsObject();
        Assert.True(responses.ContainsKey("201"));
        Assert.True(responses.ContainsKey("409"));
        var parameters = paths["/customer"]!["get"]!["parameters"]!.AsArray().Select(p => p!["name"]!.GetValue<string>());
        Assert.Equal(["limit", "offset", "sort", "id", "name", "note", "tags"], parameters);
    }

    [Fact]
    public void Schemas_FollowTheColumns()
    {
        var schemas = OpenApiBuilder.Build(Session(), "/x", ApiSessionLimits.Default)["components"]!["schemas"]!;
        var row = schemas["Customer"]!;
        Assert.Equal(["id", "name"], row["required"]!.AsArray().Select(n => n!.GetValue<string>()));
        Assert.Equal("integer", row["properties"]!["id"]!["type"]!.GetValue<string>());
        Assert.Equal(40, row["properties"]!["name"]!["maxLength"]!.GetValue<int>());
        Assert.Equal(["string", "null"], row["properties"]!["note"]!["type"]!.AsArray().Select(n => n!.GetValue<string>()));
        Assert.Equal("array", row["properties"]!["tags"]!["type"]!.AsArray()[0]!.GetValue<string>());

        var input = schemas["CustomerInput"]!;
        Assert.Equal(["name"], input["required"]!.AsArray().Select(n => n!.GetValue<string>()));
        Assert.False(input["additionalProperties"]!.GetValue<bool>());
        Assert.NotNull(schemas["CustomerPage"]);
        Assert.NotNull(schemas["Error"]);
        Assert.False(schemas["AuditLog"]!["properties"]!["payload"]!.AsObject().ContainsKey("type"));
    }

    [Theory]
    [InlineData("integer", false, "integer")]
    [InlineData("numeric(10,2)", false, "number")]
    [InlineData("boolean", false, "boolean")]
    [InlineData("timestamp with time zone", false, "string")]
    [InlineData("uuid", false, "string")]
    public void TypeSchema_MapsPostgreSqlTypes(string type, bool nullable, string expected)
    {
        Assert.Equal(expected, OpenApiBuilder.TypeSchema(type, nullable)["type"]!.GetValue<string>());
    }

    [Fact]
    public void ComponentNames_StayUnique()
    {
        var session = Session() with
        {
            Tables = [new ApiTableInfo("public", "a_b", "a_b", [], []), new ApiTableInfo("public", "a__b", "a__b", [], []), new ApiTableInfo("public", "ab_input", "ab_input", [], [])],
        };
        var schemas = OpenApiBuilder.Build(session, "/x", ApiSessionLimits.Default)["components"]!["schemas"]!.AsObject();
        Assert.True(schemas.ContainsKey("AB"));
        Assert.True(schemas.ContainsKey("AB2"));
        Assert.True(schemas.ContainsKey("AbInput"));
        Assert.True(schemas.ContainsKey("AbInputInput"));
    }
}
