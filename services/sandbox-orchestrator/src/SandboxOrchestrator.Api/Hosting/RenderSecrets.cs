using System.Security.Cryptography;
using System.Text;

namespace SandboxOrchestrator.Api.Hosting;

/// <summary>
/// The one-shot <c>sandbox-secrets</c> job (<c>--render-secrets</c>; T022, research R8). It runs at
/// every <c>docker compose up</c>. Each password is generated once, on the first start of its volume
/// (as the 004 database credentials, ADR-0010), and reused afterwards: a rabbitmq or redis that is
/// already running keeps the configuration it started with, so new passwords would lock its
/// clients out. The broker's and Redis's configuration is rendered from the passwords each time,
/// with only their hashes. Nothing is committed, no .env is needed, and no secret is printed.
///
/// <code>
///   &lt;queue-credentials&gt;/orchestrator/password   read by the orchestrator only
///   &lt;queue-credentials&gt;/worker/password         read by the worker only
///   &lt;state-credentials&gt;/orchestrator/password   read by the orchestrator only
///   &lt;queue-config&gt;/rabbitmq.conf, definitions.json   read by rabbitmq (password hashes only)
///   &lt;state-config&gt;/redis.conf, users.acl            read by redis (password hash only)
/// </code>
/// </summary>
public static class RenderSecrets
{
    public sealed record Paths(string Templates, string QueueCredentials, string StateCredentials, string QueueConfig, string StateConfig)
    {
        public static Paths From(IConfiguration configuration)
        {
            ArgumentNullException.ThrowIfNull(configuration);
            string Get(string key, string fallback) => string.IsNullOrWhiteSpace(configuration[key]) ? fallback : configuration[key]!;
            return new Paths(
                Get("SF_TEMPLATES_DIR", "/app/templates"),
                Get("SF_QUEUE_CREDENTIALS_DIR", "/run/sf-queue-credentials"),
                Get("SF_STATE_CREDENTIALS_DIR", "/run/sf-state-credentials"),
                Get("SF_QUEUE_CONFIG_DIR", "/run/sf-queue-config"),
                Get("SF_STATE_CONFIG_DIR", "/run/sf-state-config"));
        }
    }

    public static readonly string[] QueueUsers = ["orchestrator", "worker"];

    public static int Run(Paths paths)
    {
        ArgumentNullException.ThrowIfNull(paths);
        var queuePasswords = QueueUsers.ToDictionary(user => user, user => Password(Path.Combine(paths.QueueCredentials, user, "password")), StringComparer.Ordinal);
        var statePassword = Password(Path.Combine(paths.StateCredentials, "orchestrator", "password"));

        var definitions = File.ReadAllText(Path.Combine(paths.Templates, "rabbitmq", "definitions.template.json"));
        foreach (var (user, password) in queuePasswords)
        {
            // A salt derived from the password keeps the rendered file stable between runs.
            definitions = definitions.Replace($"__HASH_{user}__", RabbitMqHash(password, SHA256.HashData(Encoding.UTF8.GetBytes("salt:" + password))[..4]), StringComparison.Ordinal);
        }

        Require(definitions, "__HASH_");
        // Readable by the broker (uid 100) and Redis (uid 999): config, never a password.
        const UnixFileMode config = UnixFileMode.UserRead | UnixFileMode.GroupRead | UnixFileMode.OtherRead;
        AtomicFile.Write(Path.Combine(paths.QueueConfig, "definitions.json"), definitions, config);
        AtomicFile.Write(Path.Combine(paths.QueueConfig, "rabbitmq.conf"), File.ReadAllText(Path.Combine(paths.Templates, "rabbitmq", "rabbitmq.conf")), config);

        var acl = File.ReadAllText(Path.Combine(paths.Templates, "redis", "users.acl.template"))
            .Replace("__SHA256_orchestrator__", Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(statePassword))), StringComparison.Ordinal);
        Require(acl, "__SHA256_");
        AtomicFile.Write(Path.Combine(paths.StateConfig, "users.acl"), acl, config);
        AtomicFile.Write(Path.Combine(paths.StateConfig, "redis.conf"), File.ReadAllText(Path.Combine(paths.Templates, "redis", "redis.conf")), config);

        Console.WriteLine("sandbox secrets rendered");
        return 0;
    }

    /// <summary>
    /// RabbitMQ's <c>rabbit_password_hashing_sha256</c>: base64(salt ‖ SHA-256(salt ‖ UTF-8 password)),
    /// with a 4-byte random salt.
    /// </summary>
    public static string RabbitMqHash(string password, byte[]? salt = null)
    {
        ArgumentNullException.ThrowIfNull(password);
        salt ??= RandomNumberGenerator.GetBytes(4);
        var input = salt.Concat(Encoding.UTF8.GetBytes(password)).ToArray();
        return Convert.ToBase64String([.. salt, .. SHA256.HashData(input)]);
    }

    /// <summary>The password in <paramref name="path"/>, written first if the volume doesn't have one yet.</summary>
    private static string Password(string path)
    {
        if (File.Exists(path) && File.ReadAllText(path).Trim() is { Length: > 0 } existing)
        {
            return existing;
        }

        var password = ServiceCredential.Base64Url(RandomNumberGenerator.GetBytes(32));
        AtomicFile.Write(path, password, UnixFileMode.UserRead);
        return password;
    }

    private static void Require(string rendered, string marker)
    {
        if (rendered.Contains(marker, StringComparison.Ordinal))
        {
            throw new InvalidOperationException($"A template placeholder ({marker}…) was left unrendered.");
        }
    }
}
