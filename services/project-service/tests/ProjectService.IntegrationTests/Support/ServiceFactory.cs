using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using ProjectService.Api.Hosting;

namespace ProjectService.IntegrationTests.Support;

/// <summary>
/// Hosts project-service in memory with temporary credential and key files, a captured log
/// sink, and (by default) a database address nothing listens on.
/// </summary>
public class ServiceFactory : WebApplicationFactory<Program>
{
    private readonly string _dir = Directory.CreateTempSubdirectory("sf-project-test-").FullName;

    /// <summary>The stand-in identity key; its JWKS file is written before the host starts.</summary>
    public TestKeys Keys { get; } = new("kid-factory");

    /// <summary>The user the trusted client acts for.</summary>
    public Guid UserId { get; } = Guid.CreateVersion7();

    public ServiceFactory() => Keys.WriteJwks(JwksFile);

    /// <summary>SF_SERVICE_TOKEN_FILE: the service writes each caller's token next to it (ADR-0014).</summary>
    public string TokenFile => Path.Combine(_dir, "service", "token");

    /// <summary>Where the service writes <paramref name="caller"/>'s token: &lt;dir&gt;/&lt;caller&gt;/token.</summary>
    public string CallerTokenFile(string caller) => Path.Combine(_dir, "service", caller, "token");
    public string JwksFile => Path.Combine(_dir, "keys", "jwks.json");
    public StringWriter Logs { get; } = new();

    /// <summary>Settings applied on top of the defaults, e.g. a real database.</summary>
    public Dictionary<string, string?> Settings { get; } = new()
    {
        ["SF_DB_HOST"] = "127.0.0.1",
        ["SF_DB_PORT"] = "1",
        ["SF_DB_NAME"] = "projects",
        ["SF_DB_USER"] = "projects_app",
    };

    /// <summary>Points the service at the test database as the runtime role.</summary>
    public ServiceFactory UseDatabase(PostgresFixture database)
    {
        ArgumentNullException.ThrowIfNull(database);
        Settings["SF_DB_HOST"] = database.App.Host;
        Settings["SF_DB_PORT"] = database.App.Port.ToString(System.Globalization.CultureInfo.InvariantCulture);
        Settings["SF_DB_NAME"] = database.App.Name;
        Settings["SF_DB_USER"] = database.App.User;
        Settings["SF_DB_PASSWORD_FILE"] = database.App.PasswordFile;
        return this;
    }

    /// <summary>Extra endpoints for frame tests (throwing, echoing); none in production.</summary>
    public List<Action<IEndpointRouteBuilder>> ExtraEndpoints { get; } = [];

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseSetting("SF_SERVICE_TOKEN_FILE", TokenFile);
        builder.UseSetting("SF_JWKS_FILE", JwksFile);
        builder.UseSetting("SF_DB_PASSWORD_FILE", Path.Combine(_dir, "db-password"));
        builder.UseSetting("SF_LOG_LEVEL", "info");
        foreach (var (key, value) in Settings)
        {
            builder.UseSetting(key, value);
        }

        builder.ConfigureServices(services =>
        {
            services.AddSingleton(new LogSink(TextWriter.Synchronized(Logs)));
            foreach (var map in ExtraEndpoints)
            {
                services.AddSingleton<IEndpointContributor>(new DelegateEndpointContributor(map));
            }
        });
    }

    /// <summary>The gateway's credential the service wrote at start.</summary>
    public string ServiceToken => CallerToken("gateway");

    /// <summary>The credential the service wrote at start for <paramref name="caller"/>.</summary>
    public string CallerToken(string caller)
    {
        _ = Server; // make sure the host has started
        return File.ReadAllText(CallerTokenFile(caller)).Trim();
    }

    /// <summary>A client that sends a caller's service credential only (no user token).</summary>
    public HttpClient CreateServiceClient(string caller = "gateway")
    {
        var client = CreateClient();
        client.DefaultRequestHeaders.Add(ServiceCredential.HeaderName, CallerToken(caller));
        return client;
    }

    /// <summary>A client like the gateway's: service credential and a valid token for <paramref name="userId"/>.</summary>
    public HttpClient CreateTrustedClient(Guid? userId = null, string caller = "gateway")
    {
        var client = CreateServiceClient(caller);
        client.DefaultRequestHeaders.Authorization = new("Bearer", Keys.Token(userId ?? UserId));
        return client;
    }

    public void WriteDatabasePassword(string password) =>
        File.WriteAllText(Path.Combine(_dir, "db-password"), password);

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        Keys.Dispose();
        try
        {
            Directory.Delete(_dir, recursive: true);
        }
        catch (IOException)
        {
            // Best effort: a file scanner may still hold a file on Windows.
        }
    }

    private sealed class DelegateEndpointContributor(Action<IEndpointRouteBuilder> map) : IEndpointContributor
    {
        public void Map(IEndpointRouteBuilder endpoints) => map(endpoints);
    }
}
