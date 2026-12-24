using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Npgsql;
using ProjectService.IntegrationTests.Support;

namespace ProjectService.IntegrationTests;

/// <summary>
/// T055, T067, T081 (FR-011 – FR-031, FR-040, SC-009; contracts/api.md §4) against the real
/// database through the HTTP API. Each test uses fresh users, so the shared database needs no
/// cleanup.
/// </summary>
public sealed class ProjectEndpointsTests : IDisposable
{
    private static readonly string Fixtures = Path.Combine(RepoPaths.Root, "packages", "contracts", "fixtures", "canonical-schema", "v1");
    private static readonly string Minimal = File.ReadAllText(Path.Combine(Fixtures, "valid", "minimal.json"));
    private readonly ServiceFactory _factory;
    private readonly PostgresFixture _database;
    private readonly HttpClient _ana;
    private readonly HttpClient _ben;

    public ProjectEndpointsTests(PostgresFixture database)
    {
        _database = database;
        _factory = new ServiceFactory().UseDatabase(database);
        _ana = _factory.CreateTrustedClient(Guid.CreateVersion7());
        _ben = _factory.CreateTrustedClient(Guid.CreateVersion7());
    }

    public void Dispose()
    {
        _ana.Dispose();
        _ben.Dispose();
        _factory.Dispose();
    }

    private static StringContent Document(string text) => new(text, Encoding.UTF8, "application/json");

    /// <summary>The minimal model with another table name, so its hash differs.</summary>
    private static string Variant(string name) => Minimal.Replace("\"customer\"", $"\"{name}\"", StringComparison.Ordinal);

    private static async Task<JsonElement> Json(HttpResponseMessage response) => await response.Content.ReadFromJsonAsync<JsonElement>();

    private static async Task<string?> Code(HttpResponseMessage response) =>
        (await Json(response)).TryGetProperty("code", out var code) ? code.GetString() : null;

    private static async Task<string> CreateAsync(HttpClient client, string name = "Shop", string? document = null, string kind = "create")
    {
        var response = await client.PostAsync(new Uri($"/api/v1/projects?name={Uri.EscapeDataString(name)}&kind={kind}", UriKind.Relative), Document(document ?? Minimal));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await Json(response)).GetProperty("id").GetString()!;
    }

    private static Task<HttpResponseMessage> SaveAsync(HttpClient client, string id, int baseRevision, string document, string kind = "manual") =>
        client.PostAsync(new Uri($"/api/v1/projects/{id}/revisions?baseRevision={baseRevision}&kind={kind}", UriKind.Relative), Document(document));

    private static Task<HttpResponseMessage> PatchAsync(HttpClient client, string id, object body) =>
        client.PatchAsync(new Uri($"/api/v1/projects/{id}", UriKind.Relative), JsonContent.Create(body));

    private static Task<HttpResponseMessage> RestoreAsync(HttpClient client, string id, int number, int baseRevision) =>
        client.PostAsync(new Uri($"/api/v1/projects/{id}/revisions/{number}/restore", UriKind.Relative), JsonContent.Create(new { baseRevision }));

    private static async Task<JsonElement> GetProjectAsync(HttpClient client, string id) =>
        await Json(await client.GetAsync(new Uri($"/api/v1/projects/{id}", UriKind.Relative)));

    private static async Task<List<string?>> NamesAsync(HttpClient client, bool archived = false) =>
        (await Json(await client.GetAsync(new Uri($"/api/v1/projects{(archived ? "?archived=true" : string.Empty)}", UriKind.Relative))))
            .GetProperty("projects").EnumerateArray().Select(p => p.GetProperty("name").GetString()).ToList();

    // ---- US2: create, list, get, rename, archive, duplicate, documents -------------------------

    [Fact]
    public async Task Create_StoresRevisionOne_WithItsKind()
    {
        var id = await CreateAsync(_ana, "  Shop  ", kind: "import");
        var project = await GetProjectAsync(_ana, id);
        Assert.Equal("Shop", project.GetProperty("name").GetString());
        Assert.Equal(1, project.GetProperty("latestRevision").GetInt32());
        var revisions = await Json(await _ana.GetAsync(new Uri($"/api/v1/projects/{id}/revisions", UriKind.Relative)));
        Assert.Equal("import", Assert.Single(revisions.GetProperty("revisions").EnumerateArray()).GetProperty("kind").GetString());
    }

    [Theory]
    [InlineData("", "create", "NAME_INVALID")]
    [InlineData("Shop", "manual", "VALIDATION_FAILED")]
    public async Task Create_RefusesInvalidRequests(string name, string kind, string code)
    {
        var response = await _ana.PostAsync(new Uri($"/api/v1/projects?name={name}&kind={kind}", UriKind.Relative), Document(Minimal));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Equal(code, await Code(response));
    }

    [Fact]
    public async Task Create_RefusesBadDocuments_AndStoresNothing()
    {
        var refused = await _ana.PostAsync(new Uri("/api/v1/projects?name=Bad&kind=import", UriKind.Relative), Document("{\"formatVersion\":2}"));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, refused.StatusCode);
        var body = await Json(refused);
        Assert.Equal("DOCUMENT_REFUSED", body.GetProperty("code").GetString());
        Assert.Equal("UNSUPPORTED_FORMAT_VERSION", body.GetProperty("reason").GetString());

        using var huge = new ByteArrayContent(new byte[(10 * 1024 * 1024) + 1]);
        huge.Headers.ContentType = new("application/json");
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await _ana.PostAsync(new Uri("/api/v1/projects?name=Big&kind=import", UriKind.Relative), huge)).StatusCode);
        Assert.Empty(await NamesAsync(_ana));
    }

    [Fact]
    public async Task List_IsNewestFirst_PerView_AndOnlyTheCallersProjects()
    {
        var older = await CreateAsync(_ana, "Older");
        await CreateAsync(_ana, "Newer");
        await CreateAsync(_ben, "Bens");
        Assert.Equal(["Newer", "Older"], await NamesAsync(_ana));
        await PatchAsync(_ana, older, new { archived = true });
        Assert.Equal(["Newer"], await NamesAsync(_ana));
        Assert.Equal(["Older"], await NamesAsync(_ana, archived: true));
        Assert.Equal(["Bens"], await NamesAsync(_ben));
    }

    [Fact]
    public async Task Rename_ChangesNameAndLastModified_NotTheRevision()
    {
        var id = await CreateAsync(_ana);
        var before = await GetProjectAsync(_ana, id);
        await Task.Delay(20);
        var renamed = await Json(await PatchAsync(_ana, id, new { name = " Store " }));
        Assert.Equal("Store", renamed.GetProperty("name").GetString());
        Assert.Equal(1, renamed.GetProperty("latestRevision").GetInt32());
        Assert.True(renamed.GetProperty("updatedAt").GetDateTimeOffset() > before.GetProperty("updatedAt").GetDateTimeOffset());
        var invalid = await PatchAsync(_ana, id, new { name = "" });
        Assert.Equal((HttpStatusCode.UnprocessableEntity, "NAME_INVALID"), (invalid.StatusCode, await Code(invalid)));
    }

    [Fact]
    public async Task ArchiveAndRestoreToList_KeepLastModified()
    {
        var id = await CreateAsync(_ana);
        var before = (await GetProjectAsync(_ana, id)).GetProperty("updatedAt").GetDateTimeOffset();
        var archived = await Json(await PatchAsync(_ana, id, new { archived = true }));
        Assert.True(archived.GetProperty("archived").GetBoolean());
        var restored = await Json(await PatchAsync(_ana, id, new { archived = false }));
        Assert.False(restored.GetProperty("archived").GetBoolean());
        Assert.Equal(before, restored.GetProperty("updatedAt").GetDateTimeOffset());
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("{\"other\":1}")]
    [InlineData("{\"archived\":\"yes\"}")]
    [InlineData("[]")]
    public async Task Patch_RefusesBadBodies(string json)
    {
        var id = await CreateAsync(_ana);
        var response = await _ana.PatchAsync(new Uri($"/api/v1/projects/{id}", UriKind.Relative), Document(json));
        Assert.Equal((HttpStatusCode.UnprocessableEntity, "VALIDATION_FAILED"), (response.StatusCode, await Code(response)));
    }

    [Fact]
    public async Task Duplicate_CopiesTheLatestDocument_AlsoFromAnArchivedProject()
    {
        var id = await CreateAsync(_ana, "Shop");
        await SaveAsync(_ana, id, 1, Variant("second"));
        await PatchAsync(_ana, id, new { archived = true });
        var response = await _ana.PostAsync(new Uri($"/api/v1/projects/{id}/duplicate", UriKind.Relative), JsonContent.Create(new { }));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var copy = await Json(response);
        Assert.Equal("Shop (copy)", copy.GetProperty("name").GetString());
        Assert.False(copy.GetProperty("archived").GetBoolean());
        var copyId = copy.GetProperty("id").GetString();
        var document = await _ana.GetStringAsync(new Uri($"/api/v1/projects/{copyId}/revisions/1/document", UriKind.Relative));
        Assert.Contains("\"second\"", document, StringComparison.Ordinal);
        var kind = (await Json(await _ana.GetAsync(new Uri($"/api/v1/projects/{copyId}/revisions", UriKind.Relative)))).GetProperty("revisions")[0].GetProperty("kind").GetString();
        Assert.Equal("duplicate", kind);
    }

    public static TheoryData<string> ValidFixtures() =>
        new(Directory.EnumerateFiles(Path.Combine(Fixtures, "valid")).Select(Path.GetFileName).Order(StringComparer.Ordinal)!);

    [Theory]
    [MemberData(nameof(ValidFixtures))]
    public async Task Documents_AreStoredAndReturnedByteForByte(string fixture)
    {
        var bytes = await File.ReadAllBytesAsync(Path.Combine(Fixtures, "valid", fixture));
        using var content = new ByteArrayContent(bytes);
        content.Headers.ContentType = new("application/json");
        var created = await _ana.PostAsync(new Uri("/api/v1/projects?name=Fixture&kind=import", UriKind.Relative), content);
        var id = (await Json(created)).GetProperty("id").GetString();
        var returned = await _ana.GetByteArrayAsync(new Uri($"/api/v1/projects/{id}/revisions/1/document", UriKind.Relative));
        Assert.Equal(bytes, returned);
    }

    [Fact]
    public async Task UnknownRevision_IsRevisionNotFound()
    {
        var id = await CreateAsync(_ana);
        var response = await _ana.GetAsync(new Uri($"/api/v1/projects/{id}/revisions/7/document", UriKind.Relative));
        Assert.Equal((HttpStatusCode.NotFound, "REVISION_NOT_FOUND"), (response.StatusCode, await Code(response)));
    }

    // ---- US5: other owners' projects are answered like unknown ones ------------------------------

    [Fact]
    public async Task AnotherOwnersProject_IsAnsweredLikeAnUnknownOne_ForEveryOperation()
    {
        var id = await CreateAsync(_ana);
        foreach (var target in new[] { id, Guid.CreateVersion7().ToString(), "not-a-uuid" })
        {
            var responses = new[]
            {
                await _ben.GetAsync(new Uri($"/api/v1/projects/{target}", UriKind.Relative)),
                await PatchAsync(_ben, target, new { name = "Taken" }),
                await PatchAsync(_ben, target, new { archived = true }),
                await _ben.PostAsync(new Uri($"/api/v1/projects/{target}/duplicate", UriKind.Relative), JsonContent.Create(new { })),
                await _ben.GetAsync(new Uri($"/api/v1/projects/{target}/revisions", UriKind.Relative)),
                await _ben.GetAsync(new Uri($"/api/v1/projects/{target}/revisions/1/document", UriKind.Relative)),
                await SaveAsync(_ben, target, 1, Variant("stolen")),
                // A refused document still says "not found" first (check order, api.md §4).
                await SaveAsync(_ben, target, 1, "not json"),
                await RestoreAsync(_ben, target, 1, 1),
            };
            foreach (var response in responses)
            {
                Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
                var body = await Json(response);
                Assert.Equal("PROJECT_NOT_FOUND", body.GetProperty("code").GetString());
                Assert.Equal(["code", "correlationId", "message"], body.EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal));
            }
        }

        var project = await GetProjectAsync(_ana, id);
        Assert.Equal("Shop", project.GetProperty("name").GetString());
        Assert.Equal(1, project.GetProperty("latestRevision").GetInt32());
        Assert.False(project.GetProperty("archived").GetBoolean());
        Assert.Empty(await NamesAsync(_ben));
        Assert.Contains("\"msg\":\"project_access_refused\"", _factory.Logs.ToString(), StringComparison.Ordinal);
    }

    // ---- US3: saving ---------------------------------------------------------------------------

    [Fact]
    public async Task Save_StoresTheNextRevision_ForManualAndAutosave()
    {
        var id = await CreateAsync(_ana);
        var manual = await SaveAsync(_ana, id, 1, Variant("v2"));
        Assert.Equal(HttpStatusCode.Created, manual.StatusCode);
        var body = await Json(manual);
        Assert.False(body.GetProperty("unchanged").GetBoolean());
        Assert.Equal(2, body.GetProperty("revision").GetProperty("number").GetInt32());
        Assert.Equal(2, body.GetProperty("project").GetProperty("latestRevision").GetInt32());
        var autosave = await Json(await SaveAsync(_ana, id, 2, Variant("v3"), "autosave"));
        Assert.Equal("autosave", autosave.GetProperty("revision").GetProperty("kind").GetString());
    }

    [Fact]
    public async Task Save_WithAStaleBase_IsAConflict_AndChangesNothing()
    {
        var id = await CreateAsync(_ana);
        await SaveAsync(_ana, id, 1, Variant("v2"));
        var stale = await SaveAsync(_ana, id, 1, Variant("other"));
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        var body = await Json(stale);
        Assert.Equal("REVISION_CONFLICT", body.GetProperty("code").GetString());
        Assert.Equal(2, body.GetProperty("latestRevision").GetInt32());
        Assert.Equal(2, (await GetProjectAsync(_ana, id)).GetProperty("latestRevision").GetInt32());
        Assert.Contains("\"v2\"", await _ana.GetStringAsync(new Uri($"/api/v1/projects/{id}/revisions/2/document", UriKind.Relative)), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Save_OfAnIdenticalDocument_StoresNothing()
    {
        var id = await CreateAsync(_ana);
        var same = await SaveAsync(_ana, id, 1, Minimal, "autosave");
        Assert.Equal(HttpStatusCode.OK, same.StatusCode);
        var body = await Json(same);
        Assert.True(body.GetProperty("unchanged").GetBoolean());
        Assert.False(body.TryGetProperty("revision", out _));
        Assert.Equal(1, (await GetProjectAsync(_ana, id)).GetProperty("latestRevision").GetInt32());
    }

    [Fact]
    public async Task Save_OnAnArchivedProject_IsRefused()
    {
        var id = await CreateAsync(_ana);
        await PatchAsync(_ana, id, new { archived = true });
        var response = await SaveAsync(_ana, id, 1, Variant("v2"));
        Assert.Equal((HttpStatusCode.Conflict, "PROJECT_ARCHIVED"), (response.StatusCode, await Code(response)));
    }

    [Fact]
    public async Task Save_OfARefusedDocument_StoresNothing()
    {
        var id = await CreateAsync(_ana);
        var refused = await SaveAsync(_ana, id, 1, "{\"formatVersion\":1}");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, refused.StatusCode);
        var body = await Json(refused);
        Assert.Equal(("DOCUMENT_REFUSED", "SCHEMA_VIOLATION"), (body.GetProperty("code").GetString(), body.GetProperty("reason").GetString()));
        Assert.StartsWith("/", body.GetProperty("path").GetString(), StringComparison.Ordinal);
        Assert.Equal(1, (await GetProjectAsync(_ana, id)).GetProperty("latestRevision").GetInt32());
    }

    [Fact]
    public async Task Save_RemovesOneBom_OtherwiseByteForByte()
    {
        var id = await CreateAsync(_ana);
        var text = Variant("bom");
        using var content = new ByteArrayContent([0xEF, 0xBB, 0xBF, .. Encoding.UTF8.GetBytes(text)]);
        content.Headers.ContentType = new("application/json");
        await _ana.PostAsync(new Uri($"/api/v1/projects/{id}/revisions?baseRevision=1&kind=manual", UriKind.Relative), content);
        Assert.Equal(Encoding.UTF8.GetBytes(text), await _ana.GetByteArrayAsync(new Uri($"/api/v1/projects/{id}/revisions/2/document", UriKind.Relative)));
    }

    [Fact]
    public async Task FiftyParallelSavesOnOneBase_StoreExactlyOneRevision()
    {
        var id = await CreateAsync(_ana);
        var saves = Enumerable.Range(0, 50).Select(i => SaveAsync(_ana, id, 1, Variant($"parallel{i}"))).ToList();
        var statuses = (await Task.WhenAll(saves)).Select(r => r.StatusCode).ToList();
        Assert.Equal(1, statuses.Count(s => s == HttpStatusCode.Created));
        Assert.Equal(49, statuses.Count(s => s == HttpStatusCode.Conflict));
        Assert.Equal(2, (await GetProjectAsync(_ana, id)).GetProperty("latestRevision").GetInt32());
    }

    // ---- US4: revisions ------------------------------------------------------------------------

    [Fact]
    public async Task Revisions_ArePagedNewestFirst()
    {
        var id = await CreateAsync(_ana);
        for (var n = 1; n < 55; n++)
        {
            Assert.Equal(HttpStatusCode.Created, (await SaveAsync(_ana, id, n, Variant($"r{n}"), "autosave")).StatusCode);
        }

        var first = await Json(await _ana.GetAsync(new Uri($"/api/v1/projects/{id}/revisions", UriKind.Relative)));
        var numbers = first.GetProperty("revisions").EnumerateArray().Select(r => r.GetProperty("number").GetInt32()).ToList();
        Assert.Equal(50, numbers.Count);
        Assert.Equal(55, numbers[0]);
        Assert.Equal(6, first.GetProperty("nextBefore").GetInt32());
        var second = await Json(await _ana.GetAsync(new Uri($"/api/v1/projects/{id}/revisions?before=6", UriKind.Relative)));
        Assert.Equal([5, 4, 3, 2, 1], second.GetProperty("revisions").EnumerateArray().Select(r => r.GetProperty("number").GetInt32()));
        Assert.False(second.TryGetProperty("nextBefore", out _));
    }

    [Fact]
    public async Task Restore_AddsARevision_AndNeverChangesHistory()
    {
        var id = await CreateAsync(_ana);
        await SaveAsync(_ana, id, 1, Variant("v2"));
        await SaveAsync(_ana, id, 2, Variant("v3"));
        var before = await HistoryAsync(id);

        var restored = await RestoreAsync(_ana, id, 1, 3);
        Assert.Equal(HttpStatusCode.Created, restored.StatusCode);
        var revision = (await Json(restored)).GetProperty("revision");
        Assert.Equal((4, "restore", 1), (revision.GetProperty("number").GetInt32(), revision.GetProperty("kind").GetString(), revision.GetProperty("restoredFrom").GetInt32()));
        Assert.Equal(Minimal, await _ana.GetStringAsync(new Uri($"/api/v1/projects/{id}/revisions/4/document", UriKind.Relative)));

        // Restoring the latest revision is allowed and adds an identical one.
        Assert.Equal(HttpStatusCode.Created, (await RestoreAsync(_ana, id, 4, 4)).StatusCode);

        var after = await HistoryAsync(id);
        Assert.Equal(before, after.Take(before.Count));
        Assert.Equal(5, after.Count);
    }

    [Fact]
    public async Task Restore_Refusals()
    {
        var id = await CreateAsync(_ana);
        await SaveAsync(_ana, id, 1, Variant("v2"));
        Assert.Equal("REVISION_CONFLICT", await Code(await RestoreAsync(_ana, id, 1, 1)));
        Assert.Equal("REVISION_NOT_FOUND", await Code(await RestoreAsync(_ana, id, 9, 2)));
        await PatchAsync(_ana, id, new { archived = true });
        Assert.Equal("PROJECT_ARCHIVED", await Code(await RestoreAsync(_ana, id, 1, 2)));
    }

    [Fact]
    public async Task Delete_RemovesTheProjectAndAllItsRevisions_OwnerOnly()
    {
        var id = await CreateAsync(_ana);
        Assert.Equal(HttpStatusCode.Created, (await SaveAsync(_ana, id, 1, Variant("client"))).StatusCode);
        var other = await CreateAsync(_ana, "Keep");

        // Ben: 404 PROJECT_NOT_FOUND, as for an unknown ID; nothing is deleted.
        var refused = await _ben.DeleteAsync(new Uri($"/api/v1/projects/{id}", UriKind.Relative));
        Assert.Equal((HttpStatusCode.NotFound, "PROJECT_NOT_FOUND"), (refused.StatusCode, await Code(refused)));
        Assert.Equal(2, (await HistoryAsync(id)).Count);

        var deleted = await _ana.DeleteAsync(new Uri($"/api/v1/projects/{id}", UriKind.Relative));
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        Assert.Empty(await HistoryAsync(id));
        Assert.Equal(HttpStatusCode.NotFound, (await _ana.GetAsync(new Uri($"/api/v1/projects/{id}", UriKind.Relative))).StatusCode);
        Assert.Equal(["Keep"], await NamesAsync(_ana));
        Assert.Single(await HistoryAsync(other));
    }

    [Fact]
    public async Task Overview_CountsTablesRowsRevisionsAndSize_OfTheCallersProjects()
    {
        var withRows = File.ReadAllText(Path.Combine(Fixtures, "valid", "data-basic.json"));
        var id = await CreateAsync(_ana, "Data", withRows, "import");
        await CreateAsync(_ben, "Other");

        var overview = (await Json(await _ana.GetAsync(new Uri("/api/v1/projects/overview", UriKind.Relative))))
            .GetProperty("projects").EnumerateArray().ToList();
        var entry = Assert.Single(overview);
        Assert.Equal(id, entry.GetProperty("id").GetString());
        using var model = JsonDocument.Parse(withRows);
        var tables = model.RootElement.GetProperty("schema").GetProperty("tables").GetArrayLength();
        var rows = model.RootElement.GetProperty("data").GetProperty("tables").EnumerateObject().Sum(t => t.Value.GetProperty("rows").GetArrayLength());
        Assert.Equal(tables, entry.GetProperty("tables").GetInt32());
        Assert.Equal(rows, entry.GetProperty("rows").GetInt32());
        Assert.Equal(1, entry.GetProperty("revisions").GetInt32());
        Assert.True(entry.GetProperty("storageBytes").GetInt64() > 0);
    }

    /// <summary>Every revision's number, kind and hash, read directly as the app role.</summary>
    private async Task<List<string>> HistoryAsync(string id)
    {
        await using var connection = new NpgsqlConnection(_database.App.ConnectionString());
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT number, kind, encode(content_hash, 'hex') FROM revisions WHERE project_id = @id ORDER BY number", connection);
        command.Parameters.AddWithValue("id", Guid.Parse(id));
        await using var reader = await command.ExecuteReaderAsync();
        var rows = new List<string>();
        while (await reader.ReadAsync())
        {
            rows.Add($"{reader.GetInt32(0)} {reader.GetString(1)} {reader.GetString(2)}");
        }

        return rows;
    }
}

/// <summary>
/// T067: the server budget for saving the 100-table perf fixture (≤ 300 ms, median of 10). Runs
/// alone (no parallel test classes), so the timing measures the service, not the test machine's load.
/// </summary>
[Collection(nameof(SerialTests))]
public sealed class SaveBudgetTests(PostgresFixture database) : IDisposable
{
    private static readonly string Fixtures = Path.Combine(RepoPaths.Root, "packages", "contracts", "fixtures", "canonical-schema", "v1");
    private readonly ServiceFactory _factory = new ServiceFactory().UseDatabase(database);

    public void Dispose() => _factory.Dispose();

    [Fact]
    public async Task Save_OfThePerfFixture_StaysWithinTheServerBudget()
    {
        using var client = _factory.CreateTrustedClient(Guid.CreateVersion7());
        var perf = Directory.EnumerateFiles(Path.Combine(Fixtures, "perf")).Single();
        var text = await File.ReadAllTextAsync(perf);
        var created = await client.PostAsync(new Uri("/api/v1/projects?name=Perf&kind=import", UriKind.Relative), new StringContent(text, Encoding.UTF8, "application/json"));
        var id = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString();
        var times = new List<double>();
        for (var i = 0; i < 11; i++)
        {
            // A different document each time: change the viewport zoom.
            var changed = text.Replace("\"zoomPercent\": 100", $"\"zoomPercent\": {100 + i + 1}", StringComparison.Ordinal);
            var started = Stopwatch.GetTimestamp();
            var response = await client.PostAsync(new Uri($"/api/v1/projects/{id}/revisions?baseRevision={i + 1}&kind=manual", UriKind.Relative), new StringContent(changed, Encoding.UTF8, "application/json"));
            var elapsed = Stopwatch.GetElapsedTime(started).TotalMilliseconds;
            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            // The first save warms up the schema evaluator and the connection pool.
            if (i > 0)
            {
                times.Add(elapsed);
            }
        }

        var median = times.Order().ElementAt(times.Count / 2);
        TestContext.Current.SendDiagnosticMessage($"perf fixture save median {median:F0} ms");
        Assert.True(median <= 300, $"median save {median:F0} ms");
    }
}

[CollectionDefinition(nameof(SerialTests), DisableParallelization = true)]
public sealed class SerialTests;
