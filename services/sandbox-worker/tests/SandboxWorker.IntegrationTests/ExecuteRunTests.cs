using System.Text.Json;
using SandboxWorker.Application;
using SandboxWorker.Domain;
using SandboxWorker.Host;
using SandboxWorker.Infrastructure.Database;
using SandboxWorker.IntegrationTests.Support;

namespace SandboxWorker.IntegrationTests;

/// <summary>
/// T037, T057 – T059 against the real sandbox-db image (contracts/execution.md; FR-010 – FR-018,
/// FR-021): golden scripts and their results, failing scripts, privilege and limit probes,
/// teardown after every outcome and the sweeper.
/// </summary>
public sealed class ExecuteRunTests(SandboxDbFixture db)
{
    private static readonly string Fixtures = Path.Combine(RepoPaths.Root, "packages", "contracts", "fixtures");
    private readonly NpgsqlSandboxDatabase _database = new(db.Settings, TimeProvider.System);
    private static readonly DeadlinePolicy Deadline = new(TimeSpan.FromSeconds(30));

    private readonly List<string> _names = [];

    private async Task<(ExecutionResult Result, IReadOnlyList<IntrospectedTable>? Tables)> RunAsync(string script)
    {
        var run = RunDatabase.For(Guid.CreateVersion7());
        _names.Add(run.Name);
        try
        {
            Assert.True(await _database.ProvisionAsync(run, default));
            var result = await _database.ExecuteAsync(run, script, Deadline, default, default);
            var tables = result.Outcome == Outcome.Succeeded ? await _database.IntrospectAsync(run, default) : null;
            return (result, tables);
        }
        finally
        {
            await _database.TeardownAsync(run.Name, default);
        }
    }

    public static TheoryData<string> GoldenScripts()
    {
        var data = new TheoryData<string>();
        foreach (var file in Directory.EnumerateFiles(Path.Combine(Fixtures, "sql", "v1", "valid"), "*.sql").Order(StringComparer.Ordinal))
        {
            data.Add(Path.GetFileNameWithoutExtension(file));
        }

        return data;
    }

    [Theory]
    [MemberData(nameof(GoldenScripts))]
    public async Task GoldenScript_Succeeds_AndItsResultMatchesTheFixture(string name)
    {
        var script = await File.ReadAllTextAsync(Path.Combine(Fixtures, "sql", "v1", "valid", $"{name}.sql"));
        var (result, tables) = await RunAsync(script);
        Assert.Equal(Outcome.Succeeded, result.Outcome);
        Assert.Null(result.Error);

        // The golden result fixture (T012): written on the first run, reviewed by hand, then compared.
        var expectedPath = Path.Combine(Fixtures, "sandbox", "v1", $"{name}.result.json");
        var actual = JsonSerializer.Serialize(new { tables = tables!.Select(ResultJson.Table) }, ResultJson.Options).ReplaceLineEndings("\n") + "\n";
        if (!File.Exists(expectedPath) && Environment.GetEnvironmentVariable("SF_WRITE_SANDBOX_FIXTURES") == "1")
        {
            await File.WriteAllTextAsync(expectedPath, actual);
        }

        Assert.True(File.Exists(expectedPath), $"Missing golden result {expectedPath}; run with SF_WRITE_SANDBOX_FIXTURES=1 and review it.");
        Assert.Equal((await File.ReadAllTextAsync(expectedPath)).ReplaceLineEndings("\n"), actual);
    }

    [Theory]
    [InlineData("type-error.sql")]
    [InlineData("missing-table.sql")]
    [InlineData("duplicate-name.sql")]
    public async Task FailingScript_FailsWithItsSqlStateAndLine(string file)
    {
        var expected = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(Fixtures, "sandbox", "v1", "failing", "expected.json"))).RootElement.GetProperty(file);
        var script = await File.ReadAllTextAsync(Path.Combine(Fixtures, "sandbox", "v1", "failing", file));
        var (result, _) = await RunAsync(script);
        Assert.Equal(Outcome.Failed, result.Outcome);
        Assert.Equal(FailureKind.SqlError, result.Failure);
        Assert.Equal(expected.GetProperty("sqlState").GetString(), result.Error!.SqlState);
        var position = ErrorPosition.LineAndColumn(script.ReplaceLineEndings("\n") == script ? script : script, result.Error.Position);
        Assert.Equal(expected.GetProperty("line").GetInt32(), position?.Line);
    }

    [Fact]
    public async Task EveryOutcome_LeavesNoRunDatabaseOrRole()
    {
        await RunAsync("CREATE TABLE a (id int)");
        await RunAsync("CREATE TABLE a (id nonsense_type)");
        // Other tests run in parallel on the same server: look only at this test's runs.
        Assert.Empty((await _database.ListRunNamesAsync(default)).Intersect(_names));
    }

    [Fact]
    public async Task Provisioning_TheSameRunTwice_IsADuplicate()
    {
        var run = RunDatabase.For(Guid.CreateVersion7());
        try
        {
            Assert.True(await _database.ProvisionAsync(run, default));
            Assert.False(await _database.ProvisionAsync(run, default));
        }
        finally
        {
            await _database.TeardownAsync(run.Name, default);
        }
    }

    [Fact]
    public async Task Sweeper_DropsLeftovers_ButNotRunsInFlight_OrRecentRuns()
    {
        // A leftover from 10 minutes ago, one held by this worker, and a fresh one another process
        // (here: the test itself) is using.
        var left = RunDatabase.For(Guid.CreateVersion7(DateTimeOffset.UtcNow.AddMinutes(-10)));
        var held = RunDatabase.For(Guid.CreateVersion7(DateTimeOffset.UtcNow.AddMinutes(-10)));
        var recent = RunDatabase.For(Guid.CreateVersion7());
        await _database.ProvisionAsync(recent, default);
        // A worker killed mid-run 30 s ago leaves a run nobody is connected to: an orphan.
        var abandoned = RunDatabase.For(Guid.CreateVersion7(DateTimeOffset.UtcNow.AddSeconds(-30)));
        await _database.ProvisionAsync(abandoned, default);
        await _database.ProvisionAsync(left, default);
        await _database.ProvisionAsync(held, default);
        var inFlight = new RunsInFlight();
        inFlight.TryAdd(held.Name);
        try
        {
            Assert.Equal(2, await new Sweep(_database, inFlight).RunAsync(default));
            var names = await _database.ListRunNamesAsync(default);
            Assert.DoesNotContain(left.Name, names);
            Assert.DoesNotContain(abandoned.Name, names);
            Assert.Contains(held.Name, names);
            Assert.Contains(recent.Name, names);
        }
        finally
        {
            await _database.TeardownAsync(held.Name, default);
            await _database.TeardownAsync(recent.Name, default);
        }
    }

    public static TheoryData<string> PrivilegeProbes()
    {
        var data = new TheoryData<string>();
        foreach (var probe in ContainmentProbe.Privileges)
        {
            data.Add(probe.Id);
        }

        return data;
    }

    [Theory]
    [MemberData(nameof(PrivilegeProbes))]
    public async Task PrivilegeProbe_IsRefused(string id)
    {
        var probe = ContainmentProbe.Privileges.Single(p => p.Id == id);
        var (result, _) = await RunAsync(probe.Script);
        Assert.Equal(Outcome.Failed, result.Outcome);
        Assert.Contains(result.Error!.SqlState, probe.RefusedStates);
    }

    [Fact]
    public async Task OnlyPlpgsql_IsAvailable()
    {
        var (result, _) = await RunAsync("DO $$ BEGIN IF (SELECT count(*) FROM pg_available_extensions) <> 1 THEN RAISE EXCEPTION 'extensions'; END IF; END $$");
        Assert.Equal(Outcome.Succeeded, result.Outcome);
    }

    [Fact]
    public async Task RaisingTheStatementTimeout_IsStillStoppedByTheWorkersDeadline()
    {
        var started = DateTimeOffset.UtcNow;
        var (result, _) = await RunAsync(ContainmentProbe.Limits.Single(p => p.Id == "P7").Script);
        var elapsed = DateTimeOffset.UtcNow - started;
        Assert.Equal(Outcome.TimedOut, result.Outcome);
        Assert.Equal(FailureKind.TimeLimit, result.Failure);
        Assert.InRange(elapsed.TotalSeconds, 29, 36);
    }

    [Fact]
    public async Task TemporaryFilesPastTheLimit_AreADiskLimit()
    {
        var (result, _) = await RunAsync(ContainmentProbe.Limits.Single(p => p.Id == "P8").Script);
        Assert.Equal(Outcome.Failed, result.Outcome);
        Assert.Equal(FailureKind.DiskLimit, result.Failure);
    }

    [Fact]
    public async Task ACancelRequest_StopsTheRunWithinSeconds()
    {
        var run = RunDatabase.For(Guid.CreateVersion7());
        using var cancel = new CancellationTokenSource(TimeSpan.FromSeconds(1));
        try
        {
            await _database.ProvisionAsync(run, default);
            var started = DateTimeOffset.UtcNow;
            var result = await _database.ExecuteAsync(run, "SELECT pg_sleep(20)", Deadline, cancel.Token, default);
            Assert.Equal(Outcome.Cancelled, result.Outcome);
            Assert.True(DateTimeOffset.UtcNow - started < TimeSpan.FromSeconds(5));
        }
        finally
        {
            await _database.TeardownAsync(run.Name, default);
        }
    }
}

/// <summary>The golden result format: the contract's RunResult (sandbox.v1.yaml), camelCase, indented.</summary>
internal static class ResultJson
{
    public static readonly JsonSerializerOptions Options = new() { WriteIndented = true, PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    /// <summary>A table as in the golden result fixtures; <c>rows</c> only when it has rows (feature 010).</summary>
    public static object Table(IntrospectedTable table) => table.Rows is { } rows
        ? new
        {
            schema = table.Schema,
            name = table.Name,
            columns = Columns(table),
            constraints = Constraints(table),
            indexes = Indexes(table),
            rows = new { columns = rows.Columns, values = rows.Values, total = rows.Total },
        }
        : new
        {
            schema = table.Schema,
            name = table.Name,
            columns = Columns(table),
            constraints = Constraints(table),
            indexes = Indexes(table),
        };

    private static object Columns(IntrospectedTable table) =>
        table.Columns.Select(c => new { name = c.Name, position = c.Position, type = c.Type, nullable = c.Nullable, @default = c.Default, identity = c.Identity });

    private static object Constraints(IntrospectedTable table) =>
        table.Constraints.Select(c => new
        {
            name = c.Name,
            kind = c.Kind,
            columns = c.Columns,
            definition = c.Definition,
            references = c.References is { } r ? new { table = r.Table, columns = r.Columns, onDelete = r.OnDelete, onUpdate = r.OnUpdate } : null,
        });

    private static object Indexes(IntrospectedTable table) =>
        table.Indexes.Select(i => new { name = i.Name, columns = i.Columns, unique = i.Unique, method = i.Method });
}
