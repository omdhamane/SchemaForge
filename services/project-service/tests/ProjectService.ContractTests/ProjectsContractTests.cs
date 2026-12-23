using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using ProjectService.IntegrationTests.Support;

namespace ProjectService.ContractTests;

/// <summary>
/// T056, T068, T082 (Constitution V.4): every response of the projects scenarios matches
/// packages/contracts/openapi/projects.v1.yaml: documented status, headers and body schema.
/// </summary>
public sealed class ProjectsContractTests : IDisposable
{
    private static readonly OpenApiContract Contract = OpenApiContract.Load(
        Path.Combine(RepoPaths.Root, "packages", "contracts", "openapi", "projects.v1.yaml"));

    private static readonly string Minimal = File.ReadAllText(
        Path.Combine(RepoPaths.Root, "packages", "contracts", "fixtures", "canonical-schema", "v1", "valid", "minimal.json"));

    private readonly ServiceFactory _factory;
    private readonly HttpClient _client;

    public ProjectsContractTests(PostgresFixture database)
    {
        _factory = new ServiceFactory().UseDatabase(database);
        _client = _factory.CreateTrustedClient(Guid.CreateVersion7());
    }

    public void Dispose()
    {
        _client.Dispose();
        _factory.Dispose();
    }

    private static StringContent Raw(string text, string type = "application/json") => new StringContent(text, Encoding.UTF8, type);

    private async Task<HttpResponseMessage> Send(HttpMethod method, string url, string template, HttpContent? content = null)
    {
        using var request = new HttpRequestMessage(method, url) { Content = content };
        var response = await _client.SendAsync(request);
        await Contract.AssertResponseAsync(template, method.Method, response);
        return response;
    }

    private const string Collection = "/api/v1/projects";
    private const string Item = "/api/v1/projects/{projectId}";
    private const string Duplicate = "/api/v1/projects/{projectId}/duplicate";
    private const string Revisions = "/api/v1/projects/{projectId}/revisions";
    private const string Document = "/api/v1/projects/{projectId}/revisions/{number}/document";
    private const string Restore = "/api/v1/projects/{projectId}/revisions/{number}/restore";
    private const string Overview = "/api/v1/projects/overview";

    [Fact]
    public async Task CollectionAndItem_Responses()
    {
        var created = await Send(HttpMethod.Post, $"{Collection}?name=Shop&kind=create", Collection, Raw(Minimal));
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var id = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString();

        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Get, Collection, Collection)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Get, $"{Collection}?archived=true", Collection)).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await Send(HttpMethod.Post, $"{Collection}?name=&kind=create", Collection, Raw(Minimal))).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await Send(HttpMethod.Post, $"{Collection}?name=Bad&kind=import", Collection, Raw("{\"formatVersion\":3}"))).StatusCode);
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, (await Send(HttpMethod.Post, $"{Collection}?name=Txt&kind=import", Collection, Raw(Minimal, "text/plain"))).StatusCode);
        using var huge = new ByteArrayContent(new byte[(10 * 1024 * 1024) + 1]);
        huge.Headers.ContentType = new("application/json");
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await Send(HttpMethod.Post, $"{Collection}?name=Big&kind=import", Collection, huge)).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Get, $"{Collection}/{id}", Item)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Get, $"{Collection}/{Guid.NewGuid()}", Item)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Patch, $"{Collection}/{id}", Item, JsonContent.Create(new { name = "Store" }))).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await Send(HttpMethod.Patch, $"{Collection}/{id}", Item, JsonContent.Create(new { name = "" }))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Patch, $"{Collection}/x", Item, JsonContent.Create(new { archived = true }))).StatusCode);

        Assert.Equal(HttpStatusCode.Created, (await Send(HttpMethod.Post, $"{Collection}/{id}/duplicate", Duplicate)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Post, $"{Collection}/x/duplicate", Duplicate)).StatusCode);
    }

    [Fact]
    public async Task Revision_Responses()
    {
        var created = await _client.PostAsync(new Uri($"{Collection}?name=Shop&kind=create", UriKind.Relative), Raw(Minimal));
        var id = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString();
        var changed = Minimal.Replace("\"customer\"", "\"client\"", StringComparison.Ordinal);

        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Post, $"{Collection}/{id}/revisions?baseRevision=1&kind=autosave", Revisions, Raw(Minimal))).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await Send(HttpMethod.Post, $"{Collection}/{id}/revisions?baseRevision=1&kind=manual", Revisions, Raw(changed))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(HttpMethod.Post, $"{Collection}/{id}/revisions?baseRevision=1&kind=manual", Revisions, Raw(Minimal))).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await Send(HttpMethod.Post, $"{Collection}/{id}/revisions?baseRevision=2&kind=manual", Revisions, Raw("[]"))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Post, $"{Collection}/x/revisions?baseRevision=1&kind=manual", Revisions, Raw(Minimal))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Get, $"{Collection}/{id}/revisions", Revisions)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Get, $"{Collection}/x/revisions", Revisions)).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await Send(HttpMethod.Get, $"{Collection}/{id}/revisions/2/document", Document)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Get, $"{Collection}/{id}/revisions/9/document", Document)).StatusCode);

        Assert.Equal(HttpStatusCode.Created, (await Send(HttpMethod.Post, $"{Collection}/{id}/revisions/1/restore", Restore, JsonContent.Create(new { baseRevision = 2 }))).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(HttpMethod.Post, $"{Collection}/{id}/revisions/1/restore", Restore, JsonContent.Create(new { baseRevision = 2 }))).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Post, $"{Collection}/{id}/revisions/99/restore", Restore, JsonContent.Create(new { baseRevision = 3 }))).StatusCode);

        await _client.PatchAsync(new Uri($"{Collection}/{id}", UriKind.Relative), JsonContent.Create(new { archived = true }));
        Assert.Equal(HttpStatusCode.Conflict, (await Send(HttpMethod.Post, $"{Collection}/{id}/revisions?baseRevision=3&kind=manual", Revisions, Raw(changed))).StatusCode);
    }

    [Fact]
    public async Task OverviewAndDelete_Responses()
    {
        var created = await _client.PostAsync(new Uri($"{Collection}?name=Shop&kind=create", UriKind.Relative), Raw(Minimal));
        var id = (await created.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString();

        var overview = await Send(HttpMethod.Get, Overview, Overview);
        Assert.Equal(HttpStatusCode.OK, overview.StatusCode);
        var entry = (await overview.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("projects").EnumerateArray().Single(p => p.GetProperty("id").GetString() == id);
        Assert.Equal(1, entry.GetProperty("revisions").GetInt32());

        Assert.Equal(HttpStatusCode.NoContent, (await Send(HttpMethod.Delete, $"{Collection}/{id}", Item)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Delete, $"{Collection}/{id}", Item)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(HttpMethod.Delete, $"{Collection}/x", Item)).StatusCode);
    }

    [Fact]
    public async Task Unauthorized_Response()
    {
        using var anonymous = _factory.CreateServiceClient();
        var response = await anonymous.GetAsync(new Uri(Collection, UriKind.Relative));
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        await Contract.AssertResponseAsync(Collection, "GET", response);
    }
}
