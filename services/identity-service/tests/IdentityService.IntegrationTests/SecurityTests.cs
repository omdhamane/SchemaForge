using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using IdentityService.Infrastructure.Tokens;
using IdentityService.IntegrationTests.Support;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace IdentityService.IntegrationTests;

/// <summary>
/// T036 (Constitution V.6, FR-003, FR-045): timing parity of sign-in, log redaction, security
/// events, and forged tokens on <c>/me</c>.
/// </summary>
public sealed class SecurityTests(PostgresFixture database)
{
    private const string Password = "a long and unusual passphrase";

    private static StringContent Json(object body) => new(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");

    private static ServiceFactory Relaxed(PostgresFixture database)
    {
        var factory = new ServiceFactory().UseDatabase(database);
        factory.Settings["SF_SIGN_UP_LIMIT_PER_HOUR"] = "1000";
        factory.Settings["SF_SIGN_IN_CLIENT_FAILURE_LIMIT"] = "1000";
        return factory;
    }

    [Fact]
    public async Task SignIn_UnknownAndKnownEmail_TakeTheSameTime()
    {
        using var factory = Relaxed(database);
        using var client = factory.CreateGatewayClient("192.0.2.10");
        const int Runs = 50;
        var known = new List<string>();
        for (var i = 0; i < Runs; i++)
        {
            var email = $"timing-{Guid.NewGuid():N}@example.com";
            await client.PostAsync(new Uri("/api/v1/auth/sign-up", UriKind.Relative), Json(new { email, password = Password }));
            known.Add(email);
        }

        // Warm up both paths once.
        await client.PostAsync(new Uri("/api/v1/auth/sign-in", UriKind.Relative), Json(new { email = $"warm-{Guid.NewGuid():N}@example.com", password = Password }));

        var knownTimes = new List<double>();
        var unknownTimes = new List<double>();
        for (var i = 0; i < Runs; i++)
        {
            // Interleaved, each email used once, so no email is ever locked.
            knownTimes.Add(await Time(client, known[i]));
            unknownTimes.Add(await Time(client, $"ghost-{Guid.NewGuid():N}@example.com"));
        }

        var knownMedian = Median(knownTimes);
        var unknownMedian = Median(unknownTimes);
        var difference = Math.Abs(knownMedian - unknownMedian) / Math.Max(knownMedian, unknownMedian);
        Assert.True(difference < 0.20, $"median known {knownMedian:F1} ms, unknown {unknownMedian:F1} ms, difference {difference:P0}");
    }

    private static async Task<double> Time(HttpClient client, string email)
    {
        var started = Stopwatch.GetTimestamp();
        var response = await client.PostAsync(new Uri("/api/v1/auth/sign-in", UriKind.Relative), Json(new { email, password = "not the right password" }));
        var elapsed = Stopwatch.GetElapsedTime(started).TotalMilliseconds;
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        return elapsed;
    }

    private static double Median(List<double> values)
    {
        var sorted = values.Order().ToList();
        return (sorted[(sorted.Count - 1) / 2] + sorted[sorted.Count / 2]) / 2;
    }

    [Fact]
    public async Task Logs_NeverContainEmailsPasswordsTokensOrCookies_AndCarryTheSecurityEvents()
    {
        using var factory = new ServiceFactory().UseDatabase(database);
        using var client = factory.CreateGatewayClient("192.0.2.20");
        var email = $"Secret.Person-{Guid.NewGuid():N}@Example.com";
        const string SecretPassword = "my secret passphrase 9071";

        var signUp = await client.PostAsync(new Uri("/api/v1/auth/sign-up", UriKind.Relative), Json(new { email, password = SecretPassword }));
        var session = await signUp.Content.ReadFromJsonAsync<JsonElement>();
        var accessToken = session.GetProperty("accessToken").GetString()!;
        var cookie = signUp.Headers.GetValues("Set-Cookie").First().Split(';')[0];

        await client.PostAsync(new Uri("/api/v1/auth/sign-in", UriKind.Relative), Json(new { email, password = "wrong " + SecretPassword }));
        await client.PostAsync(new Uri("/api/v1/auth/sign-in", UriKind.Relative), Json(new { email, password = SecretPassword }));
        using (var me = new HttpRequestMessage(HttpMethod.Get, "/api/v1/auth/me"))
        {
            me.Headers.Authorization = new("Bearer", accessToken);
            await client.SendAsync(me);
        }

        foreach (var path in new[] { "/api/v1/auth/refresh", "/api/v1/auth/sign-out" })
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = Json(new { }) };
            request.Headers.Add("Cookie", cookie);
            await client.SendAsync(request);
        }

        var logs = factory.Logs.ToString();
        foreach (var secret in new[] { email, email.ToLowerInvariant(), SecretPassword, accessToken, cookie["sf_session=".Length..] })
        {
            Assert.DoesNotContain(secret, logs, StringComparison.Ordinal);
        }

        var events = logs.Split('\n', StringSplitOptions.RemoveEmptyEntries)
            .Select(line => JsonDocument.Parse(line).RootElement)
            .Where(line => line.GetProperty("logger").GetString() == "IdentityService.Security")
            .ToList();
        var names = events.Select(e => e.GetProperty("msg").GetString()).ToList();
        Assert.Equal(["sign_up", "sign_in_failed", "sign_in_succeeded", "signed_out"], names);
        var userId = session.GetProperty("user").GetProperty("id").GetString();
        Assert.Equal(userId, events[0].GetProperty("userId").GetString());
        Assert.Matches("^[0-9a-f]{12}$", events[1].GetProperty("emailKey").GetString());
        Assert.Equal("192.0.2.20", events[1].GetProperty("clientAddress").GetString());
        Assert.Equal(userId, events[3].GetProperty("userId").GetString());
    }

    [Fact]
    public async Task LockAndLimitRefusals_AreLogged()
    {
        using var factory = new ServiceFactory().UseDatabase(database);
        using var client = factory.CreateGatewayClient($"192.0.2.{Random.Shared.Next(100, 200)}");
        var ghost = $"ghost-{Guid.NewGuid():N}@example.com";
        for (var i = 0; i < 6; i++)
        {
            await client.PostAsync(new Uri("/api/v1/auth/sign-in", UriKind.Relative), Json(new { email = ghost, password = Password }));
        }

        for (var i = 0; i < 6; i++)
        {
            await client.PostAsync(new Uri("/api/v1/auth/sign-up", UriKind.Relative), Json(new { email = $"many-{Guid.NewGuid():N}@example.com", password = Password }));
        }

        var logs = factory.Logs.ToString();
        Assert.Contains("\"msg\":\"sign_in_locked\"", logs, StringComparison.Ordinal);
        Assert.Contains("\"msg\":\"sign_up_limited\"", logs, StringComparison.Ordinal);
    }

    public static TheoryData<string> ForgedTokenKinds() => new("none", "hs256", "expired", "wrong-audience", "other-key", "garbage");

    [Theory]
    [MemberData(nameof(ForgedTokenKinds))]
    public async Task Me_RefusesForgedTokens(string kind)
    {
        using var factory = new ServiceFactory().UseDatabase(database);
        using var client = factory.CreateGatewayClient($"198.18.{Random.Shared.Next(1, 250)}.{Random.Shared.Next(1, 250)}");
        var signUp = await (await client.PostAsync(new Uri("/api/v1/auth/sign-up", UriKind.Relative), Json(new { email = $"forge-{Guid.NewGuid():N}@example.com", password = Password }))).Content.ReadFromJsonAsync<JsonElement>();
        var userId = Guid.Parse(signUp.GetProperty("user").GetProperty("id").GetString()!);
        var issuer = factory.Services.GetRequiredService<Es256TokenIssuer>();

        var token = kind switch
        {
            "none" => new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
            {
                Issuer = Es256TokenIssuer.Issuer,
                Audience = Es256TokenIssuer.Audience,
                Claims = new Dictionary<string, object> { ["sub"] = userId.ToString() },
                Expires = DateTime.UtcNow.AddMinutes(10),
            }),
            "hs256" => new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
            {
                Issuer = Es256TokenIssuer.Issuer,
                Audience = Es256TokenIssuer.Audience,
                Claims = new Dictionary<string, object> { ["sub"] = userId.ToString() },
                Expires = DateTime.UtcNow.AddMinutes(10),
                SigningCredentials = new SigningCredentials(
                    new SymmetricSecurityKey(Encoding.UTF8.GetBytes(issuer.PublicJwk()["x"].PadRight(64, 'x'))) { KeyId = issuer.KeyId },
                    SecurityAlgorithms.HmacSha256),
            }),
            "expired" => issuer.Issue(userId, Guid.CreateVersion7(), DateTimeOffset.UtcNow.AddMinutes(-20), Es256TokenIssuer.Audience).Token,
            "wrong-audience" => issuer.Issue(userId, Guid.CreateVersion7(), DateTimeOffset.UtcNow, "another-api").Token,
            "other-key" => OtherKeyToken(userId),
            _ => "not.a.token",
        };

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/auth/me");
        request.Headers.TryAddWithoutValidation("Authorization", $"Bearer {token}");
        var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        var code = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString();
        Assert.Equal(kind == "expired" ? "TOKEN_EXPIRED" : "NOT_SIGNED_IN", code);
    }

    private static string OtherKeyToken(Guid userId)
    {
        using var stranger = new Es256TokenIssuer(TimeProvider.System);
        return stranger.Issue(userId, Guid.CreateVersion7()).Token;
    }
}
