using System.Text;
using DotNet.Testcontainers.Builders;
using DotNet.Testcontainers.Containers;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using RabbitMQ.Client;
using SandboxOrchestrator.Api.Hosting;
using SandboxOrchestrator.Application;

[assembly: AssemblyFixture(typeof(SandboxOrchestrator.IntegrationTests.Support.BrokerFixture))]

namespace SandboxOrchestrator.IntegrationTests.Support;

/// <summary>
/// One RabbitMQ and one Redis for the test assembly, configured exactly as in the stack: the
/// sandbox-secrets job's own rendering (<see cref="RenderSecrets"/>) of infra/rabbitmq and
/// infra/redis, with per-run passwords. Tests connect as the orchestrator, and as the worker to
/// play its side.
/// </summary>
public sealed class BrokerFixture : IAsyncLifetime
{
    private const string RabbitImage = "rabbitmq:4-alpine@sha256:3dbd31cb9e4d45dac44de7b73cc45b848028494e98bcab71477386cbd4dc7f56";
    private const string RedisImage = "redis:8-alpine@sha256:7958cfbb9d152f87dadfbc89f1b0b15938f0b81ff8982feb327476f4911935c3";

    private readonly string _dir = Directory.CreateTempSubdirectory("sf-orch-broker-").FullName;
    private IContainer? _rabbit;
    private IContainer? _redis;

    public RenderSecrets.Paths Secrets { get; private set; } = null!;
    public string RabbitHost => _rabbit!.Hostname;
    public int RabbitPort => _rabbit!.GetMappedPublicPort(5672);
    public string RedisHost => _redis!.Hostname;
    public int RedisPort => _redis!.GetMappedPublicPort(6379);
    public string OrchestratorQueuePassword => Path.Combine(Secrets.QueueCredentials, "orchestrator", "password");
    public string WorkerQueuePassword => Path.Combine(Secrets.QueueCredentials, "worker", "password");
    public string RedisPassword => Path.Combine(Secrets.StateCredentials, "orchestrator", "password");

    public async ValueTask InitializeAsync()
    {
        Secrets = new RenderSecrets.Paths(
            Path.Combine(RepoPaths.Root, "infra"),
            Path.Combine(_dir, "queue-credentials"),
            Path.Combine(_dir, "state-credentials"),
            Path.Combine(_dir, "queue-config"),
            Path.Combine(_dir, "state-config"));
        RenderSecrets.Run(Secrets);

        // Each as its own user, as in compose.yaml: then the readiness command and the server share
        // one Erlang cookie (as root, the probe would create a cookie the server can't read).
        _rabbit = new ContainerBuilder(RabbitImage)
            .WithCreateParameterModifier(parameters => parameters.User = "100:101")
            .WithEnvironment("RABBITMQ_CONFIG_FILE", "/etc/sf-rabbitmq/rabbitmq.conf")
            .WithResourceMapping(DirectoryPath.Of(Secrets.QueueConfig), DirectoryPath.Of("/etc/sf-rabbitmq/"))
            .WithPortBinding(5672, assignRandomHostPort: true)
            .WithWaitStrategy(Wait.ForUnixContainer().UntilCommandIsCompleted("rabbitmq-diagnostics", "-q", "check_port_listener", "5672"))
            .Build();
        _redis = new ContainerBuilder(RedisImage)
            .WithCreateParameterModifier(parameters => parameters.User = "999:1000")
            .WithCommand("redis-server", "/etc/sf-redis/redis.conf")
            .WithResourceMapping(DirectoryPath.Of(Secrets.StateConfig), DirectoryPath.Of("/etc/sf-redis/"))
            .WithPortBinding(6379, assignRandomHostPort: true)
            .WithWaitStrategy(Wait.ForUnixContainer().UntilInternalTcpPortIsAvailable(6379))
            .Build();
        // Both log only warnings (infra/rabbitmq, infra/redis), so readiness is a command or a port,
        // never a log line.
        await Task.WhenAll(_rabbit.StartAsync(), _redis.StartAsync());
    }

    /// <summary>A connection as the worker: to take jobs from sandbox.runs and publish events.</summary>
    /// <summary>A connection as the orchestrator: to fill sandbox.runs (reject-publish tests).</summary>
    public Task<IConnection> ConnectAsOrchestratorAsync() => new ConnectionFactory
    {
        HostName = RabbitHost,
        Port = RabbitPort,
        UserName = "orchestrator",
        Password = File.ReadAllText(OrchestratorQueuePassword).Trim(),
    }.CreateConnectionAsync();

    /// <summary>Redis as the orchestrator, for tests that reset or look at the quota keys.</summary>
    public StackExchange.Redis.IConnectionMultiplexer Redis => _redisClient ??= StackExchange.Redis.ConnectionMultiplexer.Connect(new StackExchange.Redis.ConfigurationOptions
    {
        EndPoints = { { RedisHost, RedisPort } },
        User = "orchestrator",
        Password = File.ReadAllText(RedisPassword).Trim(),
    });

    private StackExchange.Redis.ConnectionMultiplexer? _redisClient;

    public Task<IConnection> ConnectAsWorkerAsync() => new ConnectionFactory
    {
        HostName = RabbitHost,
        Port = RabbitPort,
        UserName = "worker",
        Password = File.ReadAllText(WorkerQueuePassword).Trim(),
    }.CreateConnectionAsync();

    public async ValueTask DisposeAsync()
    {
        _redisClient?.Dispose();
        if (_rabbit is not null)
        {
            await _rabbit.DisposeAsync();
        }

        if (_redis is not null)
        {
            await _redis.DisposeAsync();
        }

        try
        {
            Directory.Delete(_dir, recursive: true);
        }
        catch (IOException)
        {
            // Best effort on Windows.
        }
    }
}

/// <summary>Hosts the orchestrator in memory against the fixture's broker and store, with fakes for project-service and the engine.</summary>
public sealed class ServiceFactory(BrokerFixture broker) : WebApplicationFactory<Program>
{
    private readonly string _dir = Directory.CreateTempSubdirectory("sf-orch-test-").FullName;

    public TestKeys Keys { get; } = new("kid-orchestrator");
    public FakeProjects Projects { get; } = new();
    public FakeEngine Engine { get; } = new();
    public StringWriter Logs { get; } = new();
    public Dictionary<string, string?> Settings { get; } = [];

    public string TokenFile => Path.Combine(_dir, "service", "token");
    public string GatewayTokenFile => Path.Combine(_dir, "service", "gateway", "token");
    private string JwksFile => Path.Combine(_dir, "keys", "jwks.json");

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        Keys.WriteJwks(JwksFile);
        builder.UseSetting("SF_SANDBOX_MODE", "local");
        builder.UseSetting("SF_SERVICE_TOKEN_FILE", TokenFile);
        builder.UseSetting("SF_JWKS_FILE", JwksFile);
        builder.UseSetting("SF_JWKS_RELOAD_SECONDS", "0");
        builder.UseSetting("SF_RABBITMQ_HOST", broker.RabbitHost);
        builder.UseSetting("SF_RABBITMQ_PORT", broker.RabbitPort.ToString(System.Globalization.CultureInfo.InvariantCulture));
        builder.UseSetting("SF_RABBITMQ_PASSWORD_FILE", broker.OrchestratorQueuePassword);
        builder.UseSetting("SF_REDIS_HOST", broker.RedisHost);
        builder.UseSetting("SF_REDIS_PORT", broker.RedisPort.ToString(System.Globalization.CultureInfo.InvariantCulture));
        builder.UseSetting("SF_REDIS_PASSWORD_FILE", broker.RedisPassword);
        // Jobs here are drained and never finish, and tests share one queue: generous limits by
        // default; the quota tests set the ones they check.
        builder.UseSetting("SF_SANDBOX_UNFINISHED_PER_USER", "1000");
        builder.UseSetting("SF_SANDBOX_WAITING", "100000");
        foreach (var (key, value) in Settings)
        {
            builder.UseSetting(key, value);
        }

        builder.ConfigureTestServices(services =>
        {
            services.AddSingleton(new LogSink(TextWriter.Synchronized(Logs)));
            services.AddSingleton<IProjects>(Projects);
            services.AddSingleton<IEngine>(Engine);
        });
    }

    public string GatewayToken
    {
        get
        {
            _ = Server;
            return File.ReadAllText(GatewayTokenFile).Trim();
        }
    }

    /// <summary>A client like the gateway's: the service credential and a token for <paramref name="userId"/>.</summary>
    public HttpClient CreateTrustedClient(Guid userId)
    {
        var client = CreateClient();
        client.DefaultRequestHeaders.Add(ServiceCredential.HeaderName, GatewayToken);
        client.DefaultRequestHeaders.Authorization = new("Bearer", Keys.Token(userId));
        return client;
    }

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
            // Best effort on Windows.
        }
    }
}

/// <summary>A project-service stand-in: projects and documents per (project, revision), and how it was called.</summary>
public sealed class FakeProjects : IProjects
{
    public Dictionary<Guid, ProjectInfo> Projects { get; } = [];
    public Dictionary<(Guid, int), byte[]> Documents { get; } = [];
    public HashSet<string> OwnersByToken { get; } = [];
    public bool Unavailable { get; set; }
    public int Calls { get; private set; }
    public string? LastToken { get; private set; }

    /// <summary>Which user owns which project; another user gets "not found", as project-service answers.</summary>
    public Dictionary<Guid, Guid> Owners { get; } = [];

    public Func<string, Guid?> UserOfToken { get; set; } = _ => null;

    public Task<Upstream<ProjectInfo>> GetProjectAsync(Guid projectId, string accessToken, string correlationId, CancellationToken cancellationToken)
    {
        Calls++;
        LastToken = accessToken;
        if (Unavailable)
        {
            return Task.FromResult(Upstream.Failed<ProjectInfo>(UpstreamFailure.Unavailable));
        }

        return Task.FromResult(Projects.TryGetValue(projectId, out var info) && OwnedBy(projectId, accessToken)
            ? Upstream.Of(info)
            : Upstream.Failed<ProjectInfo>(UpstreamFailure.NotFound));
    }

    public Task<Upstream<byte[]>> GetDocumentAsync(Guid projectId, int revision, string accessToken, string correlationId, CancellationToken cancellationToken)
    {
        Calls++;
        return Task.FromResult(Documents.TryGetValue((projectId, revision), out var bytes) && OwnedBy(projectId, accessToken)
            ? Upstream.Of(bytes)
            : Upstream.Failed<byte[]>(UpstreamFailure.NotFound));
    }

    private bool OwnedBy(Guid projectId, string accessToken) =>
        !Owners.TryGetValue(projectId, out var owner) || UserOfToken(accessToken) == owner;
}

/// <summary>An engine stand-in that answers with a fixed generation.</summary>
public sealed class FakeEngine : IEngine
{
    public Generation Answer { get; set; } = new(GenerationOutcome.Script, "BEGIN;\nCREATE TABLE a (id bigint);\nCOMMIT;\n", "[]", null);
    public int Calls { get; private set; }

    public Task<Generation> GenerateSqlAsync(byte[] document, string correlationId, CancellationToken cancellationToken)
    {
        Calls++;
        return Task.FromResult(Answer);
    }
}

/// <summary>Locates the repository root (the directory with compose.yaml).</summary>
public static class RepoPaths
{
    public static string Root { get; } = Find();

    private static string Find()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            if (File.Exists(Path.Combine(dir.FullName, "compose.yaml")))
            {
                return dir.FullName;
            }
        }

        throw new InvalidOperationException("Repository root (compose.yaml) not found.");
    }
}

/// <summary>Runs the broker-using test classes one at a time: they share sandbox.runs and sandbox.events.</summary>
[CollectionDefinition(nameof(BrokerTests), DisableParallelization = true)]
public sealed class BrokerTests;

/// <summary>Reads what the orchestrator queued, as the worker would.</summary>
public static class Jobs
{
    public static async Task<List<(BasicGetResult Message, string Body)>> DrainAsync(BrokerFixture broker)
    {
        await using var connection = await broker.ConnectAsWorkerAsync();
        await using var channel = await connection.CreateChannelAsync();
        var messages = new List<(BasicGetResult, string)>();
        while (await channel.BasicGetAsync("sandbox.runs", autoAck: true) is { } message)
        {
            messages.Add((message, Encoding.UTF8.GetString(message.Body.Span)));
        }

        return messages;
    }

    /// <summary>Publishes an event to sandbox.results as the worker.</summary>
    public static async Task PublishEventAsync(BrokerFixture broker, string type, object body)
    {
        await using var connection = await broker.ConnectAsWorkerAsync();
        await using var channel = await connection.CreateChannelAsync(new CreateChannelOptions(publisherConfirmationsEnabled: true, publisherConfirmationTrackingEnabled: true));
        var properties = new BasicProperties { UserId = "worker", Type = type, ContentType = "application/json" };
        await channel.BasicPublishAsync("sandbox.results", "event", mandatory: true, properties, System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(body));
    }
}
