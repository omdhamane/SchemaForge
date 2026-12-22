using System.Net;
using System.Security.Cryptography;
using System.Text;
using SandboxOrchestrator.Api.Endpoints;
using SandboxOrchestrator.Api.Hosting;

namespace SandboxOrchestrator.UnitTests.Hosting;

/// <summary>T022 (render-secrets), T025 (listener rule, FR-041) and the strict request body (FR-001, SC-005).</summary>
public sealed class FrameUnitTests : IDisposable
{
    private readonly string _dir = Directory.CreateTempSubdirectory("sf-orch-unit-").FullName;

    public void Dispose()
    {
        try
        {
            Directory.Delete(_dir, recursive: true);
        }
        catch (IOException)
        {
            // Best effort on Windows.
        }
    }

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "compose.yaml")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new InvalidOperationException("Repository root not found.");
    }

    [Fact]
    public void RenderSecrets_WritesDistinctPasswords_AndConfigsWithOnlyTheirHashes()
    {
        var paths = new RenderSecrets.Paths(
            Path.Combine(RepoRoot(), "infra"),
            Path.Combine(_dir, "queue-credentials"),
            Path.Combine(_dir, "state-credentials"),
            Path.Combine(_dir, "queue-config"),
            Path.Combine(_dir, "state-config"));
        Assert.Equal(0, RenderSecrets.Run(paths));

        var orchestrator = File.ReadAllText(Path.Combine(paths.QueueCredentials, "orchestrator", "password"));
        var worker = File.ReadAllText(Path.Combine(paths.QueueCredentials, "worker", "password"));
        var redis = File.ReadAllText(Path.Combine(paths.StateCredentials, "orchestrator", "password"));
        Assert.Equal(3, new[] { orchestrator, worker, redis }.Distinct().Count());
        Assert.All(new[] { orchestrator, worker, redis }, value => Assert.Matches("^[A-Za-z0-9_-]{43}$", value));

        var definitions = File.ReadAllText(Path.Combine(paths.QueueConfig, "definitions.json"));
        var acl = File.ReadAllText(Path.Combine(paths.StateConfig, "users.acl"));
        foreach (var secret in new[] { orchestrator, worker, redis })
        {
            Assert.DoesNotContain(secret, definitions, StringComparison.Ordinal);
            Assert.DoesNotContain(secret, acl, StringComparison.Ordinal);
        }

        Assert.DoesNotContain("__HASH_", definitions, StringComparison.Ordinal);
        // The broker refuses to boot on invalid JSON (found in the stack: a mangled \\. escape).
        using (var parsed = System.Text.Json.JsonDocument.Parse(definitions))
        {
            var permissions = parsed.RootElement.GetProperty("permissions");
            Assert.Equal(@"^(sandbox\.jobs|sandbox\.control|sandbox\.api)$", permissions[0].GetProperty("write").GetString());
        }
        Assert.Contains("#" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(redis))), acl, StringComparison.Ordinal);
        Assert.Contains("user default off", acl, StringComparison.Ordinal);
        Assert.True(File.Exists(Path.Combine(paths.QueueConfig, "rabbitmq.conf")));
        Assert.True(File.Exists(Path.Combine(paths.StateConfig, "redis.conf")));
        if (!OperatingSystem.IsWindows())
        {
            Assert.Equal(UnixFileMode.UserRead, File.GetUnixFileMode(Path.Combine(paths.QueueCredentials, "worker", "password")));
        }
    }

    [Fact]
    public void RenderSecrets_RunAgain_KeepsThePasswords_SoRunningBrokersStillMatch()
    {
        // Every `docker compose up` runs the job again, but a running rabbitmq or redis keeps the
        // config it started with: the passwords are generated once per volume (as the 004 database
        // credentials), and the configs are rendered from them each time.
        var paths = new RenderSecrets.Paths(
            Path.Combine(RepoRoot(), "infra"),
            Path.Combine(_dir, "q"),
            Path.Combine(_dir, "s"),
            Path.Combine(_dir, "qc"),
            Path.Combine(_dir, "sc"));
        RenderSecrets.Run(paths);
        var first = File.ReadAllText(Path.Combine(paths.StateCredentials, "orchestrator", "password"));
        var acl = File.ReadAllText(Path.Combine(paths.StateConfig, "users.acl"));
        RenderSecrets.Run(paths);
        Assert.Equal(first, File.ReadAllText(Path.Combine(paths.StateCredentials, "orchestrator", "password")));
        Assert.Equal(acl, File.ReadAllText(Path.Combine(paths.StateConfig, "users.acl")));
    }

    [Fact]
    public void RabbitMqHash_IsSaltThenSha256OfSaltAndPassword()
    {
        byte[] salt = [1, 2, 3, 4];
        var hash = Convert.FromBase64String(RenderSecrets.RabbitMqHash("secret", salt));
        Assert.Equal(36, hash.Length);
        Assert.Equal(salt, hash[..4]);
        Assert.Equal(SHA256.HashData([.. salt, .. "secret"u8.ToArray()]), hash[4..]);
        Assert.NotEqual(RenderSecrets.RabbitMqHash("secret"), RenderSecrets.RabbitMqHash("secret"));
    }

    [Fact]
    public void Listener_WithoutExcludedSubnets_ListensEverywhere()
    {
        Assert.Null(ListenerAddresses.Select([IPAddress.Parse("10.0.0.2")], []));
    }

    [Fact]
    public void Listener_ExcludesTheSandboxSubnets_AndKeepsLoopback()
    {
        var excluded = ListenerAddresses.ParseSubnets("172.31.250.0/24", "172.31.251.0/24");
        var addresses = ListenerAddresses.Select(
            [IPAddress.Parse("172.31.250.3"), IPAddress.Parse("172.31.251.3"), IPAddress.Parse("172.20.0.5"), IPAddress.Loopback, IPAddress.IPv6Loopback],
            excluded);
        Assert.Equal(["127.0.0.1", "172.20.0.5"], addresses!.Select(address => address.ToString()));
    }

    [Fact]
    public void Listener_WithOnlySandboxAddresses_RefusesToStart()
    {
        var excluded = ListenerAddresses.ParseSubnets("172.31.250.0/24");
        Assert.Throws<InvalidOperationException>(() => ListenerAddresses.Select([IPAddress.Parse("172.31.250.3")], excluded));
    }

    [Fact]
    public void Listener_RefusesAMalformedSubnet()
    {
        Assert.Throws<InvalidOperationException>(() => ListenerAddresses.ParseSubnets("not-a-subnet"));
    }

    [Theory]
    [InlineData("{}", true, null)]
    [InlineData("{\"revision\":null}", true, null)]
    [InlineData("{\"revision\":3}", true, 3)]
    [InlineData(" { \"revision\" : 12 } ", true, 12)]
    public void Body_AcceptsOnlyAnOptionalRevision(string json, bool valid, int? revision)
    {
        var body = RunRequestBody.Parse(Encoding.UTF8.GetBytes(json));
        Assert.Equal(valid, body.Valid);
        Assert.Equal(revision, body.Revision);
    }

    [Theory]
    [InlineData("{\"sql\":\"DROP TABLE x\"}")]
    [InlineData("{\"script\":\"x\"}")]
    [InlineData("{\"document\":{}}")]
    [InlineData("{\"revision\":1,\"sql\":\"x\"}")]
    [InlineData("{\"revision\":1,\"revision\":2}")]
    [InlineData("{\"revision\":\"1\"}")]
    [InlineData("{\"revision\":0}")]
    [InlineData("{\"revision\":-1}")]
    [InlineData("{\"revision\":1.5}")]
    [InlineData("{\"revision\":99999999999}")]
    [InlineData("{\"revision\":true}")]
    [InlineData("{\"revision\":[1]}")]
    [InlineData("[]")]
    [InlineData("null")]
    [InlineData("\"x\"")]
    [InlineData("")]
    [InlineData("{")]
    [InlineData("{}{}")]
    [InlineData("{} x")]
    [InlineData("{\"revision\":1 /* c */}")]
    public void Body_RefusesEverythingElse(string json)
    {
        Assert.False(RunRequestBody.Parse(Encoding.UTF8.GetBytes(json)).Valid);
    }
}
