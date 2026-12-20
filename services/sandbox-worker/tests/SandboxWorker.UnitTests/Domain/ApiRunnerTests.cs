using System.Text.Json;
using SandboxWorker.Domain;

namespace SandboxWorker.UnitTests.Domain;

/// <summary>
/// T007 (feature 013; spec FR-010 – FR-014, SC-003): the API runner builds one parameterized
/// statement per call from the session's catalog. Hostile input appears only in parameters,
/// never in SQL text.
/// </summary>
public sealed class ApiRunnerTests
{
    private static readonly ApiLimits Limits = new(MaxRows: 100, MaxResponseBytes: 2048, MaxRequestBytes: 1024);

    private static readonly IReadOnlyList<ApiTable> Catalog = ApiRunner.Catalog(
    [
        new IntrospectedTable(
            "public",
            "customer",
            [
                new("name", 2, "character varying(40)", false, null, null),
                new("id", 1, "bigint", false, null, "always"),
                new("note", 3, "text", true, null, null),
            ],
            [new IntrospectedConstraint("customer_pkey", "primaryKey", ["id"], "PRIMARY KEY (id)", null)],
            []),
        new IntrospectedTable(
            "public",
            "order_line",
            [new("order_id", 1, "integer", false, null, null), new("line_no", 2, "integer", false, null, null), new("qty", 3, "integer", false, "1", null)],
            [new IntrospectedConstraint("order_line_pkey", "primaryKey", ["order_id", "line_no"], "PRIMARY KEY (order_id, line_no)", null)],
            []),
        new IntrospectedTable("audit", "log", [new("message", 1, "text", true, null, null)], [], []),
    ]);

    private static ApiCall Call(string method, string table, IReadOnlyList<string>? key = null, string? body = null, params (string Name, string Value)[] query) =>
        new(method, table, key, [.. query.Select(q => new KeyValuePair<string, string>(q.Name, q.Value))], body);

    private static ApiStatement Statement(ApiCall call)
    {
        var plan = ApiRunner.Plan(Catalog, call, Limits);
        Assert.Null(plan.Refusal);
        return plan.Statement!;
    }

    private static (int Status, string Code) Refusal(ApiCall call)
    {
        var plan = ApiRunner.Plan(Catalog, call, Limits);
        Assert.Null(plan.Statement);
        using var body = JsonDocument.Parse(plan.Refusal!.Body!);
        return (plan.Refusal.Status, body.RootElement.GetProperty("code").GetString()!);
    }

    [Fact]
    public void Catalog_OrdersColumns_MarksGenerated_AndNamesPaths()
    {
        var customer = Catalog[0];
        Assert.Equal(["id", "name", "note"], customer.Columns.Select(c => c.Name));
        Assert.True(customer.Columns[0].Generated);
        Assert.False(customer.Columns[1].Generated);
        Assert.Equal(["id"], customer.PrimaryKey);
        Assert.Equal("customer", customer.Path);
        Assert.Equal("audit.log", Catalog[2].Path);
        Assert.Empty(Catalog[2].PrimaryKey);
        Assert.Equal("\"audit\".\"log\"", Catalog[2].Qualified);
    }

    [Fact]
    public void List_DefaultsToTheKeyOrder_And25RowsPlusOne()
    {
        var statement = Statement(Call("GET", "customer"));
        Assert.Equal(
            "SELECT row_to_json(x)::text FROM \"public\".\"customer\" AS x ORDER BY x.\"id\" ASC LIMIT $1::integer OFFSET $2::integer",
            statement.Sql);
        Assert.Equal(["26", "0"], statement.Parameters);
        Assert.Equal(ApiOperation.List, statement.Operation);
        Assert.Equal(25, statement.Limit);
    }

    [Fact]
    public void List_FiltersSortAndPage_AreParameters()
    {
        var statement = Statement(Call("GET", "customer", null, null, ("name.like", "A%"), ("id.gte", "10"), ("note.null", "false"), ("name", "Ann"), ("sort", "-name,id"), ("limit", "10"), ("offset", "20")));
        Assert.Equal(
            "SELECT row_to_json(x)::text FROM \"public\".\"customer\" AS x WHERE x.\"name\"::text LIKE $1"
            + " AND x.\"id\" >= (json_populate_record(NULL::\"public\".\"customer\", $2::json)).\"id\""
            + " AND x.\"note\" IS NOT NULL"
            + " AND x.\"name\" = (json_populate_record(NULL::\"public\".\"customer\", $3::json)).\"name\""
            + " ORDER BY x.\"name\" DESC, x.\"id\" ASC LIMIT $4::integer OFFSET $5::integer",
            statement.Sql);
        Assert.Equal(["A%", "{\"id\":\"10\"}", "{\"name\":\"Ann\"}", "11", "20"], statement.Parameters);
    }

    [Theory]
    [InlineData("limit", "0")]
    [InlineData("limit", "101")]
    [InlineData("limit", "ten")]
    [InlineData("offset", "10001")]
    [InlineData("offset", "-1")]
    [InlineData("sort", "missing")]
    [InlineData("sort", "id,id")]
    [InlineData("sort", "id;DROP")]
    [InlineData("missing", "1")]
    [InlineData("name.between", "1")]
    [InlineData("note.null", "maybe")]
    public void List_RefusesBadQueries(string name, string value)
    {
        Assert.Equal((400, "INVALID_QUERY"), Refusal(Call("GET", "customer", null, null, (name, value))));
    }

    [Fact]
    public void HostileInput_StaysInParameters()
    {
        const string Hostile = "x'); DROP TABLE customer; -- $1 \"\" /*";
        var list = Statement(Call("GET", "customer", null, null, ("name", Hostile), ("note.ilike", Hostile)));
        Assert.DoesNotContain("DROP", list.Sql, StringComparison.Ordinal);
        Assert.Contains(Hostile, list.Parameters);

        var create = Statement(Call("POST", "customer", null, JsonSerializer.Serialize(new { name = Hostile })));
        Assert.DoesNotContain("DROP", create.Sql, StringComparison.Ordinal);

        var get = Statement(Call("GET", "customer", [Hostile]));
        Assert.DoesNotContain("DROP", get.Sql, StringComparison.Ordinal);
        Assert.Equal(JsonSerializer.Serialize(new Dictionary<string, string> { ["id"] = Hostile }), get.Parameters.Single());
    }

    [Fact]
    public void QuotedIdentifiers_FromTheCatalog_AreEscaped()
    {
        var catalog = ApiRunner.Catalog([new IntrospectedTable("public", "we\"ird", [new("c\"ol", 1, "text", true, null, null)], [], [])]);
        var plan = ApiRunner.Plan(catalog, Call("GET", "we\"ird", null, null, ("c\"ol", "v")), Limits);
        Assert.Contains("\"public\".\"we\"\"ird\"", plan.Statement!.Sql, StringComparison.Ordinal);
        Assert.Contains("x.\"c\"\"ol\" =", plan.Statement.Sql, StringComparison.Ordinal);
    }

    [Fact]
    public void Get_UsesTheCompositeKey_AsOneJsonParameter()
    {
        var statement = Statement(Call("GET", "order_line", ["7", "2"]));
        Assert.Equal(
            "SELECT row_to_json(x)::text FROM \"public\".\"order_line\" AS x WHERE x.\"order_id\" = (json_populate_record(NULL::\"public\".\"order_line\", $1::json)).\"order_id\""
            + " AND x.\"line_no\" = (json_populate_record(NULL::\"public\".\"order_line\", $1::json)).\"line_no\" LIMIT 2",
            statement.Sql);
        Assert.Equal(["{\"order_id\":\"7\",\"line_no\":\"2\"}"], statement.Parameters);
        Assert.Equal((400, "INVALID_KEY"), Refusal(Call("GET", "order_line", ["7"])));
    }

    [Fact]
    public void Create_InsertsTheGivenColumns_OrDefaultValues()
    {
        const string Body = "{\"name\":\"Ann\",\"note\":null}";
        var statement = Statement(Call("POST", "customer", null, Body));
        Assert.Equal(
            "INSERT INTO \"public\".\"customer\" AS x (\"name\", \"note\") SELECT \"name\", \"note\" FROM json_populate_record(NULL::\"public\".\"customer\", $1::json) RETURNING row_to_json(x)::text",
            statement.Sql);
        Assert.Equal([Body], statement.Parameters);

        var empty = Statement(Call("POST", "customer", null, "{}"));
        Assert.Equal("INSERT INTO \"public\".\"customer\" AS x DEFAULT VALUES RETURNING row_to_json(x)::text", empty.Sql);
        Assert.Empty(empty.Parameters);
    }

    [Theory]
    [InlineData("[1]", "INVALID_BODY")]
    [InlineData("not json", "INVALID_BODY")]
    [InlineData("", "INVALID_BODY")]
    [InlineData("{\"missing\":1}", "UNKNOWN_COLUMN")]
    [InlineData("{\"name\":1,\"name\":2}", "INVALID_BODY")]
    public void Create_RefusesBadBodies(string body, string code)
    {
        Assert.Equal((400, code), Refusal(Call("POST", "customer", null, body)));
    }

    [Fact]
    public void Create_RefusesBodiesOverTheLimit()
    {
        Assert.Equal((413, "REQUEST_TOO_LARGE"), Refusal(Call("POST", "customer", null, "{\"note\":\"" + new string('a', 2000) + "\"}")));
    }

    [Fact]
    public void Update_SetsTheGivenColumns_ByKey()
    {
        var statement = Statement(Call("PATCH", "customer", ["5"], "{\"note\":\"vip\"}"));
        Assert.Equal(
            "UPDATE \"public\".\"customer\" AS x SET \"note\" = p.\"note\" FROM json_populate_record(NULL::\"public\".\"customer\", $1::json) AS p"
            + " WHERE x.\"id\" = (json_populate_record(NULL::\"public\".\"customer\", $2::json)).\"id\" RETURNING row_to_json(x)::text",
            statement.Sql);
        Assert.Equal(["{\"note\":\"vip\"}", "{\"id\":\"5\"}"], statement.Parameters);
        Assert.Equal((400, "INVALID_BODY"), Refusal(Call("PATCH", "customer", ["5"], "{}")));
    }

    [Fact]
    public void Delete_ByKey()
    {
        var statement = Statement(Call("DELETE", "customer", ["5"]));
        Assert.Equal("DELETE FROM \"public\".\"customer\" AS x WHERE x.\"id\" = (json_populate_record(NULL::\"public\".\"customer\", $1::json)).\"id\" RETURNING 1", statement.Sql);
    }

    [Fact]
    public void UnknownTables_AndKeylessTables_AreRefused()
    {
        Assert.Equal((404, "TABLE_NOT_FOUND"), Refusal(Call("GET", "nope")));
        Assert.Equal((405, "NO_PRIMARY_KEY"), Refusal(Call("GET", "audit.log", ["1"])));
        Assert.Equal((405, "NO_PRIMARY_KEY"), Refusal(Call("DELETE", "audit.log", ["1"])));
        Assert.Null(ApiRunner.Plan(Catalog, Call("GET", "audit.log"), Limits).Refusal);
        Assert.Equal((400, "INVALID_QUERY"), Refusal(Call("POST", "customer", ["1"], "{}")));
    }

    [Fact]
    public void Answer_Page_ReportsHasMore_AndTruncates()
    {
        var statement = new ApiStatement(ApiOperation.List, "", [], Limit: 2, Offset: 4);
        var page = ApiRunner.Answer(statement, ["{\"id\":1}", "{\"id\":2}", "{\"id\":3}"], Limits);
        Assert.Equal(200, page.Status);
        Assert.Equal("{\"items\":[{\"id\":1},{\"id\":2}],\"limit\":2,\"offset\":4,\"hasMore\":true}", page.Body);

        var big = "{\"v\":\"" + new string('a', 1500) + "\"}";
        var truncated = ApiRunner.Answer(statement, [big, big], Limits);
        using var json = JsonDocument.Parse(truncated.Body!);
        Assert.Equal(1, json.RootElement.GetProperty("items").GetArrayLength());
        Assert.True(json.RootElement.GetProperty("truncated").GetBoolean());
        Assert.True(truncated.Body!.Length <= Limits.MaxResponseBytes);
    }

    [Fact]
    public void Answer_SingleRows()
    {
        Assert.Equal(new ApiAnswer(200, "{\"id\":1}"), ApiRunner.Answer(new ApiStatement(ApiOperation.Get, "", []), ["{\"id\":1}"], Limits));
        Assert.Equal(new ApiAnswer(201, "{\"id\":1}"), ApiRunner.Answer(new ApiStatement(ApiOperation.Create, "", []), ["{\"id\":1}"], Limits));
        Assert.Equal(404, ApiRunner.Answer(new ApiStatement(ApiOperation.Update, "", []), [], Limits).Status);
        Assert.Equal(new ApiAnswer(204, null), ApiRunner.Answer(new ApiStatement(ApiOperation.Delete, "", []), ["1"], Limits));
        Assert.Equal(404, ApiRunner.Answer(new ApiStatement(ApiOperation.Delete, "", []), [], Limits).Status);
        Assert.Equal(422, ApiRunner.Answer(new ApiStatement(ApiOperation.Get, "", []), ["{\"v\":\"" + new string('a', 3000) + "\"}"], Limits).Status);
    }

    [Theory]
    [InlineData("23505", 409, "CONSTRAINT_VIOLATION")]
    [InlineData("23503", 409, "CONSTRAINT_VIOLATION")]
    [InlineData("22P02", 400, "INVALID_VALUE")]
    [InlineData("428C9", 400, "INVALID_VALUE")]
    [InlineData("57014", 504, "API_TIMEOUT")]
    [InlineData("42P01", 500, "API_ERROR")]
    public void Error_MapsSqlStates(string state, int status, string code)
    {
        var sanitizer = new Sanitizer("run_0196f0a0000070008000000000000001");
        var answer = ApiRunner.Error(new DatabaseError("ERROR", state, "duplicate key value violates unique constraint \"customer_pkey\"", "Key (id)=(1) already exists.", null, 0), sanitizer);
        Assert.Equal(status, answer.Status);
        using var json = JsonDocument.Parse(answer.Body!);
        Assert.Equal(code, json.RootElement.GetProperty("code").GetString());
        if (status == 409)
        {
            Assert.Equal("duplicate key value violates unique constraint \"customer_pkey\". Key (id)=(1) already exists.", json.RootElement.GetProperty("message").GetString());
        }
    }
}
