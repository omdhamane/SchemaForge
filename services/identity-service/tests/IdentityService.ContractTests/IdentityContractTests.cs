using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using IdentityService.IntegrationTests.Support;

namespace IdentityService.ContractTests;

/// <summary>
/// T037 (Constitution V.4): every response the identity scenarios produce matches
/// packages/contracts/openapi/identity.v1.yaml: documented status, headers and body schema.
/// </summary>
public sealed class IdentityContractTests : IDisposable
{
    private const string Password = "a long and unusual passphrase";
    private static readonly OpenApiContract Contract = OpenApiContract.Load(
        Path.Combine(RepoPaths.Root, "packages", "contracts", "openapi", "identity.v1.yaml"));

    private readonly ServiceFactory _factory;
    private readonly string _client = $"198.19.{Random.Shared.Next(1, 250)}.{Random.Shared.Next(1, 250)}";

    public IdentityContractTests(PostgresFixture database)
    {
        _factory = new ServiceFactory().UseDatabase(database);
    }

    public void Dispose() => _factory.Dispose();

    private static StringContent Json(object body) => new(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");

    private static string NewEmail() => $"contract-{Guid.NewGuid():N}@example.com";

    private static async Task<HttpResponseMessage> Send(HttpClient client, HttpMethod method, string path, object? body = null, string? cookie = null, string? bearer = null)
    {
        using var request = new HttpRequestMessage(method, path);
        if (method == HttpMethod.Post)
        {
            request.Content = Json(body ?? new { });
        }

        if (cookie is not null)
        {
            request.Headers.Add("Cookie", cookie);
        }

        if (bearer is not null)
        {
            request.Headers.TryAddWithoutValidation("Authorization", $"Bearer {bearer}");
        }

        var response = await client.SendAsync(request);
        await Contract.AssertResponseAsync(path, method.Method, response);
        return response;
    }

    [Fact]
    public async Task SignUp_Responses()
    {
        using var client = _factory.CreateGatewayClient(_client);
        var email = NewEmail();
        Assert.Equal(HttpStatusCode.Created, (await Send(client, HttpMethod.Post, "/api/v1/auth/sign-up", new { email, password = Password })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Send(client, HttpMethod.Post, "/api/v1/auth/sign-up", new { email, password = Password })).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await Send(client, HttpMethod.Post, "/api/v1/auth/sign-up", new { email = "nope", password = Password })).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await Send(client, HttpMethod.Post, "/api/v1/auth/sign-up", new { email = NewEmail(), password = "short" })).StatusCode);
        for (var i = 0; i < 4; i++)
        {
            await Send(client, HttpMethod.Post, "/api/v1/auth/sign-up", new { email = NewEmail(), password = Password });
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, (await Send(client, HttpMethod.Post, "/api/v1/auth/sign-up", new { email = NewEmail(), password = Password })).StatusCode);
    }

    [Fact]
    public async Task UnsupportedMediaType_Response()
    {
        using var client = _factory.CreateGatewayClient(_client);
        using var content = new StringContent("email=a", Encoding.UTF8, "application/x-www-form-urlencoded");
        var response = await client.PostAsync(new Uri("/api/v1/auth/sign-in", UriKind.Relative), content);
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, response.StatusCode);
        await Contract.AssertResponseAsync("/api/v1/auth/sign-in", "POST", response);
    }

    [Fact]
    public async Task SignIn_Refresh_Me_SignOut_Responses()
    {
        using var client = _factory.CreateGatewayClient(_client);
        var email = NewEmail();
        await Send(client, HttpMethod.Post, "/api/v1/auth/sign-up", new { email, password = Password });

        var signIn = await Send(client, HttpMethod.Post, "/api/v1/auth/sign-in", new { email, password = Password });
        Assert.Equal(HttpStatusCode.OK, signIn.StatusCode);
        var cookie = signIn.Headers.GetValues("Set-Cookie").First().Split(';')[0];
        var token = (await signIn.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("accessToken").GetString();

        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Post, "/api/v1/auth/refresh", cookie: cookie)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Send(client, HttpMethod.Get, "/api/v1/auth/me", bearer: token)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(client, HttpMethod.Get, "/api/v1/auth/me", bearer: "bad.token.value")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Send(client, HttpMethod.Post, "/api/v1/auth/sign-out", cookie: cookie)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(client, HttpMethod.Post, "/api/v1/auth/refresh", cookie: cookie)).StatusCode);

        for (var i = 0; i < 5; i++)
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await Send(client, HttpMethod.Post, "/api/v1/auth/sign-in", new { email, password = "wrong password " + i })).StatusCode);
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, (await Send(client, HttpMethod.Post, "/api/v1/auth/sign-in", new { email, password = Password })).StatusCode);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await Send(client, HttpMethod.Post, "/api/v1/auth/sign-in", new { email = 5, password = Password })).StatusCode);
    }
}
