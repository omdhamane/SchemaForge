using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using OpenTelemetry.Exporter;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;
using ProjectService.Api.Endpoints;
using ProjectService.Application;
using ProjectService.Infrastructure.Documents;
using ProjectService.Infrastructure.Persistence;
using ProjectService.Infrastructure.Tokens;

namespace ProjectService.Api.Hosting;

/// <summary>
/// Builds the service: settings, JSON logs, telemetry, the request pipeline and the endpoints.
/// Settings are read from <see cref="IConfiguration"/> when services are first resolved, so test
/// hosts can override them.
/// </summary>
public static class ServiceHost
{
    public static WebApplication Build(string[] args, Action<IServiceCollection>? configureServices = null)
    {
        var builder = WebApplication.CreateBuilder(args);
        builder.WebHost.ConfigureKestrel((context, kestrel) =>
        {
            var settings = ServiceSettings.From(context.Configuration);
            kestrel.ListenAnyIP(settings.Port);
            kestrel.AddServerHeader = false;
            kestrel.Limits.MaxRequestBodySize = settings.MaxBodyBytes;
        });

        var services = builder.Services;
        services.AddSingleton(provider => ServiceSettings.From(provider.GetRequiredService<IConfiguration>()));
        services.AddSingleton(provider => provider.GetRequiredService<ServiceSettings>().Database);
        services.AddSingleton(provider =>
        {
            var settings = provider.GetRequiredService<ServiceSettings>();
            return ServiceCredential.CreateAndWrite(settings.ServiceTokenFile, settings.ServiceCallers);
        });
        services.AddSingleton<ICallerPolicy, CallerPolicy>();
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton(new LogSink(Console.Out));
        services.AddSingleton<IReadinessCheck, DatabaseReadiness>();
        AddProjects(services);
        // identity-service's public key, for checking access tokens (research R4).
        services.AddSingleton(provider =>
        {
            var settings = provider.GetRequiredService<ServiceSettings>();
            var logger = provider.GetRequiredService<ILoggerFactory>().CreateLogger("ProjectService.Security");
            return new JwksFileKeyResolver(
                settings.JwksFile,
                SecurityLog.ReloadInterval(provider.GetRequiredService<IConfiguration>()),
                provider.GetRequiredService<TimeProvider>(),
                () => SecurityLog.JwksUnavailable(logger, settings.JwksFile));
        });
        // A malformed body is a 400 in every environment, never an exception page.
        services.Configure<Microsoft.AspNetCore.Routing.RouteHandlerOptions>(options => options.ThrowOnBadRequest = false);

        ConfigureLogging(builder);
        ConfigureTelemetry(builder);
        configureServices?.Invoke(services);

        var app = builder.Build();
        // Write this start's credential now, before the service reports ready (research R9).
        _ = app.Services.GetRequiredService<ServiceCredential>();
        ConfigurePipeline(app);
        return app;
    }

    /// <summary>Projects and revisions: document checks, persistence, use cases (US2 – US4).</summary>
    private static void AddProjects(IServiceCollection services)
    {
        services.AddSingleton<DocumentChecker>();
        services.AddSingleton<IDocumentChecks, DocumentChecks>();
        services.AddDbContextFactory<ProjectsDbContext>((provider, options) =>
            options.UseNpgsql(provider.GetRequiredService<DatabaseSettings>().ConnectionString()));
        services.AddSingleton<IProjectRepository, ProjectStore>();
        services.AddSingleton<ProjectsService>();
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
        // Framework request logs include query strings and headers: keep them out (VII.2).
        builder.Logging.AddFilter("Microsoft", LogLevel.Warning);
        builder.Logging.AddFilter("System", LogLevel.Warning);
        builder.Logging.AddFilter("Microsoft.Hosting.Lifetime", LogLevel.Information);
    }

    private static void ConfigureTelemetry(WebApplicationBuilder builder)
    {
        // Exported only when a collector is configured (OTEL_EXPORTER_OTLP_ENDPOINT, ADR-0008).
        if (string.IsNullOrWhiteSpace(builder.Configuration["OTEL_EXPORTER_OTLP_ENDPOINT"]))
        {
            return;
        }

        var name = builder.Configuration["OTEL_SERVICE_NAME"] ?? "schemaforge-project-service";
        builder.Services.AddOpenTelemetry()
            .ConfigureResource(resource => resource.AddService(name))
            .WithTracing(tracing => tracing
                .AddAspNetCoreInstrumentation(options =>
                    options.Filter = context => !context.Request.Path.StartsWithSegments("/health", StringComparison.Ordinal))
                .AddHttpClientInstrumentation()
                .AddNpgsql()
                .AddOtlpExporter(options => options.Protocol = OtlpExportProtocol.HttpProtobuf))
            .WithMetrics(metrics => metrics
                .AddAspNetCoreInstrumentation()
                .AddHttpClientInstrumentation()
                .AddMeter("SchemaForge.Projects")
                .AddOtlpExporter(options => options.Protocol = OtlpExportProtocol.HttpProtobuf));
    }

    private static void ConfigurePipeline(WebApplication app)
    {
        var settings = app.Services.GetRequiredService<ServiceSettings>();
        app.UseMiddleware<CorrelationMiddleware>();
        app.UseExceptionHandler(handler => handler.Run(context =>
        {
            // A body Kestrel refuses while reading (too large, malformed) keeps its own status.
            var error = context.Features.Get<Microsoft.AspNetCore.Diagnostics.IExceptionHandlerFeature>()?.Error;
            var status = error is BadHttpRequestException bad ? bad.StatusCode : StatusCodes.Status500InternalServerError;
            return ErrorEnvelope.WriteAsync(context, status, ErrorEnvelope.CodeForStatus(status));
        }));
        app.Use(async (context, next) =>
        {
            // Refuse a declared oversize body before reading it (TestServer has no Kestrel limit).
            if (context.Request.ContentLength > settings.MaxBodyBytes)
            {
                await ErrorEnvelope.WriteAsync(context, StatusCodes.Status413PayloadTooLarge, "DOCUMENT_TOO_LARGE").ConfigureAwait(false);
                return;
            }

            var limit = context.Features.Get<IHttpMaxRequestBodySizeFeature>();
            if (limit is { IsReadOnly: false })
            {
                limit.MaxRequestBodySize = settings.MaxBodyBytes;
            }

            await next(context).ConfigureAwait(false);
        });
        app.UseStatusCodePages(context =>
        {
            var response = context.HttpContext.Response;
            return response.HasStarted || response.ContentLength > 0
                ? Task.CompletedTask
                : ErrorEnvelope.WriteAsync(context.HttpContext, response.StatusCode, ErrorEnvelope.CodeForStatus(response.StatusCode));
        });
        app.UseMiddleware<ServiceCredentialMiddleware>();
        // Then the user's access token, on every non-health request (FR-041, FR-042).
        app.UseMiddleware<UserAuthenticationMiddleware>();

        Health.Map(app, settings.ServiceName);
        ProjectEndpoints.Map(app);
        foreach (var contributor in app.Services.GetServices<IEndpointContributor>())
        {
            contributor.Map(app);
        }

        // No fallback endpoint: an unmatched path ends as an empty 404 (or 405/415 from endpoint
        // selection), which the status-code page above turns into the envelope.
    }
}
