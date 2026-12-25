using SandboxWorker.Domain;

namespace SandboxWorker.UnitTests.Domain;

/// <summary>T017 (feature 018; FR-020, FR-024, FR-033): the executor's pure rules.</summary>
public sealed class WorksheetRunnerTests
{
    private static readonly Sanitizer Clean = new("run_0123456789abcdef0123456789abcdef");
    private static readonly WorksheetLimits Limits = WorksheetLimits.Default;

    private static DatabaseError Error(string state, string message = "boom", int position = 0) => new("ERROR", state, message, null, null, position);

    [Fact]
    public void Defaults_MatchTheSpec()
    {
        Assert.Equal(new WorksheetLimits(30_000, 10_000, 5 * 1024 * 1024, 2), Limits);
        Assert.Equal(TimeSpan.FromSeconds(30), Limits.Timeout);
    }

    [Fact]
    public void Declare_PutsTheQueryInOneCursorStatement()
    {
        Assert.Equal("DECLARE worksheet NO SCROLL CURSOR FOR SELECT 1;", WorksheetRunner.Declare("SELECT 1;"));
    }

    [Theory]
    [InlineData("57014", "QUERY_TIMEOUT")]
    [InlineData("57P01", "QUERY_TIMEOUT")]
    [InlineData("25P03", "QUERY_TIMEOUT")]
    [InlineData("53300", "WORKSHEET_BUSY")]
    [InlineData("53200", "QUERY_RESOURCE_LIMIT")]
    [InlineData("54001", "QUERY_RESOURCE_LIMIT")]
    [InlineData("22012", "QUERY_ERROR")]
    [InlineData("42501", "QUERY_ERROR")]
    [InlineData("25006", "QUERY_ERROR")]
    public void Failed_MapsSqlStates(string state, string code)
    {
        Assert.Equal(code, WorksheetRunner.Failed(Error(state), "SELECT 1", Clean, Limits).Code);
    }

    [Fact]
    public void Failed_TempFileLimit_NamesTheLimit()
    {
        var failure = WorksheetRunner.Failed(Error("53400", "temporary file size exceeds temp_file_limit (65536kB)"), "SELECT 1", Clean, Limits);
        Assert.Equal("QUERY_RESOURCE_LIMIT", failure.Code);
        Assert.Contains("64MB", failure.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void Failed_SanitisesTheMessage()
    {
        var failure = WorksheetRunner.Failed(Error("42501", "permission denied for role ro_0123456789abcdef0123456789abcdef in run_0123456789abcdef0123456789abcdef"), "SELECT 1", Clean, Limits);
        Assert.Equal("permission denied for role reader in run", failure.Message);
    }

    [Fact]
    public void Stopped_DistinguishesCancelFromTimeout()
    {
        Assert.Equal("QUERY_CANCELLED", WorksheetRunner.Stopped(WorksheetStop.Cancelled, Limits).Code);
        var timeout = WorksheetRunner.Stopped(WorksheetStop.Timeout, Limits);
        Assert.Equal("QUERY_TIMEOUT", timeout.Code);
        Assert.Contains("30 s", timeout.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void Position_IsRelativeToTheUsersQuery_InUtf16()
    {
        const string sql = "SELECT '😀',\n  1/0 AS x";
        // PostgreSQL's position: 1-based code points in the whole DECLARE statement.
        var codePoints = WorksheetRunner.CursorPrefix.Length + "SELECT '😀',\n  ".EnumerateRunes().Count() + 1;
        var position = WorksheetRunner.Position(sql, codePoints);
        Assert.Equal(new WorksheetPositionInfo(sql.IndexOf("1/0", StringComparison.Ordinal), 2, 3), position);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(5)]
    [InlineData(100_000)]
    public void Position_OutsideTheQuery_IsNull(int position)
    {
        Assert.Null(WorksheetRunner.Position("SELECT 1", position));
    }

    [Fact]
    public void FailedQueryError_CarriesItsPosition()
    {
        var failure = WorksheetRunner.Failed(Error("22012", "division by zero", WorksheetRunner.CursorPrefix.Length + 8), "SELECT 1/0", Clean, Limits);
        Assert.Equal(new WorksheetPositionInfo(7, 1, 8), failure.Position);
    }

    [Fact]
    public void Cost_AndFingerprint()
    {
        Assert.Equal(5, WorksheetRunner.Cost(null));
        Assert.Equal(2 + 3, WorksheetRunner.Cost("é"));
        Assert.Equal(12 + 3, WorksheetRunner.Cost("😀"));
        Assert.Equal(1 + 6 + 3, WorksheetRunner.Cost("a\""));
        Assert.Equal("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", WorksheetRunner.Fingerprint(string.Empty));
    }
}
