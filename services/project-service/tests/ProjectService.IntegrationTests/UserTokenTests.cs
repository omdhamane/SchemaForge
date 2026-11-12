using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ProjectService.IntegrationTests.Support;

namespace ProjectService.IntegrationTests;

/// <summary>
/// T048 (FR-041, FR-042, IV.1; research R4, R9): project-service checks the service credential
/// first, then the user's access token itself, on every request. Until the project endpoints exist
/// (US2), an accepted request ends as 404 NOT_FOUND.
/// </summary>
public sealed class UserTokenTests : IDisposable
{
    private readonly ServiceFactory _factory = new();
    private readonly TestKeys _key = new("kid-1");
    private readonly Guid _user = Guid.CreateVersion7();

    public UserTokenTests()
    {
        _factory.Settings["SF_JWKS_RELOAD_SECONDS"] = "0";
        _key.WriteJwks(_factory.JwksFile);
    }

    public void Dispose()
    {
        _factory.Dispose();
        _key.Dispose();
    }

    private async Task<(HttpStatusCode Status, string? Code)> Get(string? token, bool serviceCredential = true)
    {
        using var client = serviceCredential ? _factory.CreateServiceClient() : _factory.CreateClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/projects/not-a-uuid");
        if (token is not null)
        {
            request.Headers.TryAddWithoutValidation("Authorization", $"Bearer {token}");
        }

        var response = await client.SendAsync(request);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        return (response.StatusCode, body.GetProperty("code").GetString());
    }

    [Fact]
    public async Task MissingServiceCredential_IsCheckedFirst()
    {
        Assert.Equal((HttpStatusCode.Unauthorized, "SERVICE_UNAUTHORIZED"), await Get(_key.Token(_user), serviceCredential: false));
        Assert.Equal((HttpStatusCode.Unauthorized, "SERVICE_UNAUTHORIZED"), await Get(null, serviceCredential: false));
    }

    [Fact]
    public async Task ValidToken_IsAccepted()
    {
        Assert.Equal((HttpStatusCode.NotFound, "PROJECT_NOT_FOUND"), await Get(_key.Token(_user)));
    }

    public static TheoryData<string> RefusedKinds() =>
        new("missing", "garbage", "none", "hs256", "wrong-issuer", "wrong-audience", "unknown-key");

    [Theory]
    [MemberData(nameof(RefusedKinds))]
    public async Task InvalidTokens_AreRefusedAsNotSignedIn(string kind)
    {
        using var stranger = new TestKeys("kid-stranger");
        var token = kind switch
        {
            "missing" => null,
            "garbage" => "a.b.c",
            "none" => TestKeys.UnsignedToken(_user),
            "hs256" => _key.Hs256Token(_user),
            "wrong-issuer" => _key.Token(_user, issuer: "someone-else"),
            "wrong-audience" => _key.Token(_user, audience: "another-api"),
            _ => stranger.Token(_user),
        };
        Assert.Equal((HttpStatusCode.Unauthorized, "NOT_SIGNED_IN"), await Get(token));
    }

    [Fact]
    public async Task ExpiredToken_IsRefusedAsExpired()
    {
        var token = _key.Token(_user, issuedAt: DateTimeOffset.UtcNow.AddMinutes(-20));
        Assert.Equal((HttpStatusCode.Unauthorized, "TOKEN_EXPIRED"), await Get(token));
    }

    [Fact]
    public async Task UnknownKid_ReloadsTheJwksFile()
    {
        using var next = new TestKeys("kid-2");
        Assert.Equal(HttpStatusCode.NotFound, (await Get(_key.Token(_user))).Status);
        next.WriteJwks(_factory.JwksFile);
        Assert.Equal(HttpStatusCode.NotFound, (await Get(next.Token(_user))).Status);
    }

    [Fact]
    public async Task MissingJwksFile_RefusesEveryToken_StaysReady_AndRecovers()
    {
        File.Delete(_factory.JwksFile);
        var token = _key.Token(_user);
        Assert.Equal((HttpStatusCode.Unauthorized, "NOT_SIGNED_IN"), await Get(token));
        Assert.Contains("\"msg\":\"jwks_unavailable\"", _factory.Logs.ToString(), StringComparison.Ordinal);

        // Readiness depends only on the database here (unreachable in this test), not on the key file.
        using var client = _factory.CreateClient();
        var ready = await client.GetAsync(new Uri("/health/ready", UriKind.Relative));
        var body = await ready.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(body.TryGetProperty("jwks", out _));

        _key.WriteJwks(_factory.JwksFile);
        Assert.Equal(HttpStatusCode.NotFound, (await Get(token)).Status);
    }
}

/// <summary>T048: the JWKS file is reloaded on an unknown key at most once per interval.</summary>
public sealed class JwksReloadIntervalTests : IDisposable
{
    private readonly ServiceFactory _factory = new();
    private readonly TestKeys _key = new("kid-a");

    public JwksReloadIntervalTests()
    {
        _factory.Settings["SF_JWKS_RELOAD_SECONDS"] = "3600";
        _key.WriteJwks(_factory.JwksFile);
    }

    public void Dispose()
    {
        _factory.Dispose();
        _key.Dispose();
    }

    [Fact]
    public async Task ReloadsAreRateLimited()
    {
        using var client = _factory.CreateServiceClient();
        using var first = new HttpRequestMessage(HttpMethod.Get, "/api/v1/projects/not-a-uuid");
        first.Headers.Authorization = new("Bearer", _key.Token(Guid.CreateVersion7()));
        Assert.Equal(HttpStatusCode.NotFound, (await client.SendAsync(first)).StatusCode);

        using var next = new TestKeys("kid-b");
        next.WriteJwks(_factory.JwksFile, _key);
        using var second = new HttpRequestMessage(HttpMethod.Get, "/api/v1/projects/not-a-uuid");
        second.Headers.Authorization = new("Bearer", next.Token(Guid.CreateVersion7()));
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.SendAsync(second)).StatusCode);
    }
}
