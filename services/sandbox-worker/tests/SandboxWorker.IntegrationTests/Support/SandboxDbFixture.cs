using DotNet.Testcontainers.Builders;
using DotNet.Testcontainers.Containers;
using SandboxWorker.Infrastructure.Database;

[assembly: AssemblyFixture(typeof(SandboxWorker.IntegrationTests.Support.SandboxDbFixture))]

namespace SandboxWorker.IntegrationTests.Support;

/// <summary>
/// One sandbox-db for the whole test assembly, built from the stack's own image (infra/sandbox-db),
/// so the run roles, grants, pg_hba rules and removed extensions are the real ones (T037, T057).
/// It runs like the stack: read-only root, the data directory and the socket on tmpfs.
/// </summary>
public sealed class SandboxDbFixture : IAsyncLifetime
{
    private readonly string _dir = Directory.CreateTempSubdirectory("sf-sandbox-db-").FullName;
    private IContainer? _container;

    public SandboxDbSettings Settings { get; private set; } = null!;

    public IContainer Container => _container!;

    public async ValueTask InitializeAsync()
    {
        var image = new ImageFromDockerfileBuilder()
            .WithDockerfileDirectory(Path.Combine(RepoPaths.Root, "infra", "sandbox-db"))
            .WithDockerfile("Dockerfile")
            .WithName($"schemaforge/sandbox-db:tc-{typeof(SandboxDbFixture).Assembly.GetName().Name!.ToLowerInvariant()}")
            .WithCleanUp(false)
            .Build();
        await image.CreateAsync();

        _container = new ContainerBuilder(image)
            .WithTmpfsMount("/var/lib/postgresql/data")
            .WithTmpfsMount("/var/run/postgresql")
            .WithTmpfsMount("/tmp")
            .WithPortBinding(5432, assignRandomHostPort: true)
            .WithWaitStrategy(Wait.ForUnixContainer().UntilCommandIsCompleted("pg_isready", "-q"))
            .Build();
        await _container.StartAsync();

        var password = Path.Combine(_dir, "admin");
        await File.WriteAllBytesAsync(password, await _container.ReadFileAsync("/run/sf-sandbox-db/admin"));
        Settings = new SandboxDbSettings(_container.Hostname, _container.GetMappedPublicPort(5432), password);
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
