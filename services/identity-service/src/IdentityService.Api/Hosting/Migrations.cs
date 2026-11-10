using IdentityService.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace IdentityService.Api.Hosting;

/// <summary>
/// <c>--migrate</c> (T018, research R2): applies the EF Core migrations with the connection
/// settings from the environment (the migrator runs as <c>identity_owner</c>) and exits 0, or 1
/// after five failed attempts. The long-running service never changes its schema.
/// </summary>
public static partial class Migrations
{
    public static async Task<int> RunAsync(string[] args)
    {
        var configuration = new ConfigurationBuilder()
            .AddEnvironmentVariables()
            .AddCommandLine(args.Where(arg => arg != "--migrate").ToArray())
            .Build();
        var settings = ServiceSettings.From(configuration);
        using var loggerFactory = LoggerFactory.Create(logging =>
            logging.AddProvider(new JsonLineLoggerProvider(new LogSink(Console.Out), settings.ServiceName, TimeProvider.System)));
        var logger = loggerFactory.CreateLogger("Migrations");
        return await ApplyAsync(settings.Database, logger).ConfigureAwait(false);
    }

    public static async Task<int> ApplyAsync(DatabaseSettings database, ILogger logger)
    {
        ArgumentNullException.ThrowIfNull(database);
        for (var attempt = 1; attempt <= 5; attempt++)
        {
            try
            {
                var options = new DbContextOptionsBuilder<IdentityDbContext>()
                    .UseNpgsql(database.ConnectionString())
                    .Options;
                await using var context = new IdentityDbContext(options);
                var pending = (await context.Database.GetPendingMigrationsAsync().ConfigureAwait(false)).Count();
                await context.Database.MigrateAsync().ConfigureAwait(false);
                LogApplied(logger, pending);
                return 0;
            }
            catch (Exception exception) when (exception is Npgsql.NpgsqlException or InvalidOperationException or TimeoutException)
            {
                LogFailed(logger, attempt, exception.GetType().Name);
                await Task.Delay(TimeSpan.FromSeconds(2)).ConfigureAwait(false);
            }
        }

        return 1;
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "migrations applied ({Applied})")]
    private static partial void LogApplied(ILogger logger, int applied);

    [LoggerMessage(Level = LogLevel.Warning, Message = "migration attempt {Attempt} failed ({ErrorKind})")]
    private static partial void LogFailed(ILogger logger, int attempt, string errorKind);
}
