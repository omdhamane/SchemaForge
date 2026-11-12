using IdentityService.Api.Hosting;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace IdentityService.IntegrationTests.Support;

/// <summary>
/// Hosts identity-service in memory with temporary credential and key files, a captured log
/// sink, and (by default) a database address nothing listens on.
/// </summary>
public class ServiceFactory : WebApplicationFactory<Program>
{
    private readonly string _dir = Directory.CreateTempSubdirectory("sf-identity-test-").FullName;

    public string TokenFile => Path.Combine(_dir, "service", "token");

    /// <summary>Where the service writes the gateway's token: &lt;dir&gt;/gateway/token (ADR-0014).</summary>
    public string GatewayTokenFile => Path.Combine(_dir, "service", "gateway", "token");
    public string JwksFile => Path.Combine(_dir, "keys", "jwks.json");
    public StringWriter Logs { get; } = new();

    /// <summary>Settings applied on top of the defaults, e.g. a real database.</summary>
    public Dictionary<string, string?> Settings { get; } = new()
    {
        ["SF_DB_HOST"] = "127.0.0.1",
        ["SF_DB_PORT"] = "1",
        ["SF_DB_NAME"] = "identity",
        ["SF_DB_USER"] = "identity_app",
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

    /// <summary>A trusted client that also sends <c>X-SF-Client-Address</c>, like the gateway.</summary>
    public HttpClient CreateGatewayClient(string clientAddress)
    {
        var client = CreateTrustedClient();
        client.DefaultRequestHeaders.Add("X-SF-Client-Address", clientAddress);
        return client;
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

    /// <summary>The credential the service wrote at start.</summary>
    public string ServiceToken
    {
        get
        {
            _ = Server; // make sure the host has started
            return File.ReadAllText(GatewayTokenFile).Trim();
        }
    }

    /// <summary>A client that sends the service credential on every request.</summary>
    public HttpClient CreateTrustedClient()
    {
        var client = CreateClient();
        client.DefaultRequestHeaders.Add(ServiceCredential.HeaderName, ServiceToken);
        return client;
    }

    public void WriteDatabasePassword(string password) =>
        File.WriteAllText(Path.Combine(_dir, "db-password"), password);

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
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
