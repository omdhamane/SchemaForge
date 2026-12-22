using System.Net;
using System.Text;
using System.Text.Json;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.Infrastructure.Messaging;
using SandboxOrchestrator.IntegrationTests.Support;

namespace SandboxOrchestrator.ContractTests;

/// <summary>
/// T028 (FR-018, FR-042; Constitution V.4): the job the orchestrator publishes, built from the
/// generated message types, validates against packages/contracts/asyncapi/schemas; the schemas it
/// validates events with are byte-identical to the contract files (they are embedded at build
/// time; JsonSchema.Net registers each $id globally, so the files can't also be loaded here).
/// </summary>
[Collection(nameof(BrokerTests))]
public sealed class MessageSchemaTests(BrokerFixture broker) : IAsyncLifetime
{
    private static readonly string SchemaDir = Path.Combine(RepoPaths.Root, "packages", "contracts", "asyncapi", "schemas");
    private readonly ServiceFactory _factory = new(broker);

    public async ValueTask InitializeAsync() => await Jobs.DrainAsync(broker);

    public ValueTask DisposeAsync()
    {
        _factory.Dispose();
        return ValueTask.CompletedTask;
    }

    [Fact]
    public void TheEmbeddedSchemas_AreTheContractFiles()
    {
        var assembly = typeof(MessageSchemas).Assembly;
        var files = Directory.EnumerateFiles(SchemaDir, "*.json").Select(Path.GetFileName).Order(StringComparer.Ordinal).ToList();
        Assert.Equal(11, files.Count);
        foreach (var file in files)
        {
            using var stream = assembly.GetManifestResourceStream($"SandboxSchemas.{file}");
            Assert.NotNull(stream);
            using var reader = new StreamReader(stream);
            Assert.Equal(File.ReadAllText(Path.Combine(SchemaDir, file!)), reader.ReadToEnd());
        }
    }

    [Fact]
    public async Task ThePublishedJob_MatchesRunRequested()
    {
        var project = Guid.CreateVersion7();
        var owner = Guid.CreateVersion7();
        _factory.Projects.Projects[project] = new ProjectInfo(project, Archived: false, LatestRevision: 1);
        _factory.Projects.Documents[(project, 1)] = "{\"formatVersion\":1}"u8.ToArray();
        using var client = _factory.CreateTrustedClient(owner);
        var response = await client.PostAsync(new Uri($"/api/v1/projects/{project}/sandbox-runs", UriKind.Relative), new StringContent("{}", Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);

        var (message, body) = Assert.Single(await Jobs.DrainAsync(broker));
        Assert.Equal("RunRequested", message.BasicProperties.Type);
        using var job = JsonDocument.Parse(body);
        Assert.True(MessageSchemas.IsValid("RunRequested", job.RootElement), body);
        Assert.Equal(owner.ToString(), job.RootElement.GetProperty("ownerId").GetString());
    }

    [Theory]
    [InlineData("RunStarted", "{\"eventType\":\"RunStarted\"}")]
    [InlineData("RunFinished", "{\"eventType\":\"RunFinished\",\"status\":\"succeeded\",\"sql\":\"x\"}")]
    [InlineData("RunRequested", "[]")]
    public void IncompleteOrExtraMessages_AreRefused(string type, string json)
    {
        using var message = JsonDocument.Parse(json);
        Assert.False(MessageSchemas.IsValid(type, message.RootElement));
    }
}
