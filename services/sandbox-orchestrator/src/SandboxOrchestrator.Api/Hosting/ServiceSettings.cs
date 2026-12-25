using System.Globalization;
using System.Net;
using SandboxOrchestrator.Domain;
using SandboxOrchestrator.Infrastructure.Messaging;
using SandboxOrchestrator.Infrastructure.Upstreams;

namespace SandboxOrchestrator.Api.Hosting;

/// <summary>
/// The orchestrator's settings, all from environment variables (README; VII.4). None is secret:
/// passwords and tokens are files on per-start volumes (research R8, ADR-0014).
/// </summary>
public sealed record ServiceSettings(
    int Port,
    string ServiceName,
    string SandboxMode,
    string ServiceTokenFile,
    IReadOnlyList<string> ServiceCallers,
    string JwksFile,
    UpstreamSettings Projects,
    UpstreamSettings Engine,
    RabbitMqSettings RabbitMq,
    string RedisHost,
    int RedisPort,
    string RedisUser,
    string RedisPasswordFile,
    IReadOnlyList<IPNetwork> ExcludedSubnets,
    RunLimits Limits,
    long MaxBodyBytes)
{
    /// <summary>Feature 013: the API-session limits (SF_SANDBOX_API_*; the lifetime is capped at 15 minutes by ADR-0012).</summary>
    public ApiSessionLimits ApiLimits { get; init; } = ApiSessionLimits.Default;

    /// <summary>Feature 018: the SQL Worksheet limits (SF_SANDBOX_WORKSHEET_*; FR-032).</summary>
    public WorksheetLimits WorksheetLimits { get; init; } = WorksheetLimits.Default;

    /// <summary>
    /// The body limit of a request: 64 KB for the generated API's calls, 256 KB for worksheet
    /// queries (the SQL itself is limited to 100 KB), 1 KB for everything else.
    /// </summary>
    public long BodyLimitFor(PathString path)
    {
        if (path.Value is not { } value)
        {
            return MaxBodyBytes;
        }

        if (value.Contains("/api-sessions/", StringComparison.Ordinal) && value.Contains("/rest/", StringComparison.Ordinal))
        {
            return ApiLimits.MaxRequestBytes;
        }

        return Endpoints.WorksheetEndpoints.IsQueryPath(value) ? WorksheetLimits.MaxQueryRequestBytes : MaxBodyBytes;
    }

    /// <summary>The only mode in which the orchestrator starts (FR-043, ADR-0012).</summary>
    public const string LocalMode = "local";

    public static ServiceSettings From(IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        string Get(string key, string fallback) =>
            string.IsNullOrWhiteSpace(configuration[key]) ? fallback : configuration[key]!;
        int Int(string key, int fallback) =>
            int.TryParse(configuration[key], NumberStyles.None, CultureInfo.InvariantCulture, out var value) && value > 0 ? value : fallback;
        var timeout = TimeSpan.FromMilliseconds(Int("SF_UPSTREAM_TIMEOUT_MS", 5000));
        var defaults = RunLimits.Default;
        return new ServiceSettings(
            Port: Int("PORT", 8080),
            ServiceName: "sandbox-orchestrator",
            SandboxMode: Get("SF_SANDBOX_MODE", string.Empty),
            ServiceTokenFile: Get("SF_SERVICE_TOKEN_FILE", "/run/sf-service/token"),
            ServiceCallers: ServiceCredential.ParseCallers(configuration["SF_SERVICE_CALLERS"], "gateway"),
            JwksFile: Get("SF_JWKS_FILE", "/run/sf-keys/jwks.json"),
            Projects: new UpstreamSettings(new Uri(Get("SF_PROJECT_URL", "http://project-service:8080")), Get("SF_PROJECT_TOKEN_FILE", "/run/sf-project-service/token"), timeout),
            Engine: new UpstreamSettings(new Uri(Get("SF_ENGINE_URL", "http://schema-engine:8000")), Get("SF_ENGINE_TOKEN_FILE", "/run/sf-schema-engine/token"), timeout),
            RabbitMq: new RabbitMqSettings(Get("SF_RABBITMQ_HOST", "rabbitmq"), Int("SF_RABBITMQ_PORT", 5672), "orchestrator", Get("SF_RABBITMQ_PASSWORD_FILE", "/run/sf-queue/password")),
            RedisHost: Get("SF_REDIS_HOST", "redis"),
            RedisPort: Int("SF_REDIS_PORT", 6379),
            RedisUser: "orchestrator",
            RedisPasswordFile: Get("SF_REDIS_PASSWORD_FILE", "/run/sf-state/password"),
            ExcludedSubnets: ListenerAddresses.ParseSubnets(configuration["SF_SANDBOX_QUEUE_SUBNET"], configuration["SF_SANDBOX_STATE_SUBNET"]),
            Limits: defaults with
            {
                TimeSeconds = Math.Min(Int("SF_SANDBOX_TIME_SECONDS", defaults.TimeSeconds), 30),
                UnfinishedPerUser = Int("SF_SANDBOX_UNFINISHED_PER_USER", defaults.UnfinishedPerUser),
                RunsPerHour = Int("SF_SANDBOX_HOURLY_RUNS", defaults.RunsPerHour),
                Waiting = Int("SF_SANDBOX_WAITING", defaults.Waiting),
                Retention = TimeSpan.FromSeconds(Int("SF_SANDBOX_RETENTION_SECONDS", (int)defaults.Retention.TotalSeconds)),
            },
            MaxBodyBytes: 1024)
        {
            ApiLimits = ApiSessionLimits.Default with
            {
                Lifetime = TimeSpan.FromSeconds(Math.Min(Int("SF_SANDBOX_API_LIFETIME_SECONDS", (int)ApiSessionLimits.MaxLifetime.TotalSeconds), (int)ApiSessionLimits.MaxLifetime.TotalSeconds)),
                ActivePerUser = Int("SF_SANDBOX_API_ACTIVE_PER_USER", ApiSessionLimits.Default.ActivePerUser),
                SessionsPerHour = Int("SF_SANDBOX_API_HOURLY_SESSIONS", ApiSessionLimits.Default.SessionsPerHour),
                RequestsPerMinute = Int("SF_SANDBOX_API_REQUESTS_PER_MINUTE", ApiSessionLimits.Default.RequestsPerMinute),
            },
            WorksheetLimits = WorksheetLimits.Default with
            {
                Lifetime = TimeSpan.FromSeconds(Math.Min(Int("SF_SANDBOX_WORKSHEET_LIFETIME_SECONDS", (int)ApiSessionLimits.MaxLifetime.TotalSeconds), (int)ApiSessionLimits.MaxLifetime.TotalSeconds)),
                ActivePerUser = Int("SF_SANDBOX_WORKSHEET_ACTIVE_PER_USER", WorksheetLimits.Default.ActivePerUser),
                SessionsPerHour = Int("SF_SANDBOX_WORKSHEET_HOURLY_SESSIONS", WorksheetLimits.Default.SessionsPerHour),
                TimeoutMs = Math.Clamp(Int("SF_SANDBOX_WORKSHEET_TIMEOUT_MS", WorksheetLimits.Default.TimeoutMs), 1000, WorksheetLimits.MaxTimeoutMs),
                MaxRows = Int("SF_SANDBOX_WORKSHEET_MAX_ROWS", WorksheetLimits.Default.MaxRows),
                MaxBytes = Int("SF_SANDBOX_WORKSHEET_MAX_BYTES", WorksheetLimits.Default.MaxBytes),
                QueriesPerHour = Int("SF_SANDBOX_WORKSHEET_HOURLY_QUERIES", WorksheetLimits.Default.QueriesPerHour),
                ConcurrentPerUser = Int("SF_SANDBOX_WORKSHEET_CONCURRENT_PER_USER", WorksheetLimits.Default.ConcurrentPerUser),
                ConcurrentPerWorker = Int("SF_SANDBOX_WORKSHEET_CONCURRENT_PER_WORKER", WorksheetLimits.Default.ConcurrentPerWorker),
            },
        };
    }
}
