using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.IntegrationTests.Support;

namespace SandboxOrchestrator.ContractTests;

/// <summary>
/// T038, T051 (Constitution V.4): every response of the request, list, detail and script scenarios
/// matches packages/contracts/openapi/sandbox.v1.yaml: documented status, headers, media type and
/// body schema; refusals included.
/// </summary>
[Collection(nameof(BrokerTests))]
public sealed class SandboxApiContractTests : IAsyncLifetime
{
    private static readonly OpenApiContract Contract = OpenApiContract.Load(
        Path.Combine(RepoPaths.Root, "packages", "contracts", "openapi", "sandbox.v1.yaml"));

    private const string Collection = "/api/v1/projects/{projectId}/sandbox-runs";
    private const string Item = "/api/v1/projects/{projectId}/sandbox-runs/{runId}";
    private const string Script = "/api/v1/projects/{projectId}/sandbox-runs/{runId}/script";
    private const string Cancel = "/api/v1/projects/{projectId}/sandbox-runs/{runId}/cancel";

    private readonly BrokerFixture _broker;
    private readonly ServiceFactory _factory;
    private readonly Guid _ana = Guid.CreateVersion7();
    private readonly Guid _project = Guid.CreateVersion7();

    public SandboxApiContractTests(BrokerFixture broker)
    {
        _broker = broker;
        _factory = new ServiceFactory(broker);
        _factory.Projects.Projects[_project] = new ProjectInfo(_project, Archived: false, LatestRevision: 2);
        _factory.Projects.Documents[(_project, 2)] = "{\"formatVersion\":1}"u8.ToArray();
    }

    public async ValueTask InitializeAsync() => await Jobs.DrainAsync(_broker);

    public async ValueTask DisposeAsync()
    {
        await Jobs.DrainAsync(_broker);
        _factory.Dispose();
    }

    private string Runs => $"/api/v1/projects/{_project}/sandbox-runs";

    private static StringContent Json(string body, string type = "application/json") => new(body, Encoding.UTF8, type);

    private static async Task<HttpResponseMessage> Send(HttpClient client, HttpMethod method, string url, string template, HttpContent? content = null, string? ifNoneMatch = null)
    {
        using var request = new HttpRequestMessage(method, url) { Content = content };
        if (ifNoneMatch is not null)
        {
            request.Headers.TryAddWithoutValidation("If-None-Match", ifNoneMatch);
        }

        var response = await client.SendAsync(request);
        await Contract.AssertResponseAsync(template, method.Method, response);
        return response;
    }

    [Fact]
    public async Task Request_Responses()
    {
        using var client = _factory.CreateTrustedClient(_ana);
        Assert.Equal(HttpStatusCode.Accepted, (await Send(client, HttpMethod.Post, Runs, Collection, Json("{}"))).StatusCode);
        Assert.Equal(HttpStatusCode.Accepted, (await Send(client, HttpMethod.Post, Runs, Collection, Json("{\"revision\":null}"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(client, HttpMethod.Post, Runs, Collection, Json("{\"revision\":7}"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(client, HttpMethod.Post, $"/api/v1/projects/{Guid.NewGuid()}/sandbox-runs", Collection, Json("{}"))).StatusCode);

        foreach (var body in new[] { "{\"sql\":\"DROP TABLE x\"}", "{\"revision\":1,\"revision\":2}", "{\"revision\":0}", "[]" })
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, (await Send(client, HttpMethod.Post, Runs, Collection, Json(body))).StatusCode);
        }

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await Send(client, HttpMethod.Post, Runs, Collection, Json("{" + new string(' ', 1100) + "}"))).StatusCode);
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, (await Send(client, HttpMethod.Post, Runs, Collection, Json("DROP TABLE x", "text/plain"))).StatusCode);

        _factory.Engine.Answer = Generation.Failed(GenerationOutcome.ModelInvalid, "[{\"code\":\"SF-V001\",\"severity\":\"error\",\"targetKind\":\"table\",\"targetId\":\"t\",\"tableId\":null,\"message\":\"Bad.\"}]");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await Send(client, HttpMethod.Post, Runs, Collection, Json("{}"))).StatusCode);

        _factory.Projects.Projects[_project] = new ProjectInfo(_project, Archived: true, LatestRevision: 2);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(client, HttpMethod.Post, Runs, Collection, Json("{}"))).StatusCode);

        _factory.Projects.Unavailable = true;
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await Send(client, HttpMethod.Post, Runs, Collection, Json("{}"))).StatusCode);
    }

    [Fact]
    public async Task Unauthorized_Responses()
    {
        using var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Add(SandboxOrchestrator.Api.Hosting.ServiceCredential.HeaderName, _factory.GatewayToken);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(client, HttpMethod.Post, Runs, Collection, Json("{}"))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(client, HttpMethod.Get, Runs, Collection)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(client, HttpMethod.Get, $"{Runs}/{Guid.NewGuid()}", Item)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(client, HttpMethod.Get, $"{Runs}/{Guid.NewGuid()}/script", Script)).StatusCode);
    }

    [Fact]
    public async Task ListDetailAndScript_Responses_ThroughARunsLife()
    {
        using var client = _factory.CreateTrustedClient(_ana);
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Get, Runs, Collection)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(client, HttpMethod.Get, $"/api/v1/projects/{Guid.NewGuid()}/sandbox-runs", Collection)).StatusCode);

        var queued = await Send(client, HttpMethod.Post, Runs, Collection, Json("{}"));
        var id = Guid.Parse((await queued.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!);
        await Jobs.DrainAsync(_broker);
        var url = $"{Runs}/{id}";

        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Get, Runs, Collection)).StatusCode);
        var first = await Send(client, HttpMethod.Get, url, Item);
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.Equal(HttpStatusCode.NotModified, (await Send(client, HttpMethod.Get, url, Item, ifNoneMatch: first.Headers.ETag!.ToString())).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Get, $"{url}/script", Script)).StatusCode);

        foreach (var unknown in new[] { Guid.NewGuid().ToString(), "not-a-uuid" })
        {
            Assert.Equal(HttpStatusCode.NotFound, (await Send(client, HttpMethod.Get, $"{Runs}/{unknown}", Item)).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await Send(client, HttpMethod.Get, $"{Runs}/{unknown}/script", Script)).StatusCode);
        }

        // Running, then each kind of finish the worker reports: the detail stays within the contract.
        await Jobs.PublishEventAsync(_broker, "RunStarted", Event(id, "RunStarted", new() { ["startedAt"] = DateTimeOffset.UtcNow }));
        await WaitForAsync(client, url, "running");
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Get, url, Item)).StatusCode);

        var log = new object[]
        {
            new { at = DateTimeOffset.UtcNow, kind = "timeline", message = "Started", detail = (string?)null, hint = (string?)null, sqlState = (string?)null, line = (int?)null, column = (int?)null },
            new { at = DateTimeOffset.UtcNow, kind = "error", message = "relation \"x\" does not exist", detail = (string?)null, hint = "Check it.", sqlState = "42P01", line = 3, column = (int?)7 },
        };
        var result = new
        {
            tables = new[]
            {
                new
                {
                    schema = "public",
                    name = "orders",
                    columns = new[] { new { name = "id", position = 1, type = "bigint", nullable = false, @default = (string?)null, identity = "always" } },
                    constraints = new object[]
                    {
                        new { name = "orders_pkey", kind = "primaryKey", columns = new[] { "id" }, definition = "PRIMARY KEY (id)", references = (object?)null },
                        new { name = "orders_fk", kind = "foreignKey", columns = new[] { "id" }, definition = "FOREIGN KEY (id) REFERENCES a(id)", references = new { table = "public.a", columns = new[] { "id" }, onDelete = "cascade", onUpdate = "noAction" } },
                    },
                    indexes = new[] { new { name = "orders_pkey", columns = new[] { "id" }, unique = true, method = "btree" } },
                },
            },
        };
        await Jobs.PublishEventAsync(_broker, "RunFinished", Event(id, "RunFinished", new()
        {
            ["status"] = "succeeded",
            ["failureCode"] = null,
            ["limitReached"] = null,
            ["finishedAt"] = DateTimeOffset.UtcNow,
            ["log"] = log,
            ["result"] = result,
        }));
        await WaitForAsync(client, url, "succeeded");
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Get, url, Item)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Get, Runs, Collection)).StatusCode);
    }

    [Theory]
    [InlineData("failed", "SQL_ERROR", null)]
    [InlineData("timedOut", "TIME_LIMIT", "30 seconds")]
    [InlineData("failed", "DISK_LIMIT", "256 MB of temporary files")]
    public async Task AFailedRun_Detail_MatchesTheContract(string status, string code, string? limit)
    {
        using var client = _factory.CreateTrustedClient(_ana);
        var queued = await Send(client, HttpMethod.Post, Runs, Collection, Json("{}"));
        var id = Guid.Parse((await queued.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!);
        await Jobs.DrainAsync(_broker);
        await Jobs.PublishEventAsync(_broker, "RunStarted", Event(id, "RunStarted", new() { ["startedAt"] = DateTimeOffset.UtcNow }));
        await WaitForAsync(client, $"{Runs}/{id}", "running");
        await Jobs.PublishEventAsync(_broker, "RunFinished", Event(id, "RunFinished", new()
        {
            ["status"] = status,
            ["failureCode"] = code,
            ["limitReached"] = limit,
            ["finishedAt"] = DateTimeOffset.UtcNow,
            ["log"] = Array.Empty<object>(),
            ["result"] = null,
        }));
        await WaitForAsync(client, $"{Runs}/{id}", status);
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Get, $"{Runs}/{id}", Item)).StatusCode);
    }

    [Fact]
    public async Task Cancel_And_Quota_Responses()
    {
        using var client = _factory.CreateTrustedClient(_ana);
        var queued = await Send(client, HttpMethod.Post, Runs, Collection, Json("{}"));
        var id = (await queued.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString();
        await Jobs.DrainAsync(_broker);

        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Post, $"{Runs}/{id}/cancel", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Post, $"{Runs}/{id}/cancel", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(client, HttpMethod.Post, $"{Runs}/{Guid.NewGuid()}/cancel", Cancel)).StatusCode);

        // 429 RUN_QUOTA with Retry-After: a host that allows one unfinished run.
        using var strict = new ServiceFactory(_broker);
        strict.Settings["SF_SANDBOX_UNFINISHED_PER_USER"] = "1";
        strict.Projects.Projects[_project] = new ProjectInfo(_project, Archived: false, LatestRevision: 2);
        strict.Projects.Documents[(_project, 2)] = "{\"formatVersion\":1}"u8.ToArray();
        using var limited = strict.CreateTrustedClient(Guid.CreateVersion7());
        Assert.Equal(HttpStatusCode.Accepted, (await Send(limited, HttpMethod.Post, Runs, Collection, Json("{}"))).StatusCode);
        Assert.Equal((HttpStatusCode)429, (await Send(limited, HttpMethod.Post, Runs, Collection, Json("{}"))).StatusCode);
    }

    private Dictionary<string, object?> Event(Guid runId, string type, Dictionary<string, object?> fields)
    {
        var message = new Dictionary<string, object?>
        {
            ["eventId"] = Guid.CreateVersion7(),
            ["eventType"] = type,
            ["eventVersion"] = 1,
            ["occurredAt"] = DateTimeOffset.UtcNow,
            ["correlationId"] = "contract",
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

    private static async Task WaitForAsync(HttpClient client, string url, string status)
    {
        for (var attempt = 0; attempt < 50; attempt++)
        {
            var detail = await client.GetFromJsonAsync<JsonElement>(new Uri(url, UriKind.Relative));
            if (detail.GetProperty("status").GetString() == status)
            {
                return;
            }

            await Task.Delay(200);
        }

        throw new TimeoutException($"The run never became {status}.");
    }
}
