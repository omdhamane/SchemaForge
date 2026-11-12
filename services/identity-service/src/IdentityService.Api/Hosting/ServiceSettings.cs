using System.Globalization;
using IdentityService.Domain;
using IdentityService.Infrastructure.Persistence;

namespace IdentityService.Api.Hosting;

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
    long MaxBodyBytes,
    int SignUpLimitPerHour = ThrottlePolicy.DefaultSignUpPerHour,
    int SignInClientFailureLimit = ThrottlePolicy.DefaultSignInClientFailures)
{
    /// <summary>Identity bodies are small JSON objects; 64 KB is generous (contracts/api.md §1).</summary>
    public const long IdentityMaxBodyBytes = 64 * 1024;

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
            ServiceName: Get("OTEL_SERVICE_NAME", "schemaforge-identity-service"),
            Port: GetInt("PORT", 8080),
            ServiceTokenFile: Get("SF_SERVICE_TOKEN_FILE", "/run/sf-service/token"),
            ServiceCallers: ServiceCredential.ParseCallers(configuration["SF_SERVICE_CALLERS"], "gateway"),
            JwksFile: Get("SF_JWKS_FILE", "/run/sf-keys/jwks.json"),
            Database: new DatabaseSettings(
                Host: Get("SF_DB_HOST", "identity-db"),
                Port: GetInt("SF_DB_PORT", 5432),
                Name: Get("SF_DB_NAME", "identity"),
                User: Get("SF_DB_USER", "identity_app"),
                PasswordFile: Get("SF_DB_PASSWORD_FILE", "/run/sf-db/password")),
            MaxBodyBytes: IdentityMaxBodyBytes,
            SignUpLimitPerHour: Limit(configuration, "SF_SIGN_UP_LIMIT_PER_HOUR", ThrottlePolicy.DefaultSignUpPerHour),
            SignInClientFailureLimit: Limit(configuration, "SF_SIGN_IN_CLIENT_FAILURE_LIMIT", ThrottlePolicy.DefaultSignInClientFailures));
    }

    /// <summary>
    /// A per-client limit (research R7): unset means the default; a set value must be a positive
    /// whole number, otherwise the service refuses to start.
    /// </summary>
    private static int Limit(IConfiguration configuration, string key, int fallback)
    {
        var raw = configuration[key];
        if (string.IsNullOrWhiteSpace(raw))
        {
            return fallback;
        }

        return int.TryParse(raw, NumberStyles.None, CultureInfo.InvariantCulture, out var value) && value > 0
            ? value
            : throw new InvalidOperationException($"{key} must be a positive whole number.");
    }
}
