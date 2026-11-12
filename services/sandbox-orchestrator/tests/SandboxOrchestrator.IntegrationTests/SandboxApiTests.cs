using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using SandboxOrchestrator.Api.Hosting;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.IntegrationTests.Support;

namespace SandboxOrchestrator.IntegrationTests;

/// <summary>
/// T025 (frame), T027 (tokens), T035 (request), T036 (events), T051 (request fuzzing) and T052
/// (cross-user) against real RabbitMQ and Redis configured as in the stack (contracts/api.md;
/// FR-001 – FR-005, FR-020 – FR-025, FR-042, SC-004, SC-005).
/// </summary>
[Collection(nameof(BrokerTests))]
public sealed class SandboxApiTests : IAsyncLifetime
{
    private readonly BrokerFixture _broker;
    private readonly ServiceFactory _factory;
    private readonly Guid _ana = Guid.CreateVersion7();
    private readonly Guid _ben = Guid.CreateVersion7();
    private readonly Guid _project = Guid.CreateVersion7();

    public SandboxApiTests(BrokerFixture broker)
    {
        _broker = broker;
        _factory = new ServiceFactory(broker);
        _factory.Projects.Projects[_project] = new ProjectInfo(_project, Archived: false, LatestRevision: 3);
        _factory.Projects.Documents[(_project, 3)] = "{\"formatVersion\":1}"u8.ToArray();
        _factory.Projects.Documents[(_project, 1)] = "{\"formatVersion\":1,\"r\":1}"u8.ToArray();
        _factory.Projects.Owners[_project] = _ana;
        _factory.Projects.UserOfToken = SubjectOf;
    }

    public async ValueTask InitializeAsync() => await Jobs.DrainAsync(_broker);

    public ValueTask DisposeAsync()
    {
        _factory.Dispose();
        return ValueTask.CompletedTask;
    }

    private static Guid? SubjectOf(string token)
    {
        var payload = token.Split('.')[1];
        var json = Encoding.UTF8.GetString(Convert.FromBase64String(payload.Replace('-', '+').Replace('_', '/').PadRight(payload.Length + ((4 - (payload.Length % 4)) % 4), '=')));
        return Guid.TryParse(JsonDocument.Parse(json).RootElement.GetProperty("sub").GetString(), out var sub) ? sub : null;
    }

    private string Runs => $"/api/v1/projects/{_project}/sandbox-runs";

    private static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");

    private async Task<JsonElement> RequestRunAsync(HttpClient client, string body = "{}")
    {
        var response = await client.PostAsync(new Uri(Runs, UriKind.Relative), Json(body));
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    // ---- T025 frame ------------------------------------------------------------------------------

    [Fact]
    public async Task Health_LiveAndReady_WithItsLimits()
    {
        using var client = _factory.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync(new Uri("/health/live", UriKind.Relative))).StatusCode);
        var ready = await client.GetAsync(new Uri("/health/ready", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, ready.StatusCode);
        var limits = (await ready.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("limits");
        Assert.Equal(20, limits.GetProperty("runsPerHour").GetInt32());
    }

    [Fact]
    public async Task WithoutTheServiceCredential_Or_WithoutAUserToken_Is401()
    {
        using var bare = _factory.CreateClient();
        var none = await bare.GetAsync(new Uri(Runs, UriKind.Relative));
        Assert.Equal(HttpStatusCode.Unauthorized, none.StatusCode);
        Assert.Equal("SERVICE_UNAUTHORIZED", (await none.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());

        using var service = _factory.CreateClient();
        service.DefaultRequestHeaders.Add(ServiceCredential.HeaderName, _factory.GatewayToken);
        var noUser = await service.GetAsync(new Uri(Runs, UriKind.Relative));
        Assert.Equal(HttpStatusCode.Unauthorized, noUser.StatusCode);
        Assert.Equal("NOT_SIGNED_IN", (await noUser.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
    }

    [Fact]
    public void Start_WritesTheGatewaysToken()
    {
        Assert.Matches("^[A-Za-z0-9_-]{43}$", _factory.GatewayToken);
    }

    [Fact]
    public void Start_OutsideLocalMode_IsRefused()
    {
        using var factory = new ServiceFactory(_broker);
        factory.Settings["SF_SANDBOX_MODE"] = "production";
        var error = Assert.ThrowsAny<Exception>(() => factory.CreateClient());
        Assert.Contains("SF_SANDBOX_MODE must be 'local'", error.ToString(), StringComparison.Ordinal);
    }

    // ---- T027 tokens -----------------------------------------------------------------------------

    [Fact]
    public async Task ForgedOrExpiredTokens_AreRefused()
    {
        foreach (var (token, code) in new[]
        {
            (_factory.Keys.Hs256Token(_ana), "NOT_SIGNED_IN"),
            (_factory.Keys.Token(_ana, audience: "someone-else"), "NOT_SIGNED_IN"),
            (_factory.Keys.Token(_ana, issuer: "someone-else"), "NOT_SIGNED_IN"),
            (_factory.Keys.Token(_ana, issuedAt: DateTimeOffset.UtcNow.AddHours(-2)), "TOKEN_EXPIRED"),
            (new TestKeys("kid-unknown").Token(_ana), "NOT_SIGNED_IN"),
            ("eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.", "NOT_SIGNED_IN"),
        })
        {
            using var client = _factory.CreateClient();
            client.DefaultRequestHeaders.Add(ServiceCredential.HeaderName, _factory.GatewayToken);
            client.DefaultRequestHeaders.Authorization = new("Bearer", token);
            var response = await client.GetAsync(new Uri(Runs, UriKind.Relative));
            Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
            Assert.Equal(code, (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        }
    }

    // ---- T035 requesting a run -------------------------------------------------------------------

    [Fact]
    public async Task Request_Queues_TheEnginesScript_AsTheOrchestrator()
    {
        using var client = _factory.CreateTrustedClient(_ana);
        var response = await client.PostAsync(new Uri(Runs, UriKind.Relative), Json("{}"));
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        var run = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("queued", run.GetProperty("status").GetString());
        Assert.Equal(3, run.GetProperty("revision").GetInt32());
        Assert.Equal($"{Runs}/{run.GetProperty("id").GetString()}", response.Headers.Location!.ToString());
        Assert.Equal("no-store", response.Headers.CacheControl!.ToString());
        Assert.Equal(_factory.Keys.Token(_ana)[..10], _factory.Projects.LastToken![..10]);

        var (message, body) = Assert.Single(await Jobs.DrainAsync(_broker));
        Assert.Equal("orchestrator", message.BasicProperties.UserId);
        var job = JsonDocument.Parse(body).RootElement;
        var script = _factory.Engine.Answer.Sql!;
        Assert.Equal(script, job.GetProperty("script").GetString());
        Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(script))), job.GetProperty("scriptSha256").GetString());
        Assert.Equal(run.GetProperty("id").GetString(), job.GetProperty("runId").GetString());
        Assert.Equal(30, job.GetProperty("limits").GetProperty("timeSeconds").GetInt32());
        Assert.Equal($"{job.GetProperty("runId").GetString()}:RunRequested", job.GetProperty("idempotencyKey").GetString());
    }

    [Fact]
    public async Task Request_ASpecificRevision_UsesIt()
    {
        using var client = _factory.CreateTrustedClient(_ana);
        var run = await RequestRunAsync(client, "{\"revision\":1}");
        Assert.Equal(1, run.GetProperty("revision").GetInt32());
    }

    [Theory]
    [InlineData("{\"revision\":9}", HttpStatusCode.NotFound, "REVISION_NOT_FOUND")]
    public async Task Request_UnknownRevision_IsRefused(string body, HttpStatusCode status, string code)
    {
        using var client = _factory.CreateTrustedClient(_ana);
        var response = await client.PostAsync(new Uri(Runs, UriKind.Relative), Json(body));
        Assert.Equal(status, response.StatusCode);
        Assert.Equal(code, (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        Assert.Empty(await Jobs.DrainAsync(_broker));
    }

    [Fact]
    public async Task Request_ArchivedProject_Is409()
    {
        _factory.Projects.Projects[_project] = new ProjectInfo(_project, Archived: true, LatestRevision: 3);
        using var client = _factory.CreateTrustedClient(_ana);
        var response = await client.PostAsync(new Uri(Runs, UriKind.Relative), Json("{}"));
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal("PROJECT_ARCHIVED", (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        Assert.Empty(await Jobs.DrainAsync(_broker));
    }

    [Fact]
    public async Task Request_ModelWithErrors_Is422WithTheEnginesIssues()
    {
        _factory.Engine.Answer = Generation.Failed(GenerationOutcome.ModelInvalid, "[{\"code\":\"SF-V001\",\"severity\":\"error\",\"targetKind\":\"table\",\"targetId\":\"t\",\"tableId\":null,\"message\":\"Bad.\"}]");
        using var client = _factory.CreateTrustedClient(_ana);
        var response = await client.PostAsync(new Uri(Runs, UriKind.Relative), Json("{}"));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("MODEL_INVALID", body.GetProperty("code").GetString());
        Assert.Equal("SF-V001", body.GetProperty("issues")[0].GetProperty("code").GetString());
        Assert.Empty(await Jobs.DrainAsync(_broker));
    }

    [Fact]
    public async Task Request_UpstreamUnavailable_Is503SandboxUnavailable()
    {
        _factory.Projects.Unavailable = true;
        using var client = _factory.CreateTrustedClient(_ana);
        var response = await client.PostAsync(new Uri(Runs, UriKind.Relative), Json("{}"));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal("SANDBOX_UNAVAILABLE", (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
    }

    // ---- T036 worker events ----------------------------------------------------------------------

    [Fact]
    public async Task Events_UpdateTheRun_AndTheResultAndScriptAreServed()
    {
        using var client = _factory.CreateTrustedClient(_ana);
        var run = await RequestRunAsync(client);
        var id = Guid.Parse(run.GetProperty("id").GetString()!);
        await Jobs.DrainAsync(_broker);
        var url = new Uri($"{Runs}/{id}", UriKind.Relative);

        await Jobs.PublishEventAsync(_broker, "RunStarted", Envelope(id, "RunStarted", new Dictionary<string, object?> { ["startedAt"] = DateTimeOffset.UtcNow }));
        await WaitForStatusAsync(client, url, "running");

        var log = new[] { new { at = DateTimeOffset.UtcNow, kind = "timeline", message = "Done near 10.0.0.9", detail = (string?)null, hint = (string?)null, sqlState = (string?)null, line = (int?)null, column = (int?)null } };
        var result = new { tables = new[] { new { schema = "public", name = "a", columns = new[] { new { name = "id", position = 1, type = "bigint", nullable = true, @default = (string?)null, identity = (string?)null } }, constraints = Array.Empty<object>(), indexes = Array.Empty<object>() } } };
        await Jobs.PublishEventAsync(_broker, "RunFinished", Envelope(id, "RunFinished", new Dictionary<string, object?>
        {
            ["status"] = "succeeded",
            ["failureCode"] = null,
            ["limitReached"] = null,
            ["finishedAt"] = DateTimeOffset.UtcNow,
            ["log"] = log,
            ["result"] = result,
        }));
        var detail = await WaitForStatusAsync(client, url, "succeeded");
        Assert.Equal("a", detail.GetProperty("result").GetProperty("tables")[0].GetProperty("name").GetString());
        // The orchestrator's second scan redacted what the worker missed (research R12).
        Assert.Equal("Done near [redacted]", detail.GetProperty("log")[0].GetProperty("message").GetString());

        var script = await client.GetStringAsync(new Uri($"{Runs}/{id}/script", UriKind.Relative));
        Assert.Equal(_factory.Engine.Answer.Sql, script);

        var first = await client.GetAsync(url);
        using var conditional = new HttpRequestMessage(HttpMethod.Get, url);
        conditional.Headers.TryAddWithoutValidation("If-None-Match", first.Headers.ETag!.ToString());
        Assert.Equal(HttpStatusCode.NotModified, (await client.SendAsync(conditional)).StatusCode);
    }

    [Fact]
    public async Task AnEventThatFailsItsSchema_ChangesNothing()
    {
        using var client = _factory.CreateTrustedClient(_ana);
        var run = await RequestRunAsync(client);
        var id = Guid.Parse(run.GetProperty("id").GetString()!);
        await Jobs.PublishEventAsync(_broker, "RunStarted", new { eventType = "RunStarted", runId = id, startedAt = DateTimeOffset.UtcNow });
        await Task.Delay(1500);
        var detail = await client.GetFromJsonAsync<JsonElement>(new Uri($"{Runs}/{id}", UriKind.Relative));
        Assert.Equal("queued", detail.GetProperty("status").GetString());
        Assert.Contains("sandbox_message_refused", _factory.Logs.ToString(), StringComparison.Ordinal);
    }

    // ---- T051 request fuzzing (SC-005) -----------------------------------------------------------

    [Theory]
    [InlineData("{\"sql\":\"DROP TABLE x\"}")]
    [InlineData("{\"script\":\"x\"}")]
    [InlineData("{\"document\":{}}")]
    [InlineData("{\"query\":\"x\"}")]
    [InlineData("{\"revision\":1,\"revision\":2}")]
    [InlineData("{\"revision\":\"1\"}")]
    [InlineData("{\"revision\":-1}")]
    [InlineData("{\"revision\":{\"sql\":\"x\"}}")]
    [InlineData("[\"DROP TABLE x\"]")]
    [InlineData("\"DROP TABLE x\"")]
    public async Task ABodyThatCarriesAnythingButARevision_Is422_AndNothingHappens(string body)
    {
        using var client = _factory.CreateTrustedClient(_ana);
        var response = await client.PostAsync(new Uri(Runs, UriKind.Relative), Json(body));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Equal("VALIDATION_FAILED", (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        Assert.Equal(0, _factory.Projects.Calls);
        Assert.Equal(0, _factory.Engine.Calls);
        Assert.Empty(await Jobs.DrainAsync(_broker));
    }

    [Fact]
    public async Task ABodyOver1KiB_Is413_AndAWrongContentType_Is415()
    {
        using var client = _factory.CreateTrustedClient(_ana);
        var big = await client.PostAsync(new Uri(Runs, UriKind.Relative), Json("{\"revision\":1," + new string(' ', 1100) + "}"));
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, big.StatusCode);
        var text = await client.PostAsync(new Uri(Runs, UriKind.Relative), new StringContent("DROP TABLE x", Encoding.UTF8, "text/plain"));
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, text.StatusCode);
        var query = await client.PostAsync(new Uri(Runs + "?sql=DROP%20TABLE%20x", UriKind.Relative), Json("{}"));
        Assert.Equal(HttpStatusCode.Accepted, query.StatusCode);
        var (_, job) = Assert.Single(await Jobs.DrainAsync(_broker));
        Assert.DoesNotContain("DROP TABLE x", job, StringComparison.Ordinal);
    }

    // ---- T052 cross-user (FR-002, SC-004) --------------------------------------------------------

    [Fact]
    public async Task AnotherUsersProjectAndRun_AnswerExactlyLikeUnknownOnes()
    {
        using var ana = _factory.CreateTrustedClient(_ana);
        var run = await RequestRunAsync(ana);
        var id = run.GetProperty("id").GetString();
        await Jobs.DrainAsync(_broker);
        using var ben = _factory.CreateTrustedClient(_ben);

        static async Task<string> Shape(HttpResponseMessage response)
        {
            var body = await response.Content.ReadFromJsonAsync<JsonElement>();
            return $"{(int)response.StatusCode} {body.GetProperty("code").GetString()} {body.GetProperty("message").GetString()}";
        }

        var other = Guid.CreateVersion7();
        foreach (var path in new[] { "", "/script" })
        {
            var mine = await Shape(await ben.GetAsync(new Uri($"{Runs}/{id}{path}", UriKind.Relative)));
            var random = await Shape(await ben.GetAsync(new Uri($"{Runs}/{other}{path}", UriKind.Relative)));
            var malformed = await Shape(await ben.GetAsync(new Uri($"{Runs}/not-a-uuid{path}", UriKind.Relative)));
            Assert.Equal("404 RUN_NOT_FOUND Run not found.", mine);
            Assert.Equal(mine, random);
            Assert.Equal(mine, malformed);
        }

        var list = await Shape(await ben.GetAsync(new Uri(Runs, UriKind.Relative)));
        var listUnknown = await Shape(await ben.GetAsync(new Uri($"/api/v1/projects/{other}/sandbox-runs", UriKind.Relative)));
        Assert.Equal("404 PROJECT_NOT_FOUND Project not found.", list);
        Assert.Equal(list, listUnknown);

        var request = await Shape(await ben.PostAsync(new Uri(Runs, UriKind.Relative), Json("{}")));
        Assert.Equal("404 PROJECT_NOT_FOUND Project not found.", request);
        Assert.Empty(await Jobs.DrainAsync(_broker));
        Assert.Contains("sandbox_access_refused", _factory.Logs.ToString(), StringComparison.Ordinal);

        var listed = await ana.GetFromJsonAsync<JsonElement>(new Uri(Runs, UriKind.Relative));
        Assert.Equal(id, listed.GetProperty("runs")[0].GetProperty("id").GetString());
    }

    // ---------------------------------------------------------------------------------------------

    private Dictionary<string, object?> Envelope(Guid runId, string type, Dictionary<string, object?> fields)
    {
        var message = new Dictionary<string, object?>
        {
            ["eventId"] = Guid.CreateVersion7(),
            ["eventType"] = type,
            ["eventVersion"] = 1,
            ["occurredAt"] = DateTimeOffset.UtcNow,
            ["correlationId"] = "test",
            ["projectId"] = _project,
            ["idempotencyKey"] = $"{runId}:{type}",
            ["runId"] = runId,
        };
        foreach (var (key, value) in fields)
        {
            message[key] = value;
        }

        return message;
    }

    private static async Task<JsonElement> WaitForStatusAsync(HttpClient client, Uri url, string status)
    {
        for (var attempt = 0; attempt < 50; attempt++)
        {
            var detail = await client.GetFromJsonAsync<JsonElement>(url);
            if (detail.GetProperty("status").GetString() == status)
            {
                return detail;
            }

            await Task.Delay(200);
        }

        throw new TimeoutException($"The run never became {status}.");
    }
}
