using System.Globalization;
using Npgsql;
using OpenTelemetry.Exporter;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;
using SandboxWorker.Application;
using SandboxWorker.Infrastructure.Database;
using SandboxWorker.Infrastructure.Messaging;

namespace SandboxWorker.Host.Hosting;

/// <summary>
/// The sandbox worker (feature 005, T026): no public API, only <c>/health/live</c> and
/// <c>/health/ready</c> on PORT for the Compose health check and verify-stack. It consumes jobs,
/// executes them in sandbox-db, and sweeps leftovers. Telemetry goes to its own collector
/// (<c>sandbox-otel-collector</c> on <c>sandbox-telemetry</c>), never the application's (FR-041).
/// </summary>
public static class WorkerHost
{
    public static WebApplication Build(string[] args, Action<IServiceCollection>? configureServices = null)
    {
        var builder = WebApplication.CreateBuilder(args);
        var configuration = builder.Configuration;
        int Int(string key, int fallback) =>
            int.TryParse(configuration[key], NumberStyles.None, CultureInfo.InvariantCulture, out var value) && value > 0 ? value : fallback;
        string Get(string key, string fallback) => string.IsNullOrWhiteSpace(configuration[key]) ? fallback : configuration[key]!;

        var port = Int("PORT", 8080);
        builder.WebHost.ConfigureKestrel(kestrel =>
        {
            kestrel.AddServerHeader = false;
            kestrel.ListenAnyIP(port);
        });

        var services = builder.Services;
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton(new LogSink(Console.Out));
        services.AddSingleton(new SandboxDbSettings(Get("SF_SANDBOX_DB_HOST", "sandbox-db"), Int("SF_SANDBOX_DB_PORT", 5432), Get("SF_SANDBOX_DB_PASSWORD_FILE", "/run/sf-sandbox-db/admin")));
        var workerId = Get("SF_WORKER_ID", "main");
        if (!System.Text.RegularExpressions.Regex.IsMatch(workerId, "^[a-z0-9-]{1,40}$"))
        {
            throw new InvalidOperationException("SF_WORKER_ID must be 1 – 40 lowercase letters, digits or dashes.");
        }

        services.AddSingleton(new RabbitMqSettings(Get("SF_RABBITMQ_HOST", "rabbitmq"), Int("SF_RABBITMQ_PORT", 5672), "worker", Get("SF_RABBITMQ_PASSWORD_FILE", "/run/sf-queue/password"), Int("SF_SANDBOX_CONCURRENT", 2)) { WorkerId = workerId });
        services.AddSingleton<NpgsqlSandboxDatabase>();
        services.AddSingleton<ISandboxDatabase>(provider => provider.GetRequiredService<NpgsqlSandboxDatabase>());
        services.AddSingleton<IApiDatabase>(provider => provider.GetRequiredService<NpgsqlSandboxDatabase>());
        services.AddSingleton<RunsInFlight>();
        services.AddSingleton<CancelledRuns>();
        services.AddSingleton<StartupSweep>();
        // Feature 013 (ADR-0017): API sessions and their runner.
        services.AddSingleton(provider => new ApiSessions(
            provider.GetRequiredService<ISandboxDatabase>(),
            provider.GetRequiredService<IApiDatabase>(),
            provider.GetRequiredService<RunsInFlight>(),
            provider.GetRequiredService<TimeProvider>()));
        // Feature 018 (ADR-0018): worksheet sessions, with the per-worker query budget (FR-031).
        services.AddSingleton<IWorksheetDatabase>(provider => provider.GetRequiredService<NpgsqlSandboxDatabase>());
        var worksheetPerWorker = Int("SF_SANDBOX_WORKSHEET_CONCURRENT_PER_WORKER", 4);
        services.AddSingleton(provider => new WorksheetSessions(
            provider.GetRequiredService<ISandboxDatabase>(),
            provider.GetRequiredService<IWorksheetDatabase>(),
            provider.GetRequiredService<RunsInFlight>(),
            provider.GetRequiredService<TimeProvider>(),
            worksheetPerWorker));
        if (!string.Equals(configuration["SF_WORKER_CONSUME"], "false", StringComparison.Ordinal))
        {
            services.AddHostedService<ControlConsumer>();
            services.AddHostedService<JobConsumer>();
            services.AddHostedService<SweepService>();
            services.AddHostedService<ApiConsumer>();
        }

        builder.Logging.ClearProviders();
        builder.Logging.Services.AddSingleton<ILoggerProvider>(provider => new JsonLineLoggerProvider(
            provider.GetRequiredService<LogSink>(), "sandbox-worker", provider.GetRequiredService<TimeProvider>()));
        builder.Logging.SetMinimumLevel(LogLevel.Information);
        builder.Logging.AddFilter("Microsoft", LogLevel.Warning);
        builder.Logging.AddFilter("System", LogLevel.Warning);
        builder.Logging.AddFilter("Npgsql", LogLevel.Warning);
        builder.Logging.AddFilter("Microsoft.Hosting.Lifetime", LogLevel.Information);

        if (!string.IsNullOrWhiteSpace(configuration["OTEL_EXPORTER_OTLP_ENDPOINT"]))
        {
            services.AddOpenTelemetry()
                .ConfigureResource(resource => resource.AddService(configuration["OTEL_SERVICE_NAME"] ?? "schemaforge-sandbox-worker"))
                .WithTracing(tracing => tracing
                    .AddNpgsql()
                    .AddOtlpExporter(options => options.Protocol = OtlpExportProtocol.HttpProtobuf));
        }

        configureServices?.Invoke(services);
        var app = builder.Build();
        app.MapGet("/health/live", () => Results.Json(new { status = "ok", service = "sandbox-worker" }));
        app.MapGet("/health/ready", async (SandboxDbSettings db, CancellationToken cancellationToken) =>
        {
            var ready = await DatabaseReadyAsync(db, cancellationToken).ConfigureAwait(false);
            return Results.Json(new { status = ready ? "ready" : "not ready", service = "sandbox-worker" }, statusCode: ready ? 200 : 503);
        });
        return app;
    }

    private static async Task<bool> DatabaseReadyAsync(SandboxDbSettings db, CancellationToken cancellationToken)
    {
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(1.5));
            await using var connection = new NpgsqlConnection(db.AdminConnectionString());
            await connection.OpenAsync(timeout.Token).ConfigureAwait(false);
            return true;
        }
        catch (Exception exception) when (exception is NpgsqlException or IOException or OperationCanceledException)
        {
            return false;
        }
    }
}
