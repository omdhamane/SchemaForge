using DotNet.Testcontainers.Builders;
using DotNet.Testcontainers.Containers;
using IdentityService.Api.Hosting;
using IdentityService.Infrastructure.Persistence;
using Microsoft.Extensions.Logging.Abstractions;

[assembly: AssemblyFixture(typeof(IdentityService.IntegrationTests.Support.PostgresFixture))]

namespace IdentityService.IntegrationTests.Support;

/// <summary>
/// One PostgreSQL 17 for the whole test assembly, built from the stack's own image
/// (infra/postgres), so roles, grants and generated passwords are the real ones (T019). The
/// migrations run once as the owner role; tests connect as the app role.
/// </summary>
public sealed class PostgresFixture : IAsyncLifetime
{
    private const string Database = "identity";
    private readonly string _dir = Directory.CreateTempSubdirectory("sf-identity-db-").FullName;
    private IContainer? _container;

    public DatabaseSettings Owner { get; private set; } = null!;
    public DatabaseSettings App { get; private set; } = null!;
    public int MigrationExitCode { get; private set; } = -1;

    public async ValueTask InitializeAsync()
    {
        var image = new ImageFromDockerfileBuilder()
            .WithDockerfileDirectory(Path.Combine(RepoPaths.Root, "infra", "postgres"))
            .WithDockerfile("Dockerfile")
            // One tag per test assembly: test projects run in parallel, and Testcontainers stages each
            // build in a temporary archive named after the image.
            .WithName($"schemaforge/postgres:tc-{typeof(PostgresFixture).Assembly.GetName().Name!.ToLowerInvariant()}")
            .WithCleanUp(false)
            .Build();
        await image.CreateAsync();

        _container = new ContainerBuilder(image)
            .WithEnvironment("POSTGRES_DB", Database)
            .WithEnvironment("SF_DB_PREFIX", Database)
            .WithTmpfsMount("/var/run/postgresql")
            .WithPortBinding(5432, assignRandomHostPort: true)
            .WithWaitStrategy(Wait.ForUnixContainer().UntilCommandIsCompleted("pg_isready", "-q", "-h", "127.0.0.1"))
            .Build();
        await _container.StartAsync();

        var host = _container.Hostname;
        var port = _container.GetMappedPublicPort(5432);
        Owner = new DatabaseSettings(host, port, Database, "identity_owner", await PasswordFile("owner"));
        App = new DatabaseSettings(host, port, Database, "identity_app", await PasswordFile("app"));
        MigrationExitCode = await Migrations.ApplyAsync(Owner, NullLogger.Instance);
    }

    private async Task<string> PasswordFile(string role)
    {
        var bytes = await _container!.ReadFileAsync($"/run/sf-db/{role}/password");
        var path = Path.Combine(_dir, $"{role}-password");
        await File.WriteAllBytesAsync(path, bytes);
        return path;
    }

    public async ValueTask DisposeAsync()
    {
        if (_container is not null)
        {
            await _container.DisposeAsync();
        }

        Directory.Delete(_dir, recursive: true);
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
