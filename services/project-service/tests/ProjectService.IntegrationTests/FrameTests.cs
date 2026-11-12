using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using ProjectService.Api.Hosting;
using ProjectService.IntegrationTests.Support;

namespace ProjectService.IntegrationTests;

/// <summary>
/// T014: the service frame. Service credential (research R9, Constitution IV.1), error envelope
/// (III.6), correlation IDs and JSON logs (VII.2), health (VII.1).
/// </summary>
public sealed class FrameTests : IDisposable
{
    private readonly ServiceFactory _factory = new();

    public FrameTests()
    {
        _factory.ExtraEndpoints.Add(endpoints =>
        {
            endpoints.MapGet("/test/throw", (HttpContext _) =>
                throw new InvalidOperationException("secret detail that must not leak"));
            endpoints.MapPost("/test/echo", (EchoBody body) => Results.Ok(body));
        });
    }

    public void Dispose() => _factory.Dispose();

    private sealed record EchoBody(string Value);

    private static async Task<JsonElement> Envelope(HttpResponseMessage response)
    {
        Assert.Equal("application/json", response.Content.Headers.ContentType?.MediaType);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(JsonValueKind.String, body.GetProperty("code").ValueKind);
        Assert.False(string.IsNullOrWhiteSpace(body.GetProperty("message").GetString()));
        Assert.False(string.IsNullOrWhiteSpace(body.GetProperty("correlationId").GetString()));
        return body;
    }

    [Fact]
    public void Start_WritesAFreshServiceCredential()
    {
        var token = _factory.ServiceToken;
        Assert.Matches("^[A-Za-z0-9_-]{43}$", token);
        if (!OperatingSystem.IsWindows())
        {
            Assert.Equal(UnixFileMode.UserRead, File.GetUnixFileMode(_factory.CallerTokenFile("gateway")));
        }
    }

    [Fact]
    public async Task Request_WithoutServiceCredential_Gets401BeforeAnythingElse()
    {
        using var client = _factory.CreateClient();
        var response = await client.GetAsync(new Uri("/api/v1/projects", UriKind.Relative));
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Equal("SERVICE_UNAUTHORIZED", (await Envelope(response)).GetProperty("code").GetString());

        var unknown = await client.GetAsync(new Uri("/no/such/path", UriKind.Relative));
        Assert.Equal(HttpStatusCode.Unauthorized, unknown.StatusCode);
    }

    [Theory]
    [InlineData("")]
    [InlineData("wrong")]
    [InlineData("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")]
    public async Task Request_WithWrongServiceCredential_Gets401(string token)
    {
        using var client = _factory.CreateClient();
        client.DefaultRequestHeaders.TryAddWithoutValidation(ServiceCredential.HeaderName, token);
        var response = await client.GetAsync(new Uri("/api/v1/projects", UriKind.Relative));
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Equal("SERVICE_UNAUTHORIZED", (await Envelope(response)).GetProperty("code").GetString());
    }

    [Fact]
    public async Task Health_NeedsNoCredential()
    {
        using var client = _factory.CreateClient();
        var live = await client.GetAsync(new Uri("/health/live", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, live.StatusCode);
        var body = await live.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("ok", body.GetProperty("status").GetString());
        Assert.Equal("schemaforge-project-service", body.GetProperty("service").GetString());
    }

    [Fact]
    public async Task Ready_Is503WhileTheDatabaseIsUnreachable()
    {
        using var client = _factory.CreateClient();
        var ready = await client.GetAsync(new Uri("/health/ready", UriKind.Relative));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, ready.StatusCode);
    }

    [Fact]
    public async Task UnknownPath_WithCredential_Gets404Envelope()
    {
        using var client = _factory.CreateTrustedClient();
        var response = await client.GetAsync(new Uri("/api/v1/nothing", UriKind.Relative));
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Equal("NOT_FOUND", (await Envelope(response)).GetProperty("code").GetString());
    }

    [Fact]
    public async Task UnexpectedError_Gets500WithoutDetails()
    {
        using var client = _factory.CreateTrustedClient();
        var response = await client.GetAsync(new Uri("/test/throw", UriKind.Relative));
        Assert.Equal(HttpStatusCode.InternalServerError, response.StatusCode);
        Assert.Equal("INTERNAL_ERROR", (await Envelope(response)).GetProperty("code").GetString());
        Assert.DoesNotContain("secret detail", await response.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        Assert.DoesNotContain("secret detail", _factory.Logs.ToString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task WrongContentType_Gets415Envelope()
    {
        using var client = _factory.CreateTrustedClient();
        using var content = new StringContent("{\"value\":\"x\"}", Encoding.UTF8, "text/plain");
        var response = await client.PostAsync(new Uri("/test/echo", UriKind.Relative), content);
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, response.StatusCode);
        Assert.Equal("UNSUPPORTED_MEDIA_TYPE", (await Envelope(response)).GetProperty("code").GetString());
    }

    [Fact]
    public async Task MalformedJson_Gets400Envelope()
    {
        using var client = _factory.CreateTrustedClient();
        using var content = new StringContent("{ not json", Encoding.UTF8, "application/json");
        var response = await client.PostAsync(new Uri("/test/echo", UriKind.Relative), content);
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("VALIDATION_FAILED", (await Envelope(response)).GetProperty("code").GetString());
    }

    [Fact]
    public async Task OversizedBody_Gets413Envelope()
    {
        using var client = _factory.CreateTrustedClient();
        using var content = new ByteArrayContent(new byte[ServiceSettings.MaxDocumentBytes + 1]);
        content.Headers.ContentType = new("application/json");
        var response = await client.PostAsync(new Uri("/test/echo", UriKind.Relative), content);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, response.StatusCode);
        Assert.Equal("DOCUMENT_TOO_LARGE", (await Envelope(response)).GetProperty("code").GetString());
    }

    [Theory]
    [InlineData("corr-1.A_b", "corr-1.A_b")]
    [InlineData("has space", null)]
    [InlineData("", null)]
    public async Task CorrelationId_IsKeptWhenWellFormedAndEchoed(string sent, string? expected)
    {
        using var client = _factory.CreateTrustedClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/nothing");
        request.Headers.TryAddWithoutValidation("X-Request-ID", sent);
        var response = await client.SendAsync(request);
        var echoed = Assert.Single(response.Headers.GetValues("X-Request-ID"));
        if (expected is null)
        {
            Assert.NotEqual(sent, echoed);
            Assert.Matches("^[A-Za-z0-9._-]{1,64}$", echoed);
        }
        else
        {
            Assert.Equal(expected, echoed);
        }

        Assert.Equal(echoed, (await Envelope(response)).GetProperty("correlationId").GetString());
    }

    [Fact]
    public async Task EveryRequest_LogsOneJsonLineWithCorrelationIdAndNoQuery()
    {
        using var client = _factory.CreateTrustedClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/nothing?email=ana%40example.com");
        request.Headers.Add("X-Request-ID", "log-check-1");
        await client.SendAsync(request);

        var lines = _factory.Logs.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries);
        var records = lines.Select(line => JsonDocument.Parse(line).RootElement).ToList();
        var requestLines = records
            .Where(r => r.GetProperty("msg").GetString() == "request"
                && r.TryGetProperty("correlationId", out var id) && id.GetString() == "log-check-1")
            .ToList();
        var line = Assert.Single(requestLines);
        Assert.Equal("/api/v1/nothing", line.GetProperty("path").GetString());
        Assert.Equal(404, line.GetProperty("status").GetInt32());
        Assert.Equal("GET", line.GetProperty("method").GetString());
        Assert.Equal("schemaforge-project-service", line.GetProperty("service").GetString());
        Assert.True(line.TryGetProperty("time", out _));
        Assert.Equal("info", line.GetProperty("level").GetString());
        Assert.DoesNotContain("example.com", _factory.Logs.ToString(), StringComparison.Ordinal);
    }
}
