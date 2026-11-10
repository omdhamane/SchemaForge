using IdentityService.Infrastructure.Persistence;

namespace IdentityService.Api.Hosting;

/// <summary>One condition <c>/health/ready</c> depends on (Constitution VII.1).</summary>
public interface IReadinessCheck
{
    Task<bool> IsReadyAsync(CancellationToken cancellationToken);
}

/// <summary>The identity database accepts a connection within 1.5 s.</summary>
public sealed class DatabaseReadiness(DatabaseSettings database) : IReadinessCheck
{
    public Task<bool> IsReadyAsync(CancellationToken cancellationToken) =>
        database.CanConnectAsync(TimeSpan.FromSeconds(1.5), cancellationToken);
}

/// <summary>This start's public key has been published (research R4).</summary>
public sealed class JwksReadiness(ServiceSettings settings) : IReadinessCheck
{
    public Task<bool> IsReadyAsync(CancellationToken cancellationToken) => Task.FromResult(File.Exists(settings.JwksFile));
}

/// <summary>The effective per-client limits (research R7, T007's default check); numbers only.</summary>
public sealed class LimitsDetail(ServiceSettings settings) : Health.IReadinessDetail
{
    public IReadOnlyDictionary<string, object> Detail() => new Dictionary<string, object>(StringComparer.Ordinal)
    {
        ["limits"] = new Dictionary<string, int>(StringComparer.Ordinal)
        {
            ["signUpPerHour"] = settings.SignUpLimitPerHour,
            ["signInClientFailures"] = settings.SignInClientFailureLimit,
        },
    };
}

public static class Health
{
    /// <summary>Extra fields for the ready response (e.g. effective limits); no secrets.</summary>
    public interface IReadinessDetail
    {
        IReadOnlyDictionary<string, object> Detail();
    }

    public static void Map(IEndpointRouteBuilder endpoints, string service)
    {
        endpoints.MapGet("/health/live", () => Results.Json(new { status = "ok", service }));
        endpoints.MapGet("/health/ready", async (HttpContext context, IEnumerable<IReadinessCheck> checks, IEnumerable<IReadinessDetail> details) =>
        {
            var results = await Task.WhenAll(checks.Select(check => check.IsReadyAsync(context.RequestAborted))).ConfigureAwait(false);
            var ready = results.All(result => result);
            var body = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["status"] = ready ? "ready" : "not ready",
                ["service"] = service,
            };
            foreach (var detail in details)
            {
                foreach (var (key, value) in detail.Detail())
                {
                    body[key] = value;
                }
            }

            return Results.Json(body, statusCode: ready ? StatusCodes.Status200OK : StatusCodes.Status503ServiceUnavailable);
        });
    }
}
