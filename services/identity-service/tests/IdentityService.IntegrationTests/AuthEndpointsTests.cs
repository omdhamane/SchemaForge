using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using IdentityService.IntegrationTests.Support;

namespace IdentityService.IntegrationTests;

/// <summary>
/// T035: every row of contracts/api.md §3 against the real database (FR-001 – FR-005). Each test
/// uses its own emails and client address, so the shared database needs no cleanup.
/// </summary>
public sealed class AuthEndpointsTests : IDisposable
{
    private const string Password = "a long and unusual passphrase";
    private readonly ServiceFactory _factory;
    private readonly string _client = $"10.{Random.Shared.Next(1, 250)}.{Random.Shared.Next(1, 250)}.{Random.Shared.Next(1, 250)}";

    public AuthEndpointsTests(PostgresFixture database)
    {
        _factory = new ServiceFactory().UseDatabase(database);
    }

    public void Dispose() => _factory.Dispose();

    private static string NewEmail(string prefix = "user") => $"{prefix}-{Guid.NewGuid():N}@example.com";

    private HttpClient Client(string? address = null) => _factory.CreateGatewayClient(address ?? _client);

    private static StringContent Json(object body) => new(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");

    private static async Task<JsonElement> Body(HttpResponseMessage response) =>
        await response.Content.ReadFromJsonAsync<JsonElement>();

    private static string? SessionCookie(HttpResponseMessage response) =>
        response.Headers.TryGetValues("Set-Cookie", out var values)
            ? values.FirstOrDefault(v => v.StartsWith("sf_session=", StringComparison.Ordinal))
            : null;

    private static string CookieValue(string setCookie) => setCookie.Split(';')[0]["sf_session=".Length..];

    private static async Task<HttpResponseMessage> Post(HttpClient client, string path, object? body = null, string? cookie = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = Json(body ?? new { }) };
        if (cookie is not null)
        {
            request.Headers.Add("Cookie", $"sf_session={cookie}");
        }

        return await client.SendAsync(request);
    }

    [Fact]
    public async Task SignUp_CreatesTheAccount_SignsIn_AndSetsTheSessionCookie()
    {
        using var client = Client();
        var email = NewEmail("Ana");
        var response = await Post(client, "/api/v1/auth/sign-up", new { email = $"  {email}  ", password = Password });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var body = await Body(response);
        Assert.False(string.IsNullOrEmpty(body.GetProperty("accessToken").GetString()));
        Assert.True(DateTimeOffset.Parse(body.GetProperty("expiresAt").GetString()!, System.Globalization.CultureInfo.InvariantCulture) > DateTimeOffset.UtcNow.AddMinutes(14));
        Assert.Equal(email, body.GetProperty("user").GetProperty("email").GetString());
        Assert.True(Guid.TryParse(body.GetProperty("user").GetProperty("id").GetString(), out _));

        var cookie = SessionCookie(response);
        Assert.NotNull(cookie);
        Assert.Matches("^sf_session=[A-Za-z0-9_-]{43};", cookie);
        Assert.Contains("max-age=604800", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("path=/api/v1/auth", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("secure", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=strict", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task SignUp_WithATakenEmailInAnotherCase_Is409()
    {
        using var client = Client();
        var email = NewEmail();
        Assert.Equal(HttpStatusCode.Created, (await Post(client, "/api/v1/auth/sign-up", new { email, password = Password })).StatusCode);
        var again = await Post(client, "/api/v1/auth/sign-up", new { email = " " + email.ToUpperInvariant() + " ", password = Password });
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
        var body = await Body(again);
        Assert.Equal("EMAIL_UNAVAILABLE", body.GetProperty("code").GetString());
        Assert.Equal("This email can't be used to create an account. If it's yours, sign in.", body.GetProperty("message").GetString());
        Assert.Null(SessionCookie(again));
    }

    [Theory]
    [InlineData("not-an-email", Password, "EMAIL_INVALID", "/email")]
    [InlineData("ok@example.com", "short", "PASSWORD_LENGTH", "/password")]
    [InlineData("ok@example.com", "password1234", "PASSWORD_COMMON", "/password")]
    [InlineData("not-an-email", "short", "EMAIL_INVALID", "/email")]
    public async Task SignUp_ValidatesInTheContractOrder(string email, string password, string code, string path)
    {
        using var client = Client();
        var response = await Post(client, "/api/v1/auth/sign-up", new { email, password });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        var body = await Body(response);
        Assert.Equal(code, body.GetProperty("code").GetString());
        Assert.Equal(path, body.GetProperty("path").GetString());
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("{\"email\": 1, \"password\": \"x\"}")]
    [InlineData("[]")]
    public async Task SignUp_WithAMalformedBody_IsRefused(string json)
    {
        using var client = Client();
        using var content = new StringContent(json, Encoding.UTF8, "application/json");
        var response = await client.PostAsync(new Uri("/api/v1/auth/sign-up", UriKind.Relative), content);
        Assert.True(response.StatusCode is HttpStatusCode.UnprocessableEntity or HttpStatusCode.BadRequest, response.StatusCode.ToString());
        Assert.Equal(JsonValueKind.String, (await Body(response)).GetProperty("code").ValueKind);
    }

    [Fact]
    public async Task SignUp_IsLimitedToFivePerClientPerHour()
    {
        using var client = Client();
        for (var i = 0; i < 5; i++)
        {
            Assert.Equal(HttpStatusCode.Created, (await Post(client, "/api/v1/auth/sign-up", new { email = NewEmail(), password = Password })).StatusCode);
        }

        var limited = await Post(client, "/api/v1/auth/sign-up", new { email = NewEmail(), password = Password });
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.Equal("SIGN_UP_LIMITED", (await Body(limited)).GetProperty("code").GetString());
        Assert.True(int.Parse(limited.Headers.GetValues("Retry-After").Single(), System.Globalization.CultureInfo.InvariantCulture) > 3500);
    }

    [Fact]
    public async Task SignIn_WithTheRightPassword_StartsASession()
    {
        using var client = Client();
        var email = NewEmail();
        await Post(client, "/api/v1/auth/sign-up", new { email, password = Password });
        var response = await Post(client, "/api/v1/auth/sign-in", new { email = email.ToUpperInvariant(), password = Password });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.NotNull(SessionCookie(response));
        Assert.Equal(email, (await Body(response)).GetProperty("user").GetProperty("email").GetString());
    }

    [Fact]
    public async Task SignIn_WrongPasswordAndUnknownEmail_GetIdenticalAnswers()
    {
        using var client = Client();
        var email = NewEmail();
        await Post(client, "/api/v1/auth/sign-up", new { email, password = Password });
        var wrong = await Post(client, "/api/v1/auth/sign-in", new { email, password = "not the password at all" });
        var unknown = await Post(client, "/api/v1/auth/sign-in", new { email = NewEmail("ghost"), password = Password });

        Assert.Equal(HttpStatusCode.Unauthorized, wrong.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, unknown.StatusCode);
        var a = await Body(wrong);
        var b = await Body(unknown);
        Assert.Equal("INVALID_CREDENTIALS", a.GetProperty("code").GetString());
        Assert.Equal(Strip(a), Strip(b));
        Assert.Equal("Email or password is incorrect.", a.GetProperty("message").GetString());
    }

    private static string Strip(JsonElement body) =>
        JsonSerializer.Serialize(body.EnumerateObject().Where(p => p.Name != "correlationId").ToDictionary(p => p.Name, p => p.Value.ToString()));

    [Fact]
    public async Task SignIn_AfterFiveFailures_IsLockedEvenWithTheRightPassword()
    {
        using var client = Client();
        var email = NewEmail();
        await Post(client, "/api/v1/auth/sign-up", new { email, password = Password });
        for (var i = 0; i < 5; i++)
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await Post(client, "/api/v1/auth/sign-in", new { email, password = "wrong password number " + i })).StatusCode);
        }

        var locked = await Post(client, "/api/v1/auth/sign-in", new { email, password = Password });
        Assert.Equal(HttpStatusCode.TooManyRequests, locked.StatusCode);
        var body = await Body(locked);
        Assert.Equal("SIGN_IN_LOCKED", body.GetProperty("code").GetString());
        Assert.Equal("Too many attempts. Try again in 15 minutes.", body.GetProperty("message").GetString());
        var retry = int.Parse(locked.Headers.GetValues("Retry-After").Single(), System.Globalization.CultureInfo.InvariantCulture);
        Assert.InRange(retry, 800, 900);
        Assert.Null(SessionCookie(locked));
    }

    [Fact]
    public async Task SignIn_LocksAnUnknownEmailTheSameWay()
    {
        using var client = Client();
        var ghost = NewEmail("ghost");
        for (var i = 0; i < 5; i++)
        {
            await Post(client, "/api/v1/auth/sign-in", new { email = ghost, password = Password });
        }

        var locked = await Post(client, "/api/v1/auth/sign-in", new { email = ghost, password = Password });
        Assert.Equal(HttpStatusCode.TooManyRequests, locked.StatusCode);
        Assert.Equal("SIGN_IN_LOCKED", (await Body(locked)).GetProperty("code").GetString());
    }

    [Fact]
    public async Task SignIn_LocksAClientAfterTwentyFailures()
    {
        using var client = Client();
        for (var i = 0; i < 20; i++)
        {
            await Post(client, "/api/v1/auth/sign-in", new { email = NewEmail("probe"), password = Password });
        }

        var locked = await Post(client, "/api/v1/auth/sign-in", new { email = NewEmail("fresh"), password = Password });
        Assert.Equal(HttpStatusCode.TooManyRequests, locked.StatusCode);
        using var other = Client("192.0.2.77");
        Assert.Equal(HttpStatusCode.Unauthorized, (await Post(other, "/api/v1/auth/sign-in", new { email = NewEmail("fresh"), password = Password })).StatusCode);
    }

    [Fact]
    public async Task Refresh_RenewsTheTokenAndKeepsTheCookie()
    {
        using var client = Client();
        var signUp = await Post(client, "/api/v1/auth/sign-up", new { email = NewEmail(), password = Password });
        var token = CookieValue(SessionCookie(signUp)!);
        var refreshed = await Post(client, "/api/v1/auth/refresh", cookie: token);
        Assert.Equal(HttpStatusCode.OK, refreshed.StatusCode);
        Assert.Equal(token, CookieValue(SessionCookie(refreshed)!));
        Assert.False(string.IsNullOrEmpty((await Body(refreshed)).GetProperty("accessToken").GetString()));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("not-a-session")]
    public async Task Refresh_WithoutAValidSession_Is401AndClearsTheCookie(string? cookie)
    {
        using var client = Client();
        var response = await Post(client, "/api/v1/auth/refresh", cookie: cookie);
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Equal("SESSION_EXPIRED", (await Body(response)).GetProperty("code").GetString());
        Assert.Contains("max-age=0", SessionCookie(response)!, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task SignOut_EndsTheSession_IsIdempotent_AndClearsTheCookie()
    {
        using var client = Client();
        var signUp = await Post(client, "/api/v1/auth/sign-up", new { email = NewEmail(), password = Password });
        var token = CookieValue(SessionCookie(signUp)!);

        var signOut = await Post(client, "/api/v1/auth/sign-out", cookie: token);
        Assert.Equal(HttpStatusCode.NoContent, signOut.StatusCode);
        Assert.Contains("max-age=0", SessionCookie(signOut)!, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(HttpStatusCode.NoContent, (await Post(client, "/api/v1/auth/sign-out", cookie: token)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Post(client, "/api/v1/auth/sign-out")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Post(client, "/api/v1/auth/refresh", cookie: token)).StatusCode);
    }

    [Fact]
    public async Task Me_NeedsAValidAccessToken()
    {
        using var client = Client();
        var email = NewEmail();
        var signUp = await Body(await Post(client, "/api/v1/auth/sign-up", new { email, password = Password }));

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(new Uri("/api/v1/auth/me", UriKind.Relative))).StatusCode);

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/auth/me");
        request.Headers.Authorization = new("Bearer", signUp.GetProperty("accessToken").GetString());
        var me = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, me.StatusCode);
        var body = await Body(me);
        Assert.Equal(email, body.GetProperty("email").GetString());
        Assert.Equal(signUp.GetProperty("user").GetProperty("id").GetString(), body.GetProperty("id").GetString());
    }

    [Fact]
    public async Task ClientAddress_IsOnlyUsedFromTheGateway()
    {
        // Without the service credential nothing is processed, so a forged address can't be used.
        using var untrusted = _factory.CreateClient();
        untrusted.DefaultRequestHeaders.Add("X-SF-Client-Address", "203.0.113.9");
        var response = await Post(untrusted, "/api/v1/auth/sign-in", new { email = NewEmail(), password = Password });
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Equal("SERVICE_UNAUTHORIZED", (await Body(response)).GetProperty("code").GetString());
    }

    [Fact]
    public async Task Ready_ReportsTheDefaultLimitsAndThePublishedKey()
    {
        using var client = _factory.CreateClient();
        var ready = await client.GetAsync(new Uri("/health/ready", UriKind.Relative));
        Assert.Equal(HttpStatusCode.OK, ready.StatusCode);
        var limits = (await Body(ready)).GetProperty("limits");
        Assert.Equal(5, limits.GetProperty("signUpPerHour").GetInt32());
        Assert.Equal(20, limits.GetProperty("signInClientFailures").GetInt32());
        Assert.True(File.Exists(_factory.JwksFile));
    }
}

/// <summary>T035: configured per-client limits (research R7); a fresh host per test.</summary>
public sealed class ConfiguredLimitsTests(PostgresFixture database)
{
    [Fact]
    public async Task ConfiguredLimits_AreHonouredAndReported()
    {
        using var factory = new ServiceFactory().UseDatabase(database);
        factory.Settings["SF_SIGN_UP_LIMIT_PER_HOUR"] = "1000";
        factory.Settings["SF_SIGN_IN_CLIENT_FAILURE_LIMIT"] = "1000";
        using var client = factory.CreateClient();
        var limits = (await (await client.GetAsync(new Uri("/health/ready", UriKind.Relative))).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("limits");
        Assert.Equal(1000, limits.GetProperty("signUpPerHour").GetInt32());
        Assert.Equal(1000, limits.GetProperty("signInClientFailures").GetInt32());

        using var gateway = factory.CreateGatewayClient("198.51.100.4");
        for (var i = 0; i < 6; i++)
        {
            using var content = new StringContent(JsonSerializer.Serialize(new { email = $"limit-{Guid.NewGuid():N}@example.com", password = "a long and unusual passphrase" }), Encoding.UTF8, "application/json");
            Assert.Equal(HttpStatusCode.Created, (await gateway.PostAsync(new Uri("/api/v1/auth/sign-up", UriKind.Relative), content)).StatusCode);
        }
    }

    [Theory]
    [InlineData("SF_SIGN_UP_LIMIT_PER_HOUR", "0")]
    [InlineData("SF_SIGN_UP_LIMIT_PER_HOUR", "-1")]
    [InlineData("SF_SIGN_IN_CLIENT_FAILURE_LIMIT", "lots")]
    public void InvalidLimits_StopTheServiceAtStart(string key, string value)
    {
        using var factory = new ServiceFactory().UseDatabase(database);
        factory.Settings[key] = value;
        Assert.ThrowsAny<Exception>(() => factory.CreateClient());
    }
}
