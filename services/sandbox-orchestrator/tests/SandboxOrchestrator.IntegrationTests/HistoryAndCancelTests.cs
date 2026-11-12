using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using RabbitMQ.Client;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.IntegrationTests.Support;

namespace SandboxOrchestrator.IntegrationTests;

/// <summary>
/// T070 (FR-024, FR-025; US5): the project's runs newest first, expiry and the owner-only 410;
/// T075 (FR-026; US6): cancelling queued, running and finished runs, and another user's.
/// Against real Redis and RabbitMQ configured as in the stack.
/// </summary>
[Collection(nameof(BrokerTests))]
public sealed class HistoryAndCancelTests : IAsyncLifetime
{
    private readonly BrokerFixture _broker;
    private readonly List<ServiceFactory> _factories = [];
    private readonly Guid _ana = Guid.CreateVersion7();
    private readonly Guid _ben = Guid.CreateVersion7();
    private readonly Guid _project = Guid.CreateVersion7();

    public HistoryAndCancelTests(BrokerFixture broker)
    {
        _broker = broker;
    }

    public async ValueTask InitializeAsync() => await Jobs.DrainAsync(_broker);

    public ValueTask DisposeAsync()
    {
        foreach (var factory in _factories)
        {
            factory.Dispose();
        }

        return ValueTask.CompletedTask;
    }

    private ServiceFactory Host(Dictionary<string, string?>? settings = null)
    {
        var factory = new ServiceFactory(_broker);
        foreach (var (key, value) in settings ?? [])
        {
            factory.Settings[key] = value;
        }

        factory.Projects.Projects[_project] = new ProjectInfo(_project, Archived: false, LatestRevision: 1);
        factory.Projects.Documents[(_project, 1)] = "{\"formatVersion\":1}"u8.ToArray();
        factory.Projects.Owners[_project] = _ana;
        factory.Projects.UserOfToken = token => Subject(token);
        _factories.Add(factory);
        return factory;
    }

    private static Guid? Subject(string token)
    {
        var payload = token.Split('.')[1];
        var json = Encoding.UTF8.GetString(Convert.FromBase64String(payload.Replace('-', '+').Replace('_', '/').PadRight(payload.Length + ((4 - (payload.Length % 4)) % 4), '=')));
        return Guid.TryParse(JsonDocument.Parse(json).RootElement.GetProperty("sub").GetString(), out var sub) ? sub : null;
    }

    private string Runs => $"/api/v1/projects/{_project}/sandbox-runs";

    private async Task<string> RequestAsync(HttpClient client)
    {
        var response = await client.PostAsync(new Uri(Runs, UriKind.Relative), new StringContent("{}", Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
    }

    private static async Task<(int Status, string? Code, JsonElement Body)> SendAsync(HttpClient client, HttpMethod method, string url)
    {
        using var request = new HttpRequestMessage(method, url) { Content = method == HttpMethod.Post ? new StringContent("{}", Encoding.UTF8, "application/json") : null };
        var response = await client.SendAsync(request);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        return ((int)response.StatusCode, body.TryGetProperty("code", out var code) ? code.GetString() : null, body);
    }

    private Dictionary<string, object?> Event(Guid runId, string type, Dictionary<string, object?> fields)
    {
        var message = new Dictionary<string, object?>
        {
            ["eventId"] = Guid.CreateVersion7(),
            ["eventType"] = type,
            ["eventVersion"] = 1,
            ["occurredAt"] = DateTimeOffset.UtcNow,
            ["correlationId"] = "history",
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

    private async Task FinishAsync(string id, string status = "succeeded")
    {
        var runId = Guid.Parse(id);
        await Jobs.PublishEventAsync(_broker, "RunStarted", Event(runId, "RunStarted", new() { ["startedAt"] = DateTimeOffset.UtcNow }));
        await Jobs.PublishEventAsync(_broker, "RunFinished", Event(runId, "RunFinished", new()
        {
            ["status"] = status,
            ["failureCode"] = null,
            ["limitReached"] = null,
            ["finishedAt"] = DateTimeOffset.UtcNow,
            ["log"] = Array.Empty<object>(),
            ["result"] = status == "succeeded" ? new { tables = Array.Empty<object>() } : null,
        }));
    }

    private static async Task<JsonElement> WaitForAsync(HttpClient client, string url, string status)
    {
        for (var attempt = 0; attempt < 50; attempt++)
        {
            var detail = await client.GetFromJsonAsync<JsonElement>(new Uri(url, UriKind.Relative));
            if (detail.GetProperty("status").GetString() == status)
            {
                return detail;
            }

            await Task.Delay(200);
        }

        throw new TimeoutException($"The run never became {status}.");
    }

    // ---- T070 history ----------------------------------------------------------------------------

    [Fact]
    public async Task TheList_IsNewestFirst_AtMost100()
    {
        var host = Host(new() { ["SF_SANDBOX_HOURLY_RUNS"] = "1000" });
        using var ana = host.CreateTrustedClient(_ana);
        var ids = new List<string>();
        for (var i = 0; i < 101; i++)
        {
            ids.Add(await RequestAsync(ana));
            if (i % 40 == 39)
            {
                await Jobs.DrainAsync(_broker); // sandbox.runs holds at most 50
            }
        }

        await Jobs.DrainAsync(_broker);
        var list = (await ana.GetFromJsonAsync<JsonElement>(new Uri(Runs, UriKind.Relative))).GetProperty("runs");
        Assert.Equal(100, list.GetArrayLength());
        Assert.Equal(ids[100], list[0].GetProperty("id").GetString());
        Assert.Equal(ids[1], list[99].GetProperty("id").GetString());
    }

    [Fact]
    public async Task AfterItsRetention_ARunIsTrimmed_410ForItsOwner_404ForOthers()
    {
        var host = Host(new() { ["SF_SANDBOX_RETENTION_SECONDS"] = "2" });
        using var ana = host.CreateTrustedClient(_ana);
        using var ben = host.CreateTrustedClient(_ben);
        var expiring = await RequestAsync(ana);
        await Jobs.DrainAsync(_broker);
        await FinishAsync(expiring);
        await WaitForAsync(ana, $"{Runs}/{expiring}", "succeeded");
        var kept = await RequestAsync(ana);
        await Jobs.DrainAsync(_broker);

        await Task.Delay(TimeSpan.FromSeconds(3));
        var list = (await ana.GetFromJsonAsync<JsonElement>(new Uri(Runs, UriKind.Relative))).GetProperty("runs");
        Assert.Equal([kept], list.EnumerateArray().Select(r => r.GetProperty("id").GetString()));

        foreach (var path in new[] { "", "/script" })
        {
            Assert.Equal((410, "RUN_EXPIRED"), (await SendAsync(ana, HttpMethod.Get, $"{Runs}/{expiring}{path}")) is var a ? (a.Status, a.Code) : default);
            Assert.Equal((404, "RUN_NOT_FOUND"), (await SendAsync(ben, HttpMethod.Get, $"{Runs}/{expiring}{path}")) is var b ? (b.Status, b.Code) : default);
        }
    }

    [Fact]
    public async Task AnArchivedProject_ListsItsRuns_ButANewRunIs409()
    {
        var host = Host();
        using var ana = host.CreateTrustedClient(_ana);
        var id = await RequestAsync(ana);
        await Jobs.DrainAsync(_broker);
        host.Projects.Projects[_project] = new ProjectInfo(_project, Archived: true, LatestRevision: 1);

        var list = (await ana.GetFromJsonAsync<JsonElement>(new Uri(Runs, UriKind.Relative))).GetProperty("runs");
        Assert.Equal(id, list[0].GetProperty("id").GetString());
        Assert.Equal((409, "PROJECT_ARCHIVED"), (await SendAsync(ana, HttpMethod.Post, Runs)) is var r ? (r.Status, r.Code) : default);
    }

    // ---- T075 cancel -----------------------------------------------------------------------------

    [Fact]
    public async Task AQueuedRun_IsCancelledAtOnce_TheWorkersAreTold_AndTheQuotaIsReleased()
    {
        var host = Host(new() { ["SF_SANDBOX_UNFINISHED_PER_USER"] = "1" });
        using var ana = host.CreateTrustedClient(_ana);
        await using var control = await ControlListenerAsync();
        var id = await RequestAsync(ana);

        var (status, _, body) = await SendAsync(ana, HttpMethod.Post, $"{Runs}/{id}/cancel");
        Assert.Equal(200, status);
        Assert.Equal("cancelled", body.GetProperty("status").GetString());

        var message = await control.NextAsync();
        Assert.Equal("orchestrator", message.UserId);
        Assert.Equal("RunCancelRequested", message.Json.GetProperty("eventType").GetString());
        Assert.Equal(id, message.Json.GetProperty("runId").GetString());

        // The quota is free again: a new run is accepted.
        await Jobs.DrainAsync(_broker);
        await RequestAsync(ana);
    }

    [Fact]
    public async Task ARunningRun_StaysRunningUntilItsWorkerReportsCancelled()
    {
        var host = Host();
        using var ana = host.CreateTrustedClient(_ana);
        await using var control = await ControlListenerAsync();
        var id = await RequestAsync(ana);
        await Jobs.DrainAsync(_broker);
        await Jobs.PublishEventAsync(_broker, "RunStarted", Event(Guid.Parse(id), "RunStarted", new() { ["startedAt"] = DateTimeOffset.UtcNow }));
        await WaitForAsync(ana, $"{Runs}/{id}", "running");

        var (status, _, body) = await SendAsync(ana, HttpMethod.Post, $"{Runs}/{id}/cancel");
        Assert.Equal(200, status);
        Assert.Equal("running", body.GetProperty("status").GetString());
        Assert.Equal(id, (await control.NextAsync()).Json.GetProperty("runId").GetString());

        await FinishAsync(id, "cancelled");
        await WaitForAsync(ana, $"{Runs}/{id}", "cancelled");
    }

    [Fact]
    public async Task AFinishedRun_IsReturnedUnchanged()
    {
        var host = Host();
        using var ana = host.CreateTrustedClient(_ana);
        var id = await RequestAsync(ana);
        await Jobs.DrainAsync(_broker);
        await FinishAsync(id);
        await WaitForAsync(ana, $"{Runs}/{id}", "succeeded");

        var (status, _, body) = await SendAsync(ana, HttpMethod.Post, $"{Runs}/{id}/cancel");
        Assert.Equal(200, status);
        Assert.Equal("succeeded", body.GetProperty("status").GetString());
    }

    [Fact]
    public async Task AnotherUsersCancel_Is404_LikeAnUnknownRun_AndChangesNothing()
    {
        var host = Host();
        using var ana = host.CreateTrustedClient(_ana);
        using var ben = host.CreateTrustedClient(_ben);
        var id = await RequestAsync(ana);
        await Jobs.DrainAsync(_broker);

        var mine = await SendAsync(ben, HttpMethod.Post, $"{Runs}/{id}/cancel");
        var random = await SendAsync(ben, HttpMethod.Post, $"{Runs}/{Guid.NewGuid()}/cancel");
        var malformed = await SendAsync(ben, HttpMethod.Post, $"{Runs}/not-a-uuid/cancel");
        Assert.Equal((404, "RUN_NOT_FOUND"), (mine.Status, mine.Code));
        Assert.Equal(mine.Body.GetProperty("message").GetString(), random.Body.GetProperty("message").GetString());
        Assert.Equal((random.Status, random.Code), (malformed.Status, malformed.Code));
        Assert.Equal("queued", (await ana.GetFromJsonAsync<JsonElement>(new Uri($"{Runs}/{id}", UriKind.Relative))).GetProperty("status").GetString());
    }

    /// <summary>A queue bound to the control fanout, as a worker binds its own (sandbox.control.worker-*).</summary>
    private async Task<ControlListener> ControlListenerAsync()
    {
        var connection = await _broker.ConnectAsWorkerAsync();
        var channel = await connection.CreateChannelAsync();
        var queue = $"sandbox.control.worker-test-{Guid.NewGuid():N}";
        await channel.QueueDeclareAsync(queue, durable: false, exclusive: true, autoDelete: true);
        await channel.QueueBindAsync(queue, "sandbox.control", string.Empty);
        return new ControlListener(connection, channel, queue);
    }

    private sealed class ControlListener(IConnection connection, IChannel channel, string queue) : IAsyncDisposable
    {
        public async Task<(string? UserId, JsonElement Json)> NextAsync()
        {
            for (var attempt = 0; attempt < 50; attempt++)
            {
                if (await channel.BasicGetAsync(queue, autoAck: true) is { } message)
                {
                    return (message.BasicProperties.UserId, JsonDocument.Parse(message.Body).RootElement.Clone());
                }

                await Task.Delay(100);
            }

            throw new TimeoutException("No control message arrived.");
        }

        public async ValueTask DisposeAsync()
        {
            await channel.DisposeAsync();
            await connection.DisposeAsync();
        }
    }
}
