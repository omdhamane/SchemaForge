using SandboxWorker.Domain;

namespace SandboxWorker.UnitTests.Domain;

/// <summary>T031 (contracts/execution.md §5; FR-022, FR-023, SC-007): the worker's sanitizer.</summary>
public sealed class SanitizerTests
{
    private const string Run = "run_0196f0a0000070008000000000000001";
    private static readonly Sanitizer Clean = new(Run);

    [Theory]
    [InlineData("relation \"customer\" already exists", "relation \"customer\" already exists")]
    [InlineData("permission denied for database " + Run, "permission denied for database run")]
    [InlineData("role \"" + Run + "\" is not permitted to log in", "role \"run\" is not permitted to log in")]
    [InlineData("must be owner of database postgres; ask sandbox_admin", "must be owner of database admin; ask admin")]
    [InlineData("could not connect to server at 10.89.0.4:5432", "could not connect to server at [redacted]")]
    [InlineData("host fe80::42:acff:fe11:2 unreachable", "host [redacted] unreachable")]
    [InlineData("connection to sandbox-db refused", "connection to [redacted] refused")]
    [InlineData("could not open file \"/var/lib/postgresql/data/base/16384/1259\": No such file", "could not open file \"[path]\": No such file")]
    [InlineData("PostgreSQL 17.6 on x86_64-pc-linux-musl, compiled by gcc (Alpine 14.2.0) 14.2.0, 64-bit", "PostgreSQL 17")]
    public void Text_IsSanitized(string input, string expected)
    {
        Assert.Equal(expected, Clean.Text(input));
    }

    [Fact]
    public void Text_KeepsUserModelText_AndQuotes()
    {
        const string message = "column \"order_date\" is of type date but default expression is of type text";
        Assert.Equal(message, Clean.Text(message));
        Assert.Equal("table \"x<script>\" ok", Clean.Text("table \"x<script>\" ok"));
    }

    [Fact]
    public void Error_KeepsOnlyTheAllowedFields()
    {
        var error = new DatabaseError(
            Severity: "ERROR",
            SqlState: "42P07",
            MessageText: "relation \"customer\" already exists",
            Detail: "Key (id)=(1) at 10.0.0.1",
            Hint: "Rename it.",
            Position: 0);
        var entry = Clean.Error(error, script: "BEGIN;\nCREATE TABLE customer ();\n", at: DateTimeOffset.UnixEpoch);
        Assert.Equal("error", entry.Kind);
        Assert.Equal("42P07", entry.SqlState);
        Assert.Equal("relation \"customer\" already exists", entry.Message);
        Assert.Equal("Key (id)=(1) at [redacted]", entry.Detail);
        Assert.Equal("Rename it.", entry.Hint);
        Assert.Null(entry.Line);
    }

    [Fact]
    public void Error_WithAPosition_GetsItsLineAndColumn()
    {
        const string script = "BEGIN;\nCREATE TABLE a (id bogus);\nCOMMIT;\n";
        var position = script.IndexOf("bogus", StringComparison.Ordinal) + 1;
        var entry = Clean.Error(new DatabaseError("ERROR", "42704", "type \"bogus\" does not exist", null, null, position), script, DateTimeOffset.UnixEpoch);
        Assert.Equal(2, entry.Line);
        Assert.Equal(20, entry.Column);
    }

    [Theory]
    [InlineData("NOTICE", true)]
    [InlineData("WARNING", true)]
    [InlineData("DEBUG", false)]
    [InlineData("LOG", false)]
    [InlineData("INFO", false)]
    public void Notices_AreKeptOnlyFromNoticeAndWarning(string severity, bool kept)
    {
        Assert.Equal(kept, Sanitizer.KeepsNotice(severity));
    }

    [Fact]
    public void Log_IsCutAt200Entries_WithANote()
    {
        var log = new RunLog(DateTimeOffset.UnixEpoch);
        for (var i = 0; i < 250; i++)
        {
            log.Timeline($"entry {i}");
        }

        var entries = log.Entries();
        Assert.Equal(200, entries.Count);
        Assert.Equal("Log truncated at 64 KiB", entries[^1].Message);
    }

    [Fact]
    public void Log_IsCutAt64KiB_WithANote()
    {
        var log = new RunLog(DateTimeOffset.UnixEpoch);
        for (var i = 0; i < 40; i++)
        {
            log.Timeline(new string('x', 4000));
        }

        var entries = log.Entries();
        Assert.True(RunLog.SerializedBytes(entries) <= RunLog.MaxBytes);
        Assert.Equal("Log truncated at 64 KiB", entries[^1].Message);
    }

    [Fact]
    public void Log_EntriesAreCutTo4096Characters()
    {
        var log = new RunLog(DateTimeOffset.UnixEpoch);
        log.Timeline(new string('y', 5000));
        Assert.Equal(4096, log.Entries()[0].Message.Length);
    }
}
