using IdentityService.Api.Endpoints;
using IdentityService.Application;
using IdentityService.Domain;
using IdentityService.Infrastructure.Persistence;
using IdentityService.Infrastructure.Security;
using IdentityService.Infrastructure.Tokens;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using OpenTelemetry.Exporter;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;

namespace IdentityService.Api.Hosting;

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
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton(new LogSink(Console.Out));
        services.AddSingleton<IReadinessCheck, DatabaseReadiness>();
        AddIdentity(services);
        // A malformed body is a 400 in every environment, never an exception page.
        services.Configure<Microsoft.AspNetCore.Routing.RouteHandlerOptions>(options => options.ThrowOnBadRequest = false);

        ConfigureLogging(builder);
        ConfigureTelemetry(builder);
        configureServices?.Invoke(services);

        var app = builder.Build();
        // Write this start's credential and public key now, before the service reports ready
        // (research R4, R9).
        _ = app.Services.GetRequiredService<ServiceCredential>();
        JwksFileWriter.Write(app.Services.GetRequiredService<ServiceSettings>().JwksFile, app.Services.GetRequiredService<Es256TokenIssuer>());
        ConfigurePipeline(app);
        return app;
    }

    /// <summary>Accounts and sessions: domain rules, use cases, persistence, tokens (US1).</summary>
    private static void AddIdentity(IServiceCollection services)
    {
        services.AddSingleton<ICommonPasswordList>(_ => CommonPasswordList.Load());
        services.AddSingleton<PasswordPolicy>();
        services.AddSingleton(provider =>
        {
            var settings = provider.GetRequiredService<ServiceSettings>();
            return new ThrottlePolicy(settings.SignUpLimitPerHour, settings.SignInClientFailureLimit);
        });
        services.AddSingleton<IPasswordHasher, Pbkdf2PasswordHasher>();
        services.AddSingleton<Es256TokenIssuer>();
        services.AddSingleton<ITokenIssuer>(provider => provider.GetRequiredService<Es256TokenIssuer>());
        services.AddDbContextFactory<IdentityDbContext>((provider, options) =>
            options.UseNpgsql(provider.GetRequiredService<DatabaseSettings>().ConnectionString()));
        services.AddSingleton<EfIdentityStore>();
        services.AddSingleton<IUserRepository>(provider => provider.GetRequiredService<EfIdentityStore>());
        services.AddSingleton<ISessionRepository>(provider => provider.GetRequiredService<EfIdentityStore>());
        services.AddSingleton<IThrottleStore>(provider => provider.GetRequiredService<EfIdentityStore>());
        services.AddSingleton<AuthService>();
        services.AddHostedService<ThrottleSweep>();
        services.AddSingleton<IReadinessCheck, JwksReadiness>();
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

        var name = builder.Configuration["OTEL_SERVICE_NAME"] ?? "schemaforge-identity-service";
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
                .AddMeter("SchemaForge.Identity")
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
                await ErrorEnvelope.WriteAsync(context, StatusCodes.Status413PayloadTooLarge, "REQUEST_TOO_LARGE").ConfigureAwait(false);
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

        Health.Map(app, settings.ServiceName);
        AuthEndpoints.Map(app);
        foreach (var contributor in app.Services.GetServices<IEndpointContributor>())
        {
            contributor.Map(app);
        }

        // No fallback endpoint: an unmatched path ends as an empty 404 (or 405/415 from endpoint
        // selection), which the status-code page above turns into the envelope.
    }
}
