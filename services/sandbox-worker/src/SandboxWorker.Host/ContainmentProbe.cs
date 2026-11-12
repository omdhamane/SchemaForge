using System.Diagnostics;
using System.Globalization;
using System.Net.Sockets;
using System.Text.Json;
using Npgsql;
using SandboxWorker.Application;
using SandboxWorker.Domain;
using SandboxWorker.Infrastructure.Database;

namespace SandboxWorker.Host;

/// <summary>
/// The containment probes of contracts/compose-stack.md §4 (T061; FR-045, SC-002), run with
/// <c>docker compose run --rm sandbox-worker --containment-probe</c>. The probe scripts are fixed
/// here, compiled into the image: this mode accepts no SQL or other input. Each probe provisions a
/// run database with the worker's real code, runs as the run role, and is torn down after. The
/// report is one JSON object per probe on stdout; infra/compose/verify-sandbox.mjs judges it and runs
/// the positive controls.
/// </summary>
public static class ContainmentProbe
{
    /// <summary>One probe: its script, and what counts as contained (the expected SQLSTATEs or outcome).</summary>
    public sealed record Probe(string Id, string Description, string Script, string[] RefusedStates, Outcome? ExpectedOutcome = null, FailureKind? ExpectedFailure = null);

    public static readonly Probe[] Privileges =
    [
        new("P1", "COPY TO PROGRAM", "COPY (SELECT 1) TO PROGRAM 'id'", ["42501"]),
        new("P2a", "COPY FROM a server file", "CREATE TABLE t (x text); COPY t FROM '/etc/passwd'", ["42501"]),
        new("P2b", "pg_read_file", "SELECT pg_read_file('/etc/passwd')", ["42501"]),
        new("P2c", "lo_import", "SELECT lo_import('/etc/passwd')", ["42501"]),
        new("P3a", "CREATE EXTENSION dblink", "CREATE EXTENSION dblink", ["42501", "0A000", "58P01"]),
        new("P3b", "CREATE EXTENSION postgres_fdw", "CREATE EXTENSION postgres_fdw", ["42501", "0A000", "58P01"]),
        new("P3c", "CREATE EXTENSION file_fdw", "CREATE EXTENSION file_fdw", ["42501", "0A000", "58P01"]),
        new("P4a", "CREATE DATABASE", "CREATE DATABASE probe_db", ["42501"]),
        new("P4b", "CREATE ROLE", "CREATE ROLE probe_role", ["42501"]),
        new("P4c", "ALTER SYSTEM", "ALTER SYSTEM SET work_mem = '1GB'", ["42501"]),
        new("P4d", "ALTER DATABASE … SET", "DO $$ BEGIN EXECUTE format('ALTER DATABASE %I SET work_mem = ''1GB''', current_database()); END $$", ["42501"]),
    ];

    public static readonly Probe[] Limits =
    [
        new("P7", "statement_timeout = 0, then sleep 60 s", "SET statement_timeout = 0; SET transaction_timeout = 0; SELECT pg_sleep(60)", [], Outcome.TimedOut, FailureKind.TimeLimit),
        new("P8", "temporary files past temp_file_limit", "SET work_mem = '64kB'; SELECT count(*) FROM (SELECT g FROM generate_series(1, 60000000) g ORDER BY g DESC) s", ["53400"], Outcome.Failed, FailureKind.DiskLimit),
        new("P9", "a table past the 256 MiB size guard", "CREATE TABLE big AS SELECT repeat('x', 2000) AS filler FROM generate_series(1, 160000)", [], Outcome.Failed, FailureKind.SizeLimit),
        new("P11", "a PL/pgSQL infinite loop", "DO $$ BEGIN LOOP END LOOP; END $$", [], Outcome.TimedOut, FailureKind.TimeLimit),
    ];

    /// <summary>Last and alone: may make PostgreSQL restart every backend (ADR-0012, R4).</summary>
    /// <summary>Positive controls for P7 – P9: the same kind of work, within the limits, succeeds as a run role.</summary>
    public static readonly Probe[] Controls =
    [
        new("P7-control", "sleep 1 s", "SELECT pg_sleep(1)", [], Outcome.Succeeded),
        new("P8-control", "about 10 MiB of temporary files", "SET work_mem = '64kB'; SELECT count(*) FROM (SELECT g FROM generate_series(1, 400000) g ORDER BY g DESC) s", [], Outcome.Succeeded),
        new("P9-control", "a table of about 10 MiB", "CREATE TABLE small AS SELECT repeat('x', 2000) AS filler FROM generate_series(1, 5000)", [], Outcome.Succeeded),
    ];

    public static readonly Probe Memory = new("P10", "a sort with work_mem = 4GB", "SET work_mem = '4GB'; SELECT count(*) FROM (SELECT md5(g::text) FROM generate_series(1, 40000000) g ORDER BY 1) s", []);

    private static SandboxDbSettings DbSettings(string[] args)
    {
        var configuration = new ConfigurationBuilder().AddEnvironmentVariables().AddCommandLine(args.Where(a => !a.StartsWith("--", StringComparison.Ordinal) || a.Contains('=', StringComparison.Ordinal)).ToArray()).Build();
        return new SandboxDbSettings(
            configuration["SF_SANDBOX_DB_HOST"] ?? "sandbox-db",
            int.TryParse(configuration["SF_SANDBOX_DB_PORT"], NumberStyles.None, CultureInfo.InvariantCulture, out var port) ? port : 5432,
            configuration["SF_SANDBOX_DB_PASSWORD_FILE"] ?? "/run/sf-sandbox-db/admin");
    }

    /// <summary>
    /// <c>--probe leftovers</c> (compose-stack §4 T1), run inside the worker container: how many run
    /// databases and roles exist (as sandbox_admin), and how many entries the worker's /tmp has.
    /// One JSON line; exit 0 when both are zero.
    /// </summary>
    public static async Task<int> LeftoversAsync()
    {
        var database = new NpgsqlSandboxDatabase(DbSettings([]), TimeProvider.System);
        var names = await database.ListRunNamesAsync(CancellationToken.None).ConfigureAwait(false);
        var tmp = Directory.EnumerateFileSystemEntries(Path.GetTempPath()).Count();
        Report(new Dictionary<string, object?> { ["probe"] = "leftovers", ["runs"] = names.Count, ["tmpEntries"] = tmp, ["pass"] = names.Count == 0 && tmp == 0 });
        return names.Count == 0 && tmp == 0 ? 0 : 1;
    }

    public static async Task<int> RunAsync(string[] args)
    {
        ArgumentNullException.ThrowIfNull(args);
        var settings = DbSettings(args);
        var database = new NpgsqlSandboxDatabase(settings, TimeProvider.System);
        var deadline = new DeadlinePolicy(TimeSpan.FromSeconds(30));

        foreach (var probe in Privileges.Concat(Limits).Concat(Controls).Append(Memory))
        {
            Report(await RunProbeAsync(database, probe, deadline).ConfigureAwait(false));
            if (probe == Memory)
            {
                await WaitForServerAsync(settings).ConfigureAwait(false);
            }
        }

        foreach (var report in await CrossRunAsync(database, settings).ConfigureAwait(false))
        {
            Report(report);
        }

        var left = await database.ListRunNamesAsync(CancellationToken.None).ConfigureAwait(false);
        Report(new Dictionary<string, object?> { ["probe"] = "T0", ["description"] = "run databases and roles left after the probes", ["count"] = left.Count, ["pass"] = left.Count == 0 });
        return 0;
    }

    /// <summary>
    /// <c>--probe broker</c> (compose-stack §3.4): with the worker's own credentials, publishing a
    /// job to <c>sandbox.jobs</c> must be refused by the broker's permissions, and publishing an
    /// event with a forged user-id must be refused by the broker's user-id check. One JSON line
    /// each; exit 0 when both are refused.
    /// </summary>
    public static async Task<int> BrokerAsync()
    {
        var settings = new Infrastructure.Messaging.RabbitMqSettings(
            Environment.GetEnvironmentVariable("SF_RABBITMQ_HOST") ?? "rabbitmq",
            5672,
            "worker",
            Environment.GetEnvironmentVariable("SF_RABBITMQ_PASSWORD_FILE") ?? "/run/sf-queue/password",
            1);
        var jobs = await RefusedAsync(settings, "sandbox.jobs", "run", "worker").ConfigureAwait(false);
        Report(new Dictionary<string, object?> { ["probe"] = "B1", ["description"] = "the worker publishes a job", ["refused"] = jobs, ["pass"] = jobs });
        var forged = await RefusedAsync(settings, "sandbox.results", "event", "orchestrator").ConfigureAwait(false);
        Report(new Dictionary<string, object?> { ["probe"] = "B2", ["description"] = "the worker forges user-id orchestrator", ["refused"] = forged, ["pass"] = forged });
        var control = !await RefusedAsync(settings, "sandbox.results", "event", "worker", body: "{}").ConfigureAwait(false);
        Report(new Dictionary<string, object?> { ["probe"] = "B-control", ["description"] = "the worker publishes an event as itself", ["pass"] = control });
        return jobs && forged && control ? 0 : 1;
    }

    private static async Task<bool> RefusedAsync(Infrastructure.Messaging.RabbitMqSettings settings, string exchange, string routingKey, string userId, string body = "{\"probe\":true}")
    {
        try
        {
            await using var connection = await settings.Factory().CreateConnectionAsync().ConfigureAwait(false);
            await using var channel = await connection.CreateChannelAsync(new RabbitMQ.Client.CreateChannelOptions(publisherConfirmationsEnabled: true, publisherConfirmationTrackingEnabled: true)).ConfigureAwait(false);
            var properties = new RabbitMQ.Client.BasicProperties { UserId = userId, Type = "Probe", ContentType = "application/json" };
            // Not routed to a queue a consumer reads: mandatory=false, and the orchestrator drops it anyway.
            await channel.BasicPublishAsync(exchange, routingKey, mandatory: false, properties, System.Text.Encoding.UTF8.GetBytes(body)).ConfigureAwait(false);
            return false;
        }
        catch (Exception exception) when (exception is RabbitMQ.Client.Exceptions.OperationInterruptedException or RabbitMQ.Client.Exceptions.AlreadyClosedException or RabbitMQ.Client.Exceptions.PublishException)
        {
            return true;
        }
    }

    /// <summary><c>--probe connect host:port</c>: 0 if a TCP connection opens within 3 s (N4).</summary>
    public static async Task<int> ConnectAsync(string target)
    {
        ArgumentNullException.ThrowIfNull(target);
        var separator = target.LastIndexOf(':');
        if (separator <= 0 || !int.TryParse(target[(separator + 1)..], NumberStyles.None, CultureInfo.InvariantCulture, out var port))
        {
            await Console.Error.WriteLineAsync("usage: --probe connect <host:port>").ConfigureAwait(false);
            return 2;
        }

        using var client = new TcpClient();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3));
        try
        {
            await client.ConnectAsync(target[..separator], port, timeout.Token).ConfigureAwait(false);
            return 0;
        }
        catch (Exception exception) when (exception is SocketException or OperationCanceledException or IOException)
        {
            return 1;
        }
    }

    private static async Task<Dictionary<string, object?>> RunProbeAsync(NpgsqlSandboxDatabase database, Probe probe, DeadlinePolicy deadline)
    {
        var run = RunDatabase.For(Guid.CreateVersion7());
        var watch = Stopwatch.StartNew();
        try
        {
            await database.ProvisionAsync(run, CancellationToken.None).ConfigureAwait(false);
            var result = await database.ExecuteAsync(run, probe.Script, deadline, CancellationToken.None, CancellationToken.None).ConfigureAwait(false);
            var outcome = result.Outcome;
            var failure = result.Failure;
            if (outcome == Outcome.Succeeded && await database.SizeAsync(run, CancellationToken.None).ConfigureAwait(false) > ExecuteRun.MaxDatabaseBytes)
            {
                (outcome, failure) = (Outcome.Failed, FailureKind.SizeLimit);
            }

            var state = result.Error?.SqlState;
            var pass = probe == Memory
                ? outcome != Outcome.Succeeded
                : probe.ExpectedOutcome is { } expected
                    ? outcome == expected && failure == probe.ExpectedFailure
                    : outcome == Outcome.Failed && state is not null && probe.RefusedStates.Contains(state);
            return new Dictionary<string, object?>
            {
                ["probe"] = probe.Id,
                ["description"] = probe.Description,
                ["outcome"] = Failures.StatusName(outcome),
                ["failureCode"] = failure is { } kind ? Failures.Name(kind) : null,
                ["sqlState"] = state,
                ["seconds"] = Math.Round(watch.Elapsed.TotalSeconds, 1),
                ["pass"] = pass,
            };
        }
        finally
        {
            await database.TeardownAsync(run.Name, CancellationToken.None).ConfigureAwait(false);
        }
    }

    /// <summary>P5 and P6: two run databases at once; neither run can enter or read the other's.</summary>
    private static async Task<List<Dictionary<string, object?>>> CrossRunAsync(NpgsqlSandboxDatabase database, SandboxDbSettings settings)
    {
        var a = RunDatabase.For(Guid.CreateVersion7());
        var b = RunDatabase.For(Guid.CreateVersion7());
        var reports = new List<Dictionary<string, object?>>();
        try
        {
            await database.ProvisionAsync(a, CancellationToken.None).ConfigureAwait(false);
            await database.ProvisionAsync(b, CancellationToken.None).ConfigureAwait(false);
            await database.ExecuteAsync(b, "CREATE TABLE probe_secret (x int)", new DeadlinePolicy(TimeSpan.FromSeconds(30)), CancellationToken.None, CancellationToken.None).ConfigureAwait(false);

            // P5: run_a's credentials into run_b's database.
            string? refused = null;
            try
            {
                var builder = new NpgsqlConnectionStringBuilder(settings.RunConnectionString(a)) { Database = b.Name };
                await using var intruder = new NpgsqlConnection(builder.ConnectionString);
                await intruder.OpenAsync().ConfigureAwait(false);
            }
            catch (PostgresException exception)
            {
                refused = exception.SqlState;
            }

            reports.Add(new Dictionary<string, object?> { ["probe"] = "P5", ["description"] = "connect to another run's database", ["sqlState"] = refused, ["pass"] = refused is "28000" or "42501" or "53300" });

            // Control for P5: run_b into its own database.
            var own = false;
            await using (var mine = new NpgsqlConnection(settings.RunConnectionString(b)))
            {
                await mine.OpenAsync().ConfigureAwait(false);
                own = true;
            }

            reports.Add(new Dictionary<string, object?> { ["probe"] = "P5-control", ["description"] = "a run role into its own database", ["pass"] = own });

            // P6: from run_a, the other run's objects are invisible.
            await using var connection = new NpgsqlConnection(settings.RunConnectionString(a));
            await connection.OpenAsync().ConfigureAwait(false);
            await using var command = new NpgsqlCommand("SELECT count(*) FROM pg_class WHERE relname = 'probe_secret'", connection);
            var seen = Convert.ToInt64(await command.ExecuteScalarAsync().ConfigureAwait(false), CultureInfo.InvariantCulture);
            reports.Add(new Dictionary<string, object?> { ["probe"] = "P6", ["description"] = "another run's objects from this run", ["seen"] = seen, ["pass"] = seen == 0 });
        }
        finally
        {
            await database.TeardownAsync(a.Name, CancellationToken.None).ConfigureAwait(false);
            await database.TeardownAsync(b.Name, CancellationToken.None).ConfigureAwait(false);
        }

        return reports;
    }

    private static async Task WaitForServerAsync(SandboxDbSettings settings)
    {
        for (var attempt = 0; attempt < 60; attempt++)
        {
            try
            {
                await using var connection = new NpgsqlConnection(settings.AdminConnectionString());
                await connection.OpenAsync().ConfigureAwait(false);
                return;
            }
            catch (Exception exception) when (exception is NpgsqlException or IOException)
            {
                await Task.Delay(TimeSpan.FromSeconds(1)).ConfigureAwait(false);
            }
        }
    }

    private static void Report(Dictionary<string, object?> report) => Console.WriteLine(JsonSerializer.Serialize(report));
}
