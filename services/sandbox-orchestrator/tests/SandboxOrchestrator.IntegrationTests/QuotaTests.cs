using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using RabbitMQ.Client;
using RabbitMQ.Client.Events;
using RabbitMQ.Client.Exceptions;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.Infrastructure.Messaging;
using SandboxOrchestrator.Infrastructure.Store;
using SandboxOrchestrator.IntegrationTests.Support;

namespace SandboxOrchestrator.IntegrationTests;

/// <summary>
/// T066 (FR-030 – FR-033; data-model.md §4): quotas and backpressure against real Redis and
/// RabbitMQ configured as in the stack. Each test resets the shared waiting queue.
/// </summary>
[Collection(nameof(BrokerTests))]
public sealed class QuotaTests : IAsyncLifetime
{
    private readonly BrokerFixture _broker;
    private readonly List<ServiceFactory> _factories = [];
    private readonly Guid _project = Guid.CreateVersion7();

    public QuotaTests(BrokerFixture broker)
    {
        _broker = broker;
    }

    public async ValueTask InitializeAsync()
    {
        await _broker.Redis.GetDatabase().KeyDeleteAsync(RedisQuotaStore.WaitingKey);
        await Jobs.DrainAsync(_broker);
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var factory in _factories)
        {
            factory.Dispose();
        }

        await _broker.Redis.GetDatabase().KeyDeleteAsync(RedisQuotaStore.WaitingKey);
        await Jobs.DrainAsync(_broker);
    }

    /// <summary>A host with the given limits ("" = the generous test default).</summary>
    private ServiceFactory Host(string unfinished = "1", string hourly = "20", string waiting = "50")
    {
        var factory = new ServiceFactory(_broker);
        factory.Settings["SF_SANDBOX_UNFINISHED_PER_USER"] = unfinished;
        factory.Settings["SF_SANDBOX_HOURLY_RUNS"] = hourly;
        factory.Settings["SF_SANDBOX_WAITING"] = waiting;
        factory.Projects.Projects[_project] = new ProjectInfo(_project, Archived: false, LatestRevision: 1);
        factory.Projects.Documents[(_project, 1)] = "{\"formatVersion\":1}"u8.ToArray();
        _factories.Add(factory);
        return factory;
    }

    private string Runs => $"/api/v1/projects/{_project}/sandbox-runs";

    private static StringContent Body() => new("{}", Encoding.UTF8, "application/json");

    private async Task<HttpResponseMessage> RequestAsync(HttpClient client) => await client.PostAsync(new Uri(Runs, UriKind.Relative), Body());

    private static async Task<(string Code, string Message)> ErrorOf(HttpResponseMessage response)
    {
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        return (body.GetProperty("code").GetString()!, body.GetProperty("message").GetString()!);
    }

    [Fact]
    public async Task ASecondUnfinishedRun_IsRefused_BeforeAnyUpstreamCall()
    {
        var host = Host();
        using var client = host.CreateTrustedClient(Guid.CreateVersion7());
        Assert.Equal(HttpStatusCode.Accepted, (await RequestAsync(client)).StatusCode);
        var calls = host.Projects.Calls;

        var refused = await RequestAsync(client);
        Assert.Equal((HttpStatusCode)429, refused.StatusCode);
        Assert.Equal(("RUN_QUOTA", "You already have a run in progress."), await ErrorOf(refused));
        Assert.Equal("30", refused.Headers.RetryAfter!.ToString());
        Assert.Equal(calls, host.Projects.Calls);
        Assert.Single(await Jobs.DrainAsync(_broker));
    }

    [Fact]
    public async Task The21stRunInAnHour_IsRefused_WithTheMinutesToWait()
    {
        var host = Host(unfinished: "1000");
        using var client = host.CreateTrustedClient(Guid.CreateVersion7());
        for (var i = 0; i < 20; i++)
        {
            Assert.Equal(HttpStatusCode.Accepted, (await RequestAsync(client)).StatusCode);
        }

        var refused = await RequestAsync(client);
        Assert.Equal((HttpStatusCode)429, refused.StatusCode);
        Assert.Equal(("RUN_QUOTA", "You can start another run in 60 minutes."), await ErrorOf(refused));
        var retry = (int)refused.Headers.RetryAfter!.Delta!.Value.TotalSeconds;
        Assert.InRange(retry, 3500, 3600);
    }

    [Fact]
    public async Task The51stWaitingRun_IsRefused_ForAnyUser()
    {
        var host = Host(unfinished: "1000");
        for (var user = 0; user < 3; user++)
        {
            using var client = host.CreateTrustedClient(Guid.CreateVersion7());
            for (var i = 0; i < (user < 2 ? 20 : 10); i++)
            {
                Assert.Equal(HttpStatusCode.Accepted, (await RequestAsync(client)).StatusCode);
            }
        }

        using var other = host.CreateTrustedClient(Guid.CreateVersion7());
        var refused = await RequestAsync(other);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, refused.StatusCode);
        Assert.Equal(("SANDBOX_BUSY", "The sandbox is busy. Try again in a few minutes."), await ErrorOf(refused));
        Assert.Equal("60", refused.Headers.RetryAfter!.ToString());
    }

    [Fact]
    public async Task TwentyConcurrentRequests_OfOneUser_ReserveExactlyOne()
    {
        var host = Host();
        await WarmUpAsync(host);
        using var client = host.CreateTrustedClient(Guid.CreateVersion7());
        var responses = await Task.WhenAll(Enumerable.Range(0, 20).Select(_ => RequestAsync(client)));
        var statuses = string.Join(", ", responses.Select(r => (int)r.StatusCode).Order());
        Assert.True(responses.Count(r => r.StatusCode == HttpStatusCode.Accepted) == 1, $"Expected exactly one 202; got {statuses}");
        Assert.True(responses.Count(r => (int)r.StatusCode == 429) == 19, $"Expected nineteen 429s; got {statuses}");
        Assert.Single(await Jobs.DrainAsync(_broker));
    }

    /// <summary>
    /// One accepted run from another user, retried while the host's first broker and Redis
    /// connections come up (slow on CI runners), then drained: the concurrency test then measures
    /// the reservation, not a cold start.
    /// </summary>
    private async Task WarmUpAsync(ServiceFactory host)
    {
        using var warm = host.CreateTrustedClient(Guid.CreateVersion7());
        var deadline = DateTimeOffset.UtcNow.AddSeconds(30);
        HttpStatusCode status;
        while ((status = (await RequestAsync(warm)).StatusCode) != HttpStatusCode.Accepted && DateTimeOffset.UtcNow < deadline)
        {
            await Task.Delay(250);
        }

        Assert.Equal(HttpStatusCode.Accepted, status);
        await Jobs.DrainAsync(_broker);
    }

    [Theory]
    [InlineData("archived", 409)]
    [InlineData("revision", 404)]
    [InlineData("invalid", 422)]
    [InlineData("unavailable", 503)]
    public async Task ARefusalAfterTheReservation_ReleasesIt(string refusal, int status)
    {
        var host = Host();
        using var client = host.CreateTrustedClient(Guid.CreateVersion7());
        var revision = "{}";
        switch (refusal)
        {
            case "archived": host.Projects.Projects[_project] = new ProjectInfo(_project, Archived: true, LatestRevision: 1); break;
            case "revision": revision = "{\"revision\":9}"; break;
            case "invalid": host.Engine.Answer = Generation.Failed(GenerationOutcome.ModelInvalid, "[]"); break;
            default: host.Projects.Unavailable = true; break;
        }

        var refused = await client.PostAsync(new Uri(Runs, UriKind.Relative), new StringContent(revision, Encoding.UTF8, "application/json"));
        Assert.Equal(status, (int)refused.StatusCode);

        host.Projects.Projects[_project] = new ProjectInfo(_project, Archived: false, LatestRevision: 1);
        host.Projects.Unavailable = false;
        host.Engine.Answer = new Generation(GenerationOutcome.Script, "BEGIN;\nCOMMIT;\n", "[]", null);
        Assert.Equal(HttpStatusCode.Accepted, (await RequestAsync(client)).StatusCode);
    }

    [Fact]
    public async Task ABrokerRejectPublish_IsBusy_AndReleasesTheSlot()
    {
        var host = Host(waiting: "100000");
        using var client = host.CreateTrustedClient(Guid.CreateVersion7());
        await FillTheQueueAsync();

        var refused = await RequestAsync(client);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, refused.StatusCode);
        Assert.Equal("SANDBOX_BUSY", (await ErrorOf(refused)).Code);
        Assert.Equal("60", refused.Headers.RetryAfter!.ToString());

        await Jobs.DrainAsync(_broker);
        Assert.Equal(HttpStatusCode.Accepted, (await RequestAsync(client)).StatusCode);
    }

    [Fact]
    public async Task AJobNoWorkerStarted_IsDeadLettered_AsQueueExpired_AndFreesTheUser()
    {
        var host = Host();
        var owner = Guid.CreateVersion7();
        using var client = host.CreateTrustedClient(owner);
        var queued = await (await RequestAsync(client)).Content.ReadFromJsonAsync<JsonElement>();
        var id = queued.GetProperty("id").GetString();

        // The broker dead-letters a job after 5 minutes; here the drained job is handed to the
        // consumer of sandbox.runs.expired as the broker would deliver it (same body, same user-id).
        var (message, _) = Assert.Single(await Jobs.DrainAsync(_broker));
        var consumer = host.Services.GetServices<IHostedService>().OfType<ExpiredJobsConsumer>().Single();
        await consumer.HandleAsync(new BasicDeliverEventArgs("tag", 1, false, "sandbox.dlx", "expired", message.BasicProperties, message.Body), default);

        var detail = await client.GetFromJsonAsync<JsonElement>(new Uri($"{Runs}/{id}", UriKind.Relative));
        Assert.Equal("failed", detail.GetProperty("status").GetString());
        Assert.Equal("QUEUE_EXPIRED", detail.GetProperty("failureCode").GetString());
        Assert.Equal(HttpStatusCode.Accepted, (await RequestAsync(client)).StatusCode);

        // A forged "expired" job (not the orchestrator's) changes nothing.
        using var second = host.CreateTrustedClient(Guid.CreateVersion7());
        var other = await (await RequestAsync(second)).Content.ReadFromJsonAsync<JsonElement>();
        var (job, _) = (await Jobs.DrainAsync(_broker)).Last();
        var forged = new BasicProperties { UserId = "worker", Type = "RunRequested" };
        await consumer.HandleAsync(new BasicDeliverEventArgs("tag", 2, false, "sandbox.dlx", "expired", forged, job.Body), default);
        Assert.Contains("sandbox_message_refused", host.Logs.ToString(), StringComparison.Ordinal);
        var unchanged = await second.GetFromJsonAsync<JsonElement>(new Uri($"{Runs}/{other.GetProperty("id").GetString()}", UriKind.Relative));
        Assert.Equal("queued", unchanged.GetProperty("status").GetString());
    }

    private async Task FillTheQueueAsync()
    {
        await using var connection = await _broker.ConnectAsOrchestratorAsync();
        await using var channel = await connection.CreateChannelAsync(new CreateChannelOptions(publisherConfirmationsEnabled: true, publisherConfirmationTrackingEnabled: true));
        // A quorum queue applies reject-publish once it is over its limit: publish until it nacks.
        for (var i = 0; i < 200; i++)
        {
            try
            {
                await channel.BasicPublishAsync("sandbox.jobs", "run", mandatory: true, new BasicProperties { UserId = "orchestrator" }, "{\"filler\":true}"u8.ToArray());
            }
            catch (PublishException)
            {
                return;
            }
        }

        throw new InvalidOperationException("sandbox.runs never refused a publish.");
    }
}
