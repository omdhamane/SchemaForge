using System.Text.Json;
using System.Text.Json.Nodes;
using SandboxWorker.Application;
using SandboxWorker.Domain;
using SandboxWorker.Infrastructure.Messaging;

namespace SandboxWorker.ContractTests;

/// <summary>
/// T028 (FR-018, FR-042; Constitution V.4): every event the worker publishes, built from the
/// generated message types, validates against packages/contracts/asyncapi/schemas; so do the golden
/// results inside a RunFinished. The worker validates with schemas embedded at build time; they are
/// checked to be byte-identical to the contract files (JsonSchema.Net registers each $id globally,
/// so the files can't also be loaded into the same process).
/// </summary>
public sealed class MessageSchemaTests
{
    private static readonly string SchemaDir = Path.Combine(RepoPaths.Root, "packages", "contracts", "asyncapi", "schemas");
    private static readonly Job Job = new(Guid.CreateVersion7(), Guid.CreateVersion7(), "corr-1", "BEGIN;\nCOMMIT;\n", new string('a', 64), 30, Redelivered: false);
    private static readonly DateTimeOffset Now = new(2026, 11, 12, 10, 0, 0, TimeSpan.Zero);

    private static void AssertValid(string eventType, byte[] body)
    {
        using var document = JsonDocument.Parse(body);
        Assert.True(MessageSchemas.IsValid(eventType, document.RootElement), $"{eventType}: {System.Text.Encoding.UTF8.GetString(body)}");
    }

    [Fact]
    public void TheEmbeddedSchemas_AreTheContractFiles()
    {
        var assembly = typeof(MessageSchemas).Assembly;
        var files = Directory.EnumerateFiles(SchemaDir, "*.json").Select(Path.GetFileName).Order(StringComparer.Ordinal).ToList();
        Assert.Equal(17, files.Count);
        foreach (var file in files)
        {
            using var stream = assembly.GetManifestResourceStream($"SandboxSchemas.{file}");
            Assert.NotNull(stream);
            using var reader = new StreamReader(stream);
            Assert.Equal(File.ReadAllText(Path.Combine(SchemaDir, file!)), reader.ReadToEnd());
        }
    }

    [Fact]
    public void RunStarted_MatchesItsSchema()
    {
        AssertValid("RunStarted", RabbitMqRunEvents.StartedMessage(Job, Now, Now));
    }

    public static TheoryData<Outcome, FailureKind?, string?> Outcomes() => new()
    {
        { Outcome.Succeeded, null, null },
        { Outcome.Failed, FailureKind.SqlError, null },
        { Outcome.Failed, FailureKind.DiskLimit, "256 MB of temporary files" },
        { Outcome.Failed, FailureKind.ScriptMismatch, null },
        { Outcome.Failed, FailureKind.WorkerStopped, null },
        { Outcome.TimedOut, FailureKind.TimeLimit, "30 seconds" },
        { Outcome.Cancelled, null, null },
    };

    [Theory]
    [MemberData(nameof(Outcomes))]
    public void RunFinished_MatchesItsSchema_ForEveryOutcome(Outcome outcome, FailureKind? failure, string? limit)
    {
        var log = new List<LogEntryData>
        {
            new(Now, "timeline", "Started"),
            new(Now, "error", "relation \"x\" does not exist", Detail: null, Hint: "Check the name.", SqlState: "42P01", Line: 3, Column: 7),
        };
        IReadOnlyList<IntrospectedTable>? tables = outcome == Outcome.Succeeded
            ?
            [
                new IntrospectedTable(
                    "public",
                    "orders",
                    [new IntrospectedColumn("id", 1, "bigint", false, null, "always"), new IntrospectedColumn("customer_id", 2, "bigint", true, null, null)],
                    [
                        new IntrospectedConstraint("orders_pkey", "primaryKey", ["id"], "PRIMARY KEY (id)", null),
                        new IntrospectedConstraint("orders_customer_fk", "foreignKey", ["customer_id"], "FOREIGN KEY (customer_id) REFERENCES customers(id)", new IntrospectedReference("public.customers", ["id"], "cascade", "noAction")),
                    ],
                    [new IntrospectedIndex("orders_pkey", ["id"], true, "btree")]),
            ]
            : null;
        AssertValid("RunFinished", RabbitMqRunEvents.FinishedMessage(Job, outcome, failure, limit, Now, log, tables, Now));
    }

    public static TheoryData<string> GoldenResults()
    {
        var data = new TheoryData<string>();
        foreach (var file in Directory.EnumerateFiles(Path.Combine(RepoPaths.Root, "packages", "contracts", "fixtures", "sandbox", "v1"), "*.result.json").Order(StringComparer.Ordinal))
        {
            data.Add(Path.GetFileName(file));
        }

        return data;
    }

    [Theory]
    [MemberData(nameof(GoldenResults))]
    public void GoldenResults_MatchTheResultSchema(string file)
    {
        var result = JsonNode.Parse(File.ReadAllText(Path.Combine(RepoPaths.Root, "packages", "contracts", "fixtures", "sandbox", "v1", file)));
        var message = JsonNode.Parse(RabbitMqRunEvents.FinishedMessage(Job, Outcome.Succeeded, null, null, Now, [], [], Now))!.AsObject();
        message["result"] = result;
        AssertValid("RunFinished", JsonSerializer.SerializeToUtf8Bytes(message));
    }

    [Fact]
    public void AJob_IsAcceptedOnlyAsTheContractDescribesIt()
    {
        // FR-005: a job that carries anything else is refused.
        var job = new Dictionary<string, object?>
        {
            ["eventId"] = Guid.CreateVersion7(),
            ["eventType"] = "RunRequested",
            ["eventVersion"] = 1,
            ["occurredAt"] = Now,
            ["correlationId"] = "corr-1",
            ["projectId"] = Job.ProjectId,
            ["idempotencyKey"] = $"{Job.RunId}:RunRequested",
            ["runId"] = Job.RunId,
            ["ownerId"] = Guid.CreateVersion7(),
            ["revision"] = 3,
            ["script"] = Job.Script,
            ["scriptSha256"] = Job.ScriptSha256,
            ["limits"] = new Dictionary<string, object?> { ["timeSeconds"] = 30 },
        };
        var valid = JsonSerializer.SerializeToElement(job);
        Assert.True(MessageSchemas.IsValid("RunRequested", valid));

        job["sql"] = "DROP TABLE x";
        Assert.False(MessageSchemas.IsValid("RunRequested", JsonSerializer.SerializeToElement(job)));
        Assert.False(MessageSchemas.IsValid("Unknown", valid));
    }

    [Fact]
    public void ApiReplies_MatchTheirSchemas()
    {
        // Feature 013: ApiSessionStarted and ApiCallAnswered, as the worker builds them.
        var start = new SchemaForge.Contracts.SandboxMessages.ApiSessionStartRequested
        {
            EventId = Guid.CreateVersion7(),
            EventType = "ApiSessionStartRequested",
            EventVersion = 1,
            OccurredAt = Now,
            CorrelationId = "corr-1",
            ProjectId = Job.ProjectId,
            IdempotencyKey = $"{Job.RunId}:ApiSessionStartRequested",
            SessionId = Job.RunId,
            OwnerId = Guid.CreateVersion7(),
            Revision = 1,
            Script = Job.Script,
            ScriptSha256 = Job.ScriptSha256,
            Limits = new SchemaForge.Contracts.SandboxMessages.ApiStartLimits { LifetimeSeconds = 900, ScriptSeconds = 30, StatementTimeoutMs = 5000, MaxRows = 100, MaxResponseBytes = 262144, MaxRequestBytes = 65536 },
        };
        AssertValid("ApiSessionStartRequested", JsonSerializer.SerializeToUtf8Bytes(start));
        var tables = new List<ApiTable> { new("public", "a", "a", [new ApiColumn("id", "bigint", false, true)], ["id"]) };
        AssertValid("ApiSessionStarted", ApiConsumer.Started(start, "main", new ApiStartResult(true, null, tables), Now));
        AssertValid("ApiSessionStarted", ApiConsumer.Started(start, "main", ApiStartResult.Failed("The script failed at line 2: boom"), Now));

        var call = new SchemaForge.Contracts.SandboxMessages.ApiCallRequested
        {
            EventId = Guid.CreateVersion7(),
            EventType = "ApiCallRequested",
            EventVersion = 1,
            OccurredAt = Now,
            CorrelationId = "corr-1",
            ProjectId = Job.ProjectId,
            IdempotencyKey = $"{Job.RunId}:ApiCallRequested",
            SessionId = Job.RunId,
            CallId = Job.RunId,
            Method = "GET",
            Table = "a",
            Key = null,
            Query = [new SchemaForge.Contracts.SandboxMessages.ApiQueryParam { Name = "limit", Value = "5" }],
            Body = null,
        };
        AssertValid("ApiCallRequested", JsonSerializer.SerializeToUtf8Bytes(call));
        AssertValid("ApiCallAnswered", ApiConsumer.Answered(call, new ApiAnswer(200, "{\"items\":[]}"), 4, Now));
        AssertValid("ApiCallAnswered", ApiConsumer.Answered(call, new ApiAnswer(204, null), 4, Now));

        var withSql = JsonSerializer.SerializeToNode(call)!.AsObject();
        withSql["sql"] = "DROP TABLE a";
        Assert.False(MessageSchemas.IsValid("ApiCallRequested", JsonSerializer.SerializeToElement(withSql)));
    }

    [Fact]
    public void WorksheetMessages_MatchTheirSchemas()
    {
        var start = new SchemaForge.Contracts.SandboxMessages.WorksheetSessionStartRequested
        {
            EventId = Guid.CreateVersion7(),
            EventType = "WorksheetSessionStartRequested",
            EventVersion = 1,
            OccurredAt = Now,
            CorrelationId = "corr-1",
            ProjectId = Job.ProjectId,
            IdempotencyKey = $"{Job.RunId}:WorksheetSessionStartRequested",
            SessionId = Job.RunId,
            OwnerId = Guid.CreateVersion7(),
            Revision = 1,
            Script = Job.Script,
            ScriptSha256 = Job.ScriptSha256,
            Limits = new SchemaForge.Contracts.SandboxMessages.WorksheetStartLimits { LifetimeSeconds = 900, ScriptSeconds = 30, TimeoutMs = 30000, MaxRows = 10000, MaxBytes = 5242880, ConcurrentPerUser = 2 },
        };
        AssertValid("WorksheetSessionStartRequested", JsonSerializer.SerializeToUtf8Bytes(start));
        var tables = new List<WorksheetTableInfo> { new("a", [new WorksheetColumnInfo("id", "bigint"), new WorksheetColumnInfo("név", "text")]) };
        AssertValid("WorksheetSessionStarted", ApiConsumer.WorksheetStarted(start, "main", new WorksheetStartResult(true, null, tables), Now));
        AssertValid("WorksheetSessionStarted", ApiConsumer.WorksheetStarted(start, "main", WorksheetStartResult.Failed("The script failed."), Now));

        var query = new SchemaForge.Contracts.SandboxMessages.WorksheetQueryRequested
        {
            EventId = Guid.CreateVersion7(),
            EventType = "WorksheetQueryRequested",
            EventVersion = 1,
            OccurredAt = Now,
            CorrelationId = "corr-1",
            ProjectId = Job.ProjectId,
            IdempotencyKey = $"{Job.RunId}:WorksheetQueryRequested",
            SessionId = Job.RunId,
            QueryId = Job.RunId,
            Sql = "SELECT 'é😀', NULL",
        };
        AssertValid("WorksheetQueryRequested", JsonSerializer.SerializeToUtf8Bytes(query));
        var rows = new WorksheetRows([new("?column?", "text"), new("?column?", "text")], [["é😀", null]], "rows");
        var answered = ApiConsumer.QueryAnswered(query, new WorksheetOutcome(rows, null, 12), Now);
        AssertValid("WorksheetQueryAnswered", answered);
        Assert.Contains("\"é", System.Text.Encoding.UTF8.GetString(answered), StringComparison.Ordinal);
        AssertValid("WorksheetQueryAnswered", ApiConsumer.QueryAnswered(query, new WorksheetOutcome(null, new WorksheetFailure("QUERY_ERROR", "division by zero", new WorksheetPositionInfo(7, 1, 8)), 3), Now));
        AssertValid("WorksheetQueryAnswered", ApiConsumer.QueryAnswered(query, new WorksheetOutcome(null, new WorksheetFailure("WORKSHEET_CAPACITY", "busy"), 0), Now));

        foreach (var (type, name) in new[] { ("WorksheetQueryCancelRequested", "WorksheetQueryCancelRequested"), ("WorksheetSessionEndRequested", "WorksheetSessionEndRequested") })
        {
            var node = new JsonObject
            {
                ["eventId"] = Guid.CreateVersion7().ToString(),
                ["eventType"] = name,
                ["eventVersion"] = 1,
                ["occurredAt"] = Now.ToString("O"),
                ["correlationId"] = "corr-1",
                ["projectId"] = Job.ProjectId.ToString(),
                ["idempotencyKey"] = $"{Job.RunId}:{name}",
                ["sessionId"] = Job.RunId.ToString(),
            };
            if (type == "WorksheetQueryCancelRequested")
            {
                node["queryId"] = Job.RunId.ToString();
            }
            else
            {
                node["reason"] = "closed";
            }

            Assert.True(MessageSchemas.IsValid(type, JsonSerializer.SerializeToElement(node)), type);
        }

        var tooLong = JsonSerializer.SerializeToNode(query)!.AsObject();
        tooLong["sql"] = new string('x', 102_401);
        Assert.False(MessageSchemas.IsValid("WorksheetQueryRequested", JsonSerializer.SerializeToElement(tooLong)));
    }
}

/// <summary>Locates the repository root (the directory with compose.yaml).</summary>
public static class RepoPaths
{
    public static string Root { get; } = Find();

    private static string Find()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            if (File.Exists(Path.Combine(dir.FullName, "compose.yaml")))
            {
                return dir.FullName;
            }
        }

        throw new InvalidOperationException("Repository root (compose.yaml) not found.");
    }
}
