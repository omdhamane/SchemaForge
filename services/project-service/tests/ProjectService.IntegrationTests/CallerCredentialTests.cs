using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ProjectService.Api.Hosting;
using ProjectService.IntegrationTests.Support;

namespace ProjectService.IntegrationTests;

/// <summary>
/// Feature 005 T015 (FR-042, ADR-0014): one per-start credential per caller. The gateway may call
/// everything; the sandbox orchestrator may only read a project and a revision's document.
/// </summary>
public sealed class CallerCredentialTests : IDisposable
{
    private readonly ServiceFactory _factory = new();

    public void Dispose() => _factory.Dispose();

    [Fact]
    public void Start_WritesOneDistinctTokenPerCaller()
    {
        var gateway = _factory.CallerToken("gateway");
        var orchestrator = _factory.CallerToken("orchestrator");
        Assert.Matches("^[A-Za-z0-9_-]{43}$", gateway);
        Assert.Matches("^[A-Za-z0-9_-]{43}$", orchestrator);
        Assert.NotEqual(gateway, orchestrator);
        if (!OperatingSystem.IsWindows())
        {
            Assert.Equal(UnixFileMode.UserRead, File.GetUnixFileMode(_factory.CallerTokenFile("orchestrator")));
        }
    }

    [Theory]
    [InlineData("gateway")]
    [InlineData("orchestrator")]
    public async Task ReadOfAProject_IsAcceptedFromBothCallers(string caller)
    {
        // The database is unreachable, so an accepted request ends after the credential and token
        // checks; anything but 401/403 means the credential was accepted.
        using var client = _factory.CreateTrustedClient(caller: caller);
        var response = await client.GetAsync(new Uri($"/api/v1/projects/{Guid.CreateVersion7()}", UriKind.Relative));
        Assert.NotEqual(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.NotEqual(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task ReadOfADocument_IsAcceptedFromTheOrchestrator()
    {
        using var client = _factory.CreateTrustedClient(caller: "orchestrator");
        var response = await client.GetAsync(new Uri($"/api/v1/projects/{Guid.CreateVersion7()}/revisions/1/document", UriKind.Relative));
        Assert.NotEqual(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.NotEqual(HttpStatusCode.Forbidden, response.StatusCode);
    }

    public static TheoryData<string, string> OrchestratorRefused => new()
    {
        { "GET", "/api/v1/projects" },
        { "POST", "/api/v1/projects?name=x&kind=create" },
        { "PATCH", "/api/v1/projects/{id}" },
        { "POST", "/api/v1/projects/{id}/duplicate" },
        { "GET", "/api/v1/projects/{id}/revisions" },
        { "POST", "/api/v1/projects/{id}/revisions?baseRevision=1&kind=manual" },
        { "POST", "/api/v1/projects/{id}/revisions/1/restore" },
    };

    [Theory]
    [MemberData(nameof(OrchestratorRefused))]
    public async Task EveryOtherOperation_IsRefusedForTheOrchestrator(string method, string path)
    {
        using var client = _factory.CreateTrustedClient(caller: "orchestrator");
        using var request = new HttpRequestMessage(new HttpMethod(method), new Uri(path.Replace("{id}", Guid.CreateVersion7().ToString(), StringComparison.Ordinal), UriKind.Relative));
        if (method != "GET")
        {
            request.Content = JsonContent.Create(new { });
        }

        var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("CALLER_NOT_ALLOWED", body.GetProperty("code").GetString());
    }

    [Fact]
    public async Task ACallersTokenUnderAnotherHeaderValue_IsRefused()
    {
        // A token from an earlier start, or a made-up caller name, is never accepted.
        using var client = _factory.CreateClient();
        var stale = _factory.CallerToken("gateway");
        client.DefaultRequestHeaders.Add(ServiceCredential.HeaderName, stale + "x");
        var response = await client.GetAsync(new Uri("/api/v1/projects", UriKind.Relative));
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task TheCallingService_IsInTheRequestLog()
    {
        using var client = _factory.CreateTrustedClient(caller: "orchestrator");
        await client.GetAsync(new Uri($"/api/v1/projects/{Guid.CreateVersion7()}", UriKind.Relative));
        Assert.Contains("\"caller\":\"orchestrator\"", _factory.Logs.ToString(), StringComparison.Ordinal);
    }
}
