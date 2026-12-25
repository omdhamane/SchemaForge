using Microsoft.AspNetCore.Http.Features;
using OpenTelemetry.Exporter;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;
using SandboxOrchestrator.Api.Endpoints;
using SandboxOrchestrator.Application;
using SandboxOrchestrator.Infrastructure.Messaging;
using SandboxOrchestrator.Infrastructure.Store;
using SandboxOrchestrator.Infrastructure.Tokens;
using SandboxOrchestrator.Infrastructure.Upstreams;
using StackExchange.Redis;

namespace SandboxOrchestrator.Api.Hosting;

/// <summary>
/// Builds the sandbox orchestrator (feature 005, T025): settings, the startup guard, the listener
/// rule, JSON logs, telemetry, the request pipeline, the store, the queue and the endpoints.
/// Settings are read from <see cref="IConfiguration"/> when services are first resolved, so test
/// hosts can override them.
/// </summary>
public static class ServiceHost
{
    public static WebApplication Build(string[] args, Action<IServiceCollection>? configureServices = null)
    {
        var builder = WebApplication.CreateBuilder(args);
        var startup = ServiceSettings.From(builder.Configuration);
        // FR-043, ADR-0012: container isolation is accepted for local, trusted use only.
        if (!string.Equals(startup.SandboxMode, ServiceSettings.LocalMode, StringComparison.Ordinal))
        {
            throw new InvalidOperationException(
                "SF_SANDBOX_MODE must be 'local'. The sandbox is accepted for local, trusted use only; any other deployment needs a microVM-class isolation layer approved by ADR (ADR-0012).");
        }

        builder.WebHost.ConfigureKestrel((context, kestrel) =>
        {
            var settings = ServiceSettings.From(context.Configuration);
            kestrel.AddServerHeader = false;
            kestrel.Limits.MaxRequestBodySize = Math.Max(Math.Max(settings.MaxBodyBytes, settings.ApiLimits.MaxRequestBytes), Domain.WorksheetLimits.MaxQueryRequestBytes);
            var addresses = ListenerAddresses.Select(ListenerAddresses.Local(), settings.ExcludedSubnets);
            if (addresses is null)
            {
                kestrel.ListenAnyIP(settings.Port);
                return;
            }

            foreach (var address in addresses)
            {
                kestrel.Listen(address, settings.Port);
            }
        });

        var services = builder.Services;
        services.AddSingleton(provider => ServiceSettings.From(provider.GetRequiredService<IConfiguration>()));
        services.AddSingleton(provider =>
        {
            var settings = provider.GetRequiredService<ServiceSettings>();
            return ServiceCredential.CreateAndWrite(settings.ServiceTokenFile, settings.ServiceCallers);
        });
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton(new LogSink(Console.Out));
        services.AddSingleton(provider =>
        {
            var settings = provider.GetRequiredService<ServiceSettings>();
            var logger = provider.GetRequiredService<ILoggerFactory>().CreateLogger("SandboxOrchestrator.Security");
            return new JwksFileKeyResolver(
                settings.JwksFile,
                SecurityLog.ReloadInterval(provider.GetRequiredService<IConfiguration>()),
                provider.GetRequiredService<TimeProvider>(),
                () => SecurityLog.JwksUnavailable(logger, settings.JwksFile));
        });
        AddSandbox(services);
        services.Configure<Microsoft.AspNetCore.Routing.RouteHandlerOptions>(options => options.ThrowOnBadRequest = false);

        ConfigureLogging(builder);
        ConfigureTelemetry(builder);
        configureServices?.Invoke(services);

        var app = builder.Build();
        // Write this start's credentials now, before the service reports ready (ADR-0014).
        _ = app.Services.GetRequiredService<ServiceCredential>();
        ConfigurePipeline(app);
        return app;
    }

    private static void AddSandbox(IServiceCollection services)
    {
        services.AddSingleton(provider => provider.GetRequiredService<ServiceSettings>().Limits);
        services.AddSingleton(provider => provider.GetRequiredService<ServiceSettings>().RabbitMq);
        services.AddSingleton<IConnectionMultiplexer>(provider =>
        {
            var settings = provider.GetRequiredService<ServiceSettings>();
            var options = new ConfigurationOptions
            {
                EndPoints = { { settings.RedisHost, settings.RedisPort } },
                User = settings.RedisUser,
                Password = File.Exists(settings.RedisPasswordFile) ? File.ReadAllText(settings.RedisPasswordFile).Trim() : null,
                AbortOnConnectFail = false,
                ConnectTimeout = 2000,
                SyncTimeout = 2000,
                AsyncTimeout = 2000,
                ClientName = "sandbox-orchestrator",
            };
            return ConnectionMultiplexer.Connect(options);
        });
        services.AddSingleton<RedisRunStore>();
        services.AddSingleton<IRunStore>(provider => provider.GetRequiredService<RedisRunStore>());
        services.AddSingleton<IQuotaStore, RedisQuotaStore>();
        services.AddSingleton<RabbitMqConnection>();
        services.AddSingleton<RabbitMqJobPublisher>();
        services.AddSingleton<IJobPublisher>(provider => provider.GetRequiredService<RabbitMqJobPublisher>());
        services.AddHostedService<WorkerEventsConsumer>();
        services.AddHostedService<ExpiredJobsConsumer>();
        services.AddHttpClient(nameof(ProjectsGateway)).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });
        services.AddHttpClient(nameof(EngineGateway)).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });
        services.AddSingleton<IProjects>(provider => new ProjectsGateway(
            provider.GetRequiredService<IHttpClientFactory>().CreateClient(nameof(ProjectsGateway)),
            provider.GetRequiredService<ServiceSettings>().Projects));
        services.AddSingleton<IEngine>(provider => new EngineGateway(
            provider.GetRequiredService<IHttpClientFactory>().CreateClient(nameof(EngineGateway)),
            provider.GetRequiredService<ServiceSettings>().Engine));
        services.AddSingleton<SandboxRuns>();
        // Feature 013 (ADR-0017): API sessions.
        services.AddSingleton(provider => provider.GetRequiredService<ServiceSettings>().ApiLimits);
        services.AddSingleton<IApiSessionStore, RedisApiSessionStore>();
        services.AddSingleton<RabbitMqApiBroker>();
        services.AddSingleton<IApiBroker>(provider => provider.GetRequiredService<RabbitMqApiBroker>());
        services.AddSingleton<ApiSessions>();
        services.AddHostedService<ApiSessionReaper>();
        // Feature 018 (ADR-0018): SQL Worksheet sessions, on the same broker and engine clients.
        services.AddSingleton(provider => provider.GetRequiredService<ServiceSettings>().WorksheetLimits);
        services.AddSingleton<IWorksheetStore, RedisWorksheetStore>();
        services.AddSingleton<IWorksheetBroker>(provider => provider.GetRequiredService<RabbitMqApiBroker>());
        services.AddSingleton<ISqlGate>(provider => (ISqlGate)provider.GetRequiredService<IEngine>());
        services.AddSingleton<WorksheetSessions>();
        services.AddHostedService<WorksheetSessionReaper>();
        services.AddSingleton<IReadinessCheck, StoreReadiness>();
        services.AddSingleton<IReadinessCheck, QueueReadiness>();
        services.AddSingleton<IReadinessCheck, KeysReadiness>();
        services.AddSingleton<Health.IReadinessDetail, LimitsDetail>();
    }

    private static void ConfigureLogging(WebApplicationBuilder builder)
    {
        builder.Logging.ClearProviders();
        builder.Logging.Services.AddSingleton<ILoggerProvider>(provider => new JsonLineLoggerProvider(
            provider.GetRequiredService<LogSink>(),
            provider.GetRequiredService<ServiceSettings>().ServiceName,
            provider.GetRequiredService<TimeProvider>()));
        var level = (builder.Configuration["SF_LOG_LEVEL"] ?? "info").ToUpperInvariant() switch
        {
            "DEBUG" => LogLevel.Debug,
            "WARN" or "WARNING" => LogLevel.Warning,
            "ERROR" => LogLevel.Error,
            _ => LogLevel.Information,
        };
        builder.Logging.SetMinimumLevel(level);
        builder.Logging.AddFilter("Microsoft", LogLevel.Warning);
        builder.Logging.AddFilter("System", LogLevel.Warning);
        builder.Logging.AddFilter("Microsoft.Hosting.Lifetime", LogLevel.Information);
    }

    private static void ConfigureTelemetry(WebApplicationBuilder builder)
    {
        if (string.IsNullOrWhiteSpace(builder.Configuration["OTEL_EXPORTER_OTLP_ENDPOINT"]))
        {
            return;
        }

        var name = builder.Configuration["OTEL_SERVICE_NAME"] ?? "schemaforge-sandbox-orchestrator";
        builder.Services.AddOpenTelemetry()
            .ConfigureResource(resource => resource.AddService(name))
            .WithTracing(tracing => tracing
                .AddAspNetCoreInstrumentation(options =>
                    options.Filter = context => !context.Request.Path.StartsWithSegments("/health", StringComparison.Ordinal))
                .AddHttpClientInstrumentation()
                .AddOtlpExporter(options => options.Protocol = OtlpExportProtocol.HttpProtobuf))
            .WithMetrics(metrics => metrics
                .AddAspNetCoreInstrumentation()
                .AddHttpClientInstrumentation()
                .AddOtlpExporter(options => options.Protocol = OtlpExportProtocol.HttpProtobuf));
    }

    private static void ConfigurePipeline(WebApplication app)
    {
        var settings = app.Services.GetRequiredService<ServiceSettings>();
        app.UseMiddleware<CorrelationMiddleware>();
        app.UseExceptionHandler(handler => handler.Run(context =>
        {
            var error = context.Features.Get<Microsoft.AspNetCore.Diagnostics.IExceptionHandlerFeature>()?.Error;
            var status = error is BadHttpRequestException bad ? bad.StatusCode : StatusCodes.Status500InternalServerError;
            return ErrorEnvelope.WriteAsync(context, status, ErrorEnvelope.CodeForStatus(status));
        }));
        app.Use(async (context, next) =>
        {
            var bodyLimit = settings.BodyLimitFor(context.Request.Path);
            if (context.Request.ContentLength > bodyLimit)
            {
                await ErrorEnvelope.WriteAsync(context, StatusCodes.Status413PayloadTooLarge, "REQUEST_TOO_LARGE").ConfigureAwait(false);
                return;
            }

            var limit = context.Features.Get<IHttpMaxRequestBodySizeFeature>();
            if (limit is { IsReadOnly: false })
            {
                limit.MaxRequestBodySize = bodyLimit;
            }

            await next(context).ConfigureAwait(false);
        });
        app.UseStatusCodePages(context =>
        {
            var response = context.HttpContext.Response;
            return response.HasStarted || response.ContentLength > 0 || response.StatusCode == StatusCodes.Status304NotModified
                ? Task.CompletedTask
                : ErrorEnvelope.WriteAsync(context.HttpContext, response.StatusCode, ErrorEnvelope.CodeForStatus(response.StatusCode));
        });
        app.UseMiddleware<ServiceCredentialMiddleware>();
        app.UseMiddleware<UserAuthenticationMiddleware>();

        Health.Map(app, settings.ServiceName);
        SandboxRunEndpoints.Map(app);
        ApiSessionEndpoints.Map(app);
        WorksheetEndpoints.Map(app);
        foreach (var contributor in app.Services.GetServices<IEndpointContributor>())
        {
            contributor.Map(app);
        }
    }

    private sealed class StoreReadiness(RedisRunStore store) : IReadinessCheck
    {
        public Task<bool> IsReadyAsync(CancellationToken cancellationToken) => store.PingAsync();
    }

    private sealed class QueueReadiness(RabbitMqConnection connection) : IReadinessCheck
    {
        public async Task<bool> IsReadyAsync(CancellationToken cancellationToken)
        {
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                timeout.CancelAfter(TimeSpan.FromSeconds(1.5));
                _ = await connection.GetAsync(timeout.Token).ConfigureAwait(false);
                return connection.IsOpen;
            }
            catch (Exception exception) when (exception is not OutOfMemoryException)
            {
                return false;
            }
        }
    }

    private sealed class KeysReadiness(ServiceSettings settings) : IReadinessCheck
    {
        public Task<bool> IsReadyAsync(CancellationToken cancellationToken) => Task.FromResult(File.Exists(settings.JwksFile));
    }

    /// <summary>The effective limits in /health/ready (compose-stack §5: checked by verify-stack --limits).</summary>
    private sealed class LimitsDetail(ServiceSettings settings) : Health.IReadinessDetail
    {
        public IReadOnlyDictionary<string, object> Detail() => new Dictionary<string, object>(StringComparer.Ordinal)
        {
            ["limits"] = new Dictionary<string, object>(StringComparer.Ordinal)
            {
                ["timeSeconds"] = settings.Limits.TimeSeconds,
                ["unfinishedPerUser"] = settings.Limits.UnfinishedPerUser,
                ["runsPerHour"] = settings.Limits.RunsPerHour,
                ["waiting"] = settings.Limits.Waiting,
                ["retentionSeconds"] = (int)settings.Limits.Retention.TotalSeconds,
            },
        };
    }
}
