using SandboxOrchestrator.Domain;

namespace SandboxOrchestrator.UnitTests.Domain;

/// <summary>
/// The orchestrator's second pass over log and result text before storing it (research R12,
/// FR-023, SC-007): whatever the worker's sanitizer missed is redacted here.
/// </summary>
public sealed class StoredTextScanTests
{
    [Theory]
    [InlineData("could not connect to 10.42.0.7", "could not connect to [redacted]")]
    [InlineData("host 172.20.1.3:5432 refused", "host [redacted] refused")]
    [InlineData("listening on [fe80::1%eth0]:5432", "listening on [redacted]")]
    [InlineData("connection to ::1 failed", "connection to [redacted] failed")]
    [InlineData("server sandbox-db:5432 is down", "server [redacted] is down")]
    [InlineData("rabbitmq unreachable", "[redacted] unreachable")]
    [InlineData("see project-service logs", "see [redacted] logs")]
    [InlineData("could not open file \"/var/lib/postgresql/data/base/1\"", "could not open file \"[path]\"")]
    [InlineData("C:\\Users\\x\\file.sql missing", "[path] missing")]
    [InlineData("role \"run_0196f0a0000070008000000000000001\" denied", "role \"run\" denied")]
    [InlineData("PostgreSQL 17.6 on x86_64-pc-linux-musl, compiled by gcc", "PostgreSQL 17")]
    public void Redact_RemovesInternalDetails(string input, string expected)
    {
        Assert.Equal(expected, StoredTextScan.Redact(input));
    }

    [Theory]
    [InlineData("relation \"customer\" already exists")]
    [InlineData("column \"created_at\" is of type date but default expression is of type text")]
    [InlineData("syntax error at or near \"orders\"")]
    [InlineData("value 1.5 is out of range")]
    [InlineData("table order_2026.11 is fine")]
    [InlineData("/ divide by zero")]
    public void Redact_KeepsUserModelText(string input)
    {
        Assert.Equal(input, StoredTextScan.Redact(input));
    }

    [Fact]
    public void FindsLeak_ReportsWhetherAnythingWasRedacted()
    {
        Assert.True(StoredTextScan.HasLeak("at 10.0.0.1"));
        Assert.False(StoredTextScan.HasLeak("relation \"x\" already exists"));
    }
}
