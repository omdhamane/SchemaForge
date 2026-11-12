using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.IntegrationTests.Support;

namespace SandboxOrchestrator.IntegrationTests;

/// <summary>
/// T083 (FR-044, Constitution VII.2): across a whole run — request, refusals, events, reads, the
/// script, cancel — the orchestrator's captured logs hold no script, document, token, password or
/// email. The owner's UUID may appear (as in 004).
/// </summary>
[Collection(nameof(BrokerTests))]
public sealed class LogRedactionTests(BrokerFixture broker) : IAsyncLifetime
{
    private const string Secret = "CREATE TABLE secret_marker_table (id bigint);";
    private const string Document = "{\"formatVersion\":1,\"name\":\"document_marker\"}";
    private const string Email = "ana.marker@example.com";

    private readonly ServiceFactory _factory = new(broker);
    private readonly Guid _ana = Guid.CreateVersion7();
    private readonly Guid _project = Guid.CreateVersion7();

    public async ValueTask InitializeAsync() => await Jobs.DrainAsync(broker);

    public ValueTask DisposeAsync()
    {
        _factory.Dispose();
        return ValueTask.CompletedTask;
    }

    [Fact]
    public async Task TheLogs_HoldNoScriptDocumentTokenPasswordOrEmail()
    {
        _factory.Projects.Projects[_project] = new ProjectInfo(_project, Archived: false, LatestRevision: 1);
        _factory.Projects.Documents[(_project, 1)] = Encoding.UTF8.GetBytes(Document);
        _factory.Engine.Answer = new Generation(GenerationOutcome.Script, $"BEGIN;\n{Secret}\nCOMMIT;\n", "[]", null);
        using var client = _factory.CreateTrustedClient(_ana);
        client.DefaultRequestHeaders.Add("X-Debug-Email", Email);
        var runs = $"/api/v1/projects/{_project}/sandbox-runs";

        var queued = await client.PostAsync(new Uri(runs, UriKind.Relative), new StringContent("{}", Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.Accepted, queued.StatusCode);
        var id = (await queued.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString();
        await client.PostAsync(new Uri(runs, UriKind.Relative), new StringContent("{\"sql\":\"" + Secret + "\"}", Encoding.UTF8, "application/json"));
        await client.GetAsync(new Uri($"{runs}/{id}", UriKind.Relative));
        await client.GetAsync(new Uri($"{runs}/{id}/script", UriKind.Relative));
        await client.PostAsync(new Uri($"{runs}/{id}/cancel", UriKind.Relative), null);
        using var forged = _factory.CreateClient();
        forged.DefaultRequestHeaders.Authorization = new("Bearer", _factory.Keys.Token(_ana));
        await forged.GetAsync(new Uri(runs, UriKind.Relative));
        await Jobs.DrainAsync(broker);

        var logs = _factory.Logs.ToString();
        Assert.NotEmpty(logs);
        foreach (var secret in new[]
        {
            "secret_marker_table",
            "document_marker",
            Email,
            _factory.Keys.Token(_ana)[..40],
            _factory.GatewayToken,
            File.ReadAllText(broker.OrchestratorQueuePassword).Trim(),
            File.ReadAllText(broker.RedisPassword).Trim(),
        })
        {
            Assert.DoesNotContain(secret, logs, StringComparison.Ordinal);
        }
    }
}
