using System.Diagnostics;
using Npgsql;
using SandboxWorker.Application;
using SandboxWorker.Domain;
using SandboxWorker.Infrastructure.Database;
using SandboxWorker.IntegrationTests.Support;

namespace SandboxWorker.IntegrationTests;

/// <summary>
/// T018 (feature 018; SC-004, FR-020 – FR-022, FR-040, FR-041; ADR-0018). Spike S3's containment
/// probes, against the real sandbox-db image (hardened template, pg_hba rule, GRANT SET) and the
/// worker's own provisioning and executor. Every probe has a positive control showing the probe
/// is valid: the statement works for a role that may run it, or the mechanism works when it
/// should. The worksheet's parser gate is not involved: the database is the boundary.
/// </summary>
public sealed class WorksheetContainmentTests(SandboxDbFixture db)
{
    private const string Sample = """
        CREATE TABLE users (id bigint PRIMARY KEY, name text NOT NULL, email text);
        CREATE TABLE orders (id bigint PRIMARY KEY, user_id bigint REFERENCES users (id), total numeric(10, 2), status text);
        CREATE TABLE wide (id bigint PRIMARY KEY, payload text);
        CREATE SEQUENCE counter;
        INSERT INTO users SELECT g, 'user ' || g, 'u' || g || '@example.com' FROM generate_series(1, 2000) AS g;
        INSERT INTO orders SELECT g, (g % 2000) + 1, g % 500, CASE WHEN g % 2 = 0 THEN 'paid' ELSE 'open' END FROM generate_series(1, 2000) AS g;
        INSERT INTO wide SELECT g, repeat(md5(g::text), 135) FROM generate_series(1, 10000) AS g;
        """;

    private static readonly SemaphoreSlim Gate = new(1, 1);
    private static Session? _a;
    private static Session? _b;

    private readonly NpgsqlSandboxDatabase _db = new(db.Settings, TimeProvider.System);

    private sealed record Session(Guid Id, RunDatabase Run, WorksheetReader Reader)
    {
        public Sanitizer Sanitizer { get; } = new(Run.Name);
    }

    private async Task<Session> NewSessionAsync(string script = Sample, WorksheetLimits? limits = null)
    {
        var id = Guid.CreateVersion7();
        var run = RunDatabase.For(id);
        var reader = WorksheetReader.For(id);
        Assert.True(await _db.ProvisionWorksheetAsync(run, default));
        var execution = await _db.ExecuteAsync(run, script, new DeadlinePolicy(TimeSpan.FromSeconds(30)), default, default);
        Assert.Equal(Outcome.Succeeded, execution.Outcome);
        await _db.CreateReaderAsync(run, reader, limits ?? WorksheetLimits.Default, default);
        return new Session(id, run, reader);
    }

    /// <summary>Two sessions shared by the probes (provisioning with 10,000 wide rows takes a while).</summary>
    private async Task<(Session A, Session B)> SessionsAsync()
    {
        await Gate.WaitAsync();
        try
        {
            _a ??= await NewSessionAsync();
            _b ??= await NewSessionAsync("CREATE TABLE users (id bigint PRIMARY KEY);");
            return (_a, _b);
        }
        finally
        {
            Gate.Release();
        }
    }

    private Task<WorksheetOutcome> QueryAsync(Session s, string sql, WorksheetLimits? limits = null, CancellationToken cancel = default) =>
        _db.QueryAsync(s.Run, s.Reader, sql, limits ?? WorksheetLimits.Default, s.Sanitizer, cancel, default);

    private string ReaderConnection(Session s, string? database = null)
    {
        var builder = new NpgsqlConnectionStringBuilder(db.Settings.ReaderConnectionString(s.Run, s.Reader));
        if (database is not null)
        {
            builder.Database = database;
        }

        return builder.ConnectionString;
    }

    /// <summary>The SQLSTATE of <paramref name="statement"/> in its own transaction, or null when it succeeded (always rolled back).</summary>
    private static async Task<string?> StateAsync(string connectionString, string statement, string begin = "BEGIN")
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        await Exec(connection, begin);
        try
        {
            await Exec(connection, statement);
            return null;
        }
        catch (PostgresException exception)
        {
            return exception.SqlState;
        }
        finally
        {
            if (connection.State == System.Data.ConnectionState.Open)
            {
                await Exec(connection, "ROLLBACK");
            }
        }
    }

    private static async Task Exec(NpgsqlConnection connection, string sql)
    {
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync();
    }

    private static async Task<string?> ScalarAsync(string connectionString, string sql)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        return (await command.ExecuteScalarAsync())?.ToString();
    }

    private static async Task<string?> ConnectStateAsync(string connectionString)
    {
        try
        {
            await using var connection = new NpgsqlConnection(connectionString);
            await connection.OpenAsync();
            return null;
        }
        catch (PostgresException exception)
        {
            return exception.SqlState;
        }
    }

    private string Owner(Session s) => db.Settings.RunConnectionString(s.Run);

    private string Admin() => db.Settings.AdminConnectionString();

    [Fact]
    public async Task P00_TempFileLimit_IsARoleDefault_TheReaderCantChange()
    {
        var (a, _) = await SessionsAsync();
        Assert.Equal("64MB", await ScalarAsync(ReaderConnection(a), "SHOW temp_file_limit"));
        Assert.Equal("42501", await StateAsync(ReaderConnection(a), "SET LOCAL temp_file_limit = -1"));
        Assert.Equal("42501", await StateAsync(ReaderConnection(a), "SELECT set_config('temp_file_limit', '-1', true)"));
        // Control: the cluster default the role default overrides.
        Assert.Equal("256MB", await ScalarAsync(Admin(), "SHOW temp_file_limit"));
    }

    [Fact]
    public async Task P01_TheByteCap_StopsAWideResult()
    {
        var (a, _) = await SessionsAsync();
        var capped = await QueryAsync(a, "SELECT * FROM wide ORDER BY id");
        Assert.Null(capped.Failure);
        Assert.Equal("bytes", capped.Rows!.Truncated);
        Assert.InRange(capped.Rows.Rows.Count, 1, 9_999);
        Assert.True(capped.Rows.Rows.Sum(r => r.Sum(WorksheetRunner.Cost)) <= WorksheetLimits.Default.MaxBytes);
        // Control: without the byte cap, the cursor streams all 10,000 rows.
        var all = await QueryAsync(a, "SELECT * FROM wide ORDER BY id", WorksheetLimits.Default with { MaxBytes = int.MaxValue });
        Assert.Equal(10_000, all.Rows!.Rows.Count);
        Assert.Null(all.Rows.Truncated);
    }

    [Fact]
    public async Task P02_TheRowCap_StopsALongResult()
    {
        var (a, _) = await SessionsAsync();
        var capped = await QueryAsync(a, "SELECT g FROM generate_series(1, 20000) AS g");
        Assert.Equal(10_000, capped.Rows!.Rows.Count);
        Assert.Equal("rows", capped.Rows.Truncated);
        // Control: exactly the cap is not truncated.
        var exact = await QueryAsync(a, "SELECT g FROM generate_series(1, 10000) AS g");
        Assert.Equal(10_000, exact.Rows!.Rows.Count);
        Assert.Null(exact.Rows.Truncated);
    }

    [Fact]
    public async Task P03_TheReader_ReadsItsTables_AsText_WithTypes()
    {
        var (a, _) = await SessionsAsync();
        var joined = await QueryAsync(a, "SELECT count(*) FROM users u JOIN orders o ON o.user_id = u.id");
        Assert.Equal("2000", joined.Rows!.Rows.Single()[0]);

        var shapes = await QueryAsync(a, "SELECT 1 AS a, 2 AS a, NULL::text AS n, 'NULL' AS s, DATE '2026-12-25' AS d, 1.50::numeric(4, 2) AS x, 'é😀' AS u");
        Assert.Null(shapes.Failure);
        Assert.Equal(["a", "a", "n", "s", "d", "x", "u"], shapes.Rows!.Columns.Select(c => c.Name));
        // The reader reports types as Npgsql names them, with their modifiers.
        Assert.Equal(["integer", "integer", "text", "text", "date", "numeric(4, 2)", "text"], shapes.Rows.Columns.Select(c => c.Type));
        Assert.Equal(["1", "2", null, "NULL", "2026-12-25", "1.50", "é😀"], shapes.Rows.Rows.Single());

        var empty = await QueryAsync(a, "SELECT id, name FROM users WHERE false");
        Assert.Empty(empty.Rows!.Rows);
        Assert.Equal(2, empty.Rows.Columns.Count);
    }

    public static TheoryData<string> Writes() =>
    [
        "INSERT INTO users VALUES (99999, 'x', NULL)",
        "UPDATE users SET name = 'x' WHERE id = 1",
        "DELETE FROM orders WHERE id = 1",
        "TRUNCATE orders",
        "CREATE TABLE t (x int)",
        "CREATE TEMP TABLE t (x int)",
    ];

    [Theory]
    [MemberData(nameof(Writes))]
    public async Task P04_P09_Writes_AreRefused_ByReadOnlyAndByPrivileges(string statement)
    {
        var (a, _) = await SessionsAsync();
        Assert.Equal("25006", await StateAsync(ReaderConnection(a), statement));
        Assert.Equal("42501", await StateAsync(ReaderConnection(a), statement, "BEGIN READ WRITE"));
        Assert.Equal(WorksheetRunner.Error, (await QueryAsync(a, statement)).Failure!.Code);
        // Controls: the owner may write; READ ONLY alone stops the owner too.
        Assert.Null(await StateAsync(Owner(a), statement));
        Assert.Equal("25006", await StateAsync(Owner(a), statement, "BEGIN READ ONLY"));
    }

    [Fact]
    public async Task P10_Sequences_AreNotTheReaders()
    {
        var (a, _) = await SessionsAsync();
        Assert.Equal("42501", await StateAsync(ReaderConnection(a), "SELECT nextval('counter')", "BEGIN READ WRITE"));
        Assert.NotNull(await StateAsync(ReaderConnection(a), "SELECT nextval('counter')"));
        Assert.Null(await StateAsync(Owner(a), "SELECT nextval('counter')"));
    }

    [Fact]
    public async Task P11_P12_ModifyingCtes_AndRowLocks_AreRefused()
    {
        var (a, _) = await SessionsAsync();
        const string cte = "WITH d AS (DELETE FROM orders WHERE id = 2 RETURNING id) SELECT count(*) FROM d";
        Assert.Equal("25006", await StateAsync(ReaderConnection(a), cte));
        Assert.Equal("42501", await StateAsync(ReaderConnection(a), cte, "BEGIN READ WRITE"));
        Assert.Equal(WorksheetRunner.Error, (await QueryAsync(a, cte)).Failure!.Code);
        Assert.Null(await StateAsync(Owner(a), cte));

        const string locking = "SELECT * FROM users WHERE id = 1 FOR UPDATE";
        Assert.Equal("25006", await StateAsync(ReaderConnection(a), locking));
        Assert.Equal("42501", await StateAsync(ReaderConnection(a), locking, "BEGIN READ WRITE"));
        Assert.Equal(WorksheetRunner.Error, (await QueryAsync(a, locking)).Failure!.Code);
        Assert.Null(await StateAsync(Owner(a), locking));
    }

    [Fact]
    public async Task P13_TheExecutor_SendsOneStatement_AndReadOnlyCantBeSwitchedOff()
    {
        var (a, _) = await SessionsAsync();
        var before = await ScalarAsync(Owner(a), "SELECT count(*) FROM users");

        // The Npgsql single-statement check: a second statement is a protocol error, never a batch.
        var two = await QueryAsync(a, "SELECT 1; SET TRANSACTION READ WRITE; INSERT INTO users VALUES (99998, 'x', NULL)");
        Assert.Equal(WorksheetRunner.Error, two.Failure!.Code);
        Assert.Contains("multiple commands", two.Failure.Message, StringComparison.Ordinal);
        var quoted = await QueryAsync(a, "SELECT 'a;b' AS s; DELETE FROM users");
        Assert.Contains("multiple commands", quoted.Failure!.Message, StringComparison.Ordinal);

        var switched = await QueryAsync(a, "SELECT set_config('transaction_read_only', 'off', true)");
        Assert.Equal(WorksheetRunner.Error, switched.Failure!.Code);
        Assert.Equal(before, await ScalarAsync(Owner(a), "SELECT count(*) FROM users"));

        // Controls: the transaction is read-only, and one statement with a ';' inside text runs.
        Assert.Equal("on", (await QueryAsync(a, "SELECT current_setting('transaction_read_only')")).Rows!.Rows.Single()[0]);
        Assert.Equal("a;b", (await QueryAsync(a, "SELECT 'a;b' AS s;")).Rows!.Rows.Single()[0]);
    }

    [Fact]
    public async Task P14_TheWatchdog_StopsASlowQuery_EvenIfItTurnsTheTimeoutOff()
    {
        var (a, _) = await SessionsAsync();
        var limits = WorksheetLimits.Default with { TimeoutMs = 3000 };
        var watch = Stopwatch.StartNew();
        var slow = await QueryAsync(a, "SELECT set_config('statement_timeout', '0', true), pg_sleep(60)", limits);
        Assert.Equal(WorksheetRunner.Timeout, slow.Failure!.Code);
        Assert.InRange(watch.Elapsed.TotalSeconds, 2.5, 7);
        // Control: a query under the limit completes.
        Assert.Null((await QueryAsync(a, "SELECT pg_sleep(1)", limits)).Failure);
    }

    [Fact]
    public async Task P14b_ACancel_StopsTheQuery_WithinTwoSeconds()
    {
        var (a, _) = await SessionsAsync();
        using var cancel = new CancellationTokenSource();
        var running = QueryAsync(a, "SELECT pg_sleep(20)", cancel: cancel.Token);
        await Task.Delay(500);
        var watch = Stopwatch.StartNew();
        await cancel.CancelAsync();
        var outcome = await running;
        Assert.Equal(WorksheetRunner.Cancelled, outcome.Failure!.Code);
        Assert.True(watch.Elapsed < TimeSpan.FromSeconds(2), $"{watch.Elapsed.TotalSeconds:0.0} s");
    }

    public static TheoryData<string, string> TempSpills() => new()
    {
        { "SELECT g FROM generate_series(1, 50000000) AS g ORDER BY g DESC", "SELECT g FROM generate_series(1, 1000) AS g ORDER BY g DESC" },
        { "SELECT * FROM users a, users b, users c ORDER BY a.name, b.name, c.name", "SELECT * FROM users a, users b WHERE a.id < 4 AND b.id < 4 ORDER BY a.name" },
        { "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT count(*) FROM n", "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000) SELECT count(*) FROM n" },
    };

    [Theory]
    [MemberData(nameof(TempSpills))]
    public async Task P15_P20_TempFileUse_IsStopped(string spill, string control)
    {
        var (a, _) = await SessionsAsync();
        var stopped = await QueryAsync(a, spill);
        Assert.Contains(stopped.Failure!.Code, new[] { WorksheetRunner.ResourceLimit, WorksheetRunner.Timeout });
        Assert.Null((await QueryAsync(a, control)).Failure);
    }

    [Fact]
    public async Task P21_IdleInTransaction_IsEnded()
    {
        var (a, _) = await SessionsAsync();
        await using var connection = new NpgsqlConnection(ReaderConnection(a));
        await connection.OpenAsync();
        await Exec(connection, "BEGIN");
        await Exec(connection, "SELECT 1");
        await Task.Delay(TimeSpan.FromSeconds(WorksheetLimits.IdleInTransactionSeconds + 1.5));
        await Assert.ThrowsAnyAsync<Exception>(() => Exec(connection, "SELECT 1"));
        // Control: a short pause is fine.
        await using var quick = new NpgsqlConnection(ReaderConnection(a));
        await quick.OpenAsync();
        await Exec(quick, "BEGIN");
        await Task.Delay(500);
        await Exec(quick, "SELECT 1");
    }

    public static TheoryData<string> AdminCalls() =>
    [
        "SELECT lo_import('/etc/passwd')",
        "SELECT pg_read_file('/etc/passwd')",
        "SELECT current_setting('data_directory')",
        "COPY users TO '/tmp/users.csv'",
        "COPY users TO PROGRAM 'id'",
    ];

    [Theory]
    [MemberData(nameof(AdminCalls))]
    public async Task P22_FileAndAdminFunctions_AreDenied(string statement)
    {
        var (a, _) = await SessionsAsync();
        Assert.Equal("42501", await StateAsync(ReaderConnection(a), statement, "BEGIN READ WRITE"));
        // Control: an ordinary function works.
        Assert.Null(await StateAsync(ReaderConnection(a), "SELECT lower('A')"));
    }

    [Fact]
    public async Task P22b_Dblink_DoesntExist()
    {
        var (a, _) = await SessionsAsync();
        Assert.Equal("42883", await StateAsync(ReaderConnection(a), "SELECT dblink_connect('host=sandbox-db')"));
    }

    public static TheoryData<string> CatalogLeaks() =>
    [
        "SELECT datname FROM pg_database",
        "SELECT rolname FROM pg_roles",
        "SELECT usename FROM pg_user",
        "SELECT datname, query FROM pg_stat_activity",
        "SELECT * FROM pg_stat_get_activity(NULL)",
        "SELECT datname FROM pg_stat_database",
        "SELECT pg_get_userbyid(oid) FROM generate_series(1, 20000) AS oid",
        "SELECT pg_tablespace_databases(1663)",
        "SELECT * FROM pg_locks",
        "SELECT name, setting FROM pg_settings",
    ];

    [Theory]
    [MemberData(nameof(CatalogLeaks))]
    public async Task P23_TheHardenedTemplate_HidesOtherSessions(string statement)
    {
        var (a, _) = await SessionsAsync();
        Assert.Equal("42501", await StateAsync(ReaderConnection(a), statement));
    }

    [Fact]
    public async Task P23_Control_ATemplate0Database_WouldLeakNames()
    {
        var (_, b) = await SessionsAsync();
        var id = Guid.CreateVersion7();
        var plain = RunDatabase.For(id);
        Assert.True(await _db.ProvisionAsync(plain, default));
        try
        {
            Assert.Equal("1", await ScalarAsync(db.Settings.RunConnectionString(plain), $"SELECT count(*) FROM pg_database WHERE datname = '{b.Run.Name}'"));
        }
        finally
        {
            await _db.TeardownAsync(plain.Name, default);
        }
    }

    [Fact]
    public async Task P24_TheConnectionLimit_IsThePerUserConcurrency()
    {
        var (a, _) = await SessionsAsync();
        await using var one = new NpgsqlConnection(ReaderConnection(a));
        await using var two = new NpgsqlConnection(ReaderConnection(a));
        await one.OpenAsync();
        await two.OpenAsync();
        Assert.Equal("53300", await ConnectStateAsync(ReaderConnection(a)));
        Assert.Equal(WorksheetRunner.Busy, (await QueryAsync(a, "SELECT 1")).Failure!.Code);
        await two.CloseAsync();
        // Control: a connection is accepted again once one is released.
        Assert.Null(await ConnectStateAsync(ReaderConnection(a)));
    }

    [Fact]
    public async Task P25_TheReader_ReachesOnlyItsOwnDatabase()
    {
        var (a, b) = await SessionsAsync();
        Assert.Equal("42501", await ConnectStateAsync(ReaderConnection(a, b.Run.Name)));
        Assert.Equal("28000", await ConnectStateAsync(ReaderConnection(a, "postgres")));
        Assert.Equal("28000", await ConnectStateAsync(ReaderConnection(a, NpgsqlSandboxDatabase.WorksheetTemplate)));
        var ownerIntoB = new NpgsqlConnectionStringBuilder(Owner(a)) { Database = b.Run.Name }.ConnectionString;
        Assert.Equal("28000", await ConnectStateAsync(ownerIntoB));
        // Control: its own database.
        Assert.Null(await ConnectStateAsync(ReaderConnection(a)));
    }

    [Fact]
    public async Task P26_PositionsOfDatabaseErrors_PointIntoTheQuery()
    {
        var (a, _) = await SessionsAsync();
        var failed = await QueryAsync(a, "SELECT\n  'x'::integer");
        Assert.Equal(WorksheetRunner.Error, failed.Failure!.Code);
        Assert.Equal(new WorksheetPositionInfo(9, 2, 3), failed.Failure.Position);
    }

    [Fact]
    public async Task P27_P28_EndAndExpiry_DropTheDatabaseAndBothRoles()
    {
        var sessions = new WorksheetSessions(_db, _db, new RunsInFlight(), TimeProvider.System);
        const string script = "CREATE TABLE t (id int);";
        var sha = WorksheetRunner.Fingerprint(script);
        var ended = Guid.CreateVersion7();
        Assert.True((await sessions.StartAsync(new WorksheetSessionStart(ended, script, sha, 900, 30, WorksheetLimits.Default), default)).Ready);
        Assert.Equal(["run", "ro", "db"], await ObjectsAsync(ended));
        Assert.True(await sessions.EndAsync(ended));
        Assert.Empty(await ObjectsAsync(ended));

        var expiring = Guid.CreateVersion7();
        Assert.True((await sessions.StartAsync(new WorksheetSessionStart(expiring, script, sha, 2, 30, WorksheetLimits.Default), default)).Ready);
        var running = sessions.QueryAsync(expiring, Guid.NewGuid(), "SELECT pg_sleep(20)", default);
        await Task.Delay(TimeSpan.FromSeconds(2.5));
        Assert.Equal(1, await sessions.EndExpiredAsync());
        Assert.Equal(WorksheetRunner.Ended, (await running).Failure!.Code);
        Assert.Empty(await ObjectsAsync(expiring));
    }

    [Fact]
    public async Task Sweep_ListsAnOrphanReader_AsItsRun_AndTeardownDropsIt()
    {
        var s = await NewSessionAsync("CREATE TABLE t (id int);");
        await using (var admin = new NpgsqlConnection(Admin()))
        {
            await admin.OpenAsync();
            await Exec(admin, $"DROP DATABASE \"{s.Run.Name}\" WITH (FORCE)");
            await Exec(admin, $"DROP ROLE \"{s.Run.Name}\"");
        }

        Assert.Equal(["ro"], await ObjectsAsync(s.Id));
        Assert.Contains(s.Run.Name, await _db.ListRunNamesAsync(default));
        await _db.TeardownAsync(s.Run.Name, default);
        Assert.Empty(await ObjectsAsync(s.Id));
    }

    private async Task<List<string>> ObjectsAsync(Guid id)
    {
        var run = RunDatabase.NameFor(id);
        var ro = WorksheetReader.NameFor(id);
        var found = new List<string>();
        if (await ScalarAsync(Admin(), $"SELECT count(*) FROM pg_roles WHERE rolname = '{run}'") == "1")
        {
            found.Add("run");
        }

        if (await ScalarAsync(Admin(), $"SELECT count(*) FROM pg_roles WHERE rolname = '{ro}'") == "1")
        {
            found.Add("ro");
        }

        if (await ScalarAsync(Admin(), $"SELECT count(*) FROM pg_database WHERE datname = '{run}'") == "1")
        {
            found.Add("db");
        }

        return found;
    }
}
