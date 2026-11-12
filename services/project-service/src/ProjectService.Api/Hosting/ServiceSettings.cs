using System.Globalization;
using ProjectService.Infrastructure.Persistence;

namespace ProjectService.Api.Hosting;

/// <summary>
/// Settings from the environment (documented in the README, Constitution VII.4). Nothing here is
/// a secret: credentials are read from files.
/// </summary>
public sealed record ServiceSettings(
    string ServiceName,
    int Port,
    string ServiceTokenFile,
    IReadOnlyList<string> ServiceCallers,
    string JwksFile,
    DatabaseSettings Database,
    long MaxBodyBytes)
{
    /// <summary>The editor's 10 MB document limit (FR-026).</summary>
    public const long MaxDocumentBytes = 10 * 1024 * 1024;

    public static ServiceSettings From(IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        string Get(string key, string fallback) =>
            string.IsNullOrWhiteSpace(configuration[key]) ? fallback : configuration[key]!;
        int GetInt(string key, int fallback) =>
            int.TryParse(configuration[key], NumberStyles.None, CultureInfo.InvariantCulture, out var value) && value > 0
                ? value
                : fallback;

        return new ServiceSettings(
            ServiceName: Get("OTEL_SERVICE_NAME", "schemaforge-project-service"),
            Port: GetInt("PORT", 8080),
            ServiceTokenFile: Get("SF_SERVICE_TOKEN_FILE", "/run/sf-service/token"),
            ServiceCallers: ServiceCredential.ParseCallers(configuration["SF_SERVICE_CALLERS"], "gateway,orchestrator"),
            JwksFile: Get("SF_JWKS_FILE", "/run/sf-keys/jwks.json"),
            Database: new DatabaseSettings(
                Host: Get("SF_DB_HOST", "project-db"),
                Port: GetInt("SF_DB_PORT", 5432),
                Name: Get("SF_DB_NAME", "projects"),
                User: Get("SF_DB_USER", "projects_app"),
                PasswordFile: Get("SF_DB_PASSWORD_FILE", "/run/sf-db/password")),
            MaxBodyBytes: MaxDocumentBytes);
    }
}
