using SandboxWorker.Domain;

namespace SandboxWorker.UnitTests.Domain;

/// <summary>
/// The statement splitter (FR-022): it only finds where each statement starts, so errors can be
/// placed on the script's line. It must never split inside a string, an identifier, a comment or a
/// dollar-quoted body.
/// </summary>
public sealed class ScriptStatementsTests
{
    [Fact]
    public void Splits_OnSemicolons_KeepingOffsets()
    {
        const string script = "BEGIN;\nCREATE TABLE a (id int);\nCOMMIT;\n";
        var statements = ScriptStatements.Split(script);
        Assert.Equal(["BEGIN", "\nCREATE TABLE a (id int)", "\nCOMMIT"], statements.Select(s => s.Text));
        Assert.All(statements, s => Assert.Equal(s.Text, script.Substring(s.Offset, s.Text.Length)));
    }

    [Theory]
    [InlineData("SELECT ';'; SELECT 2", 2)]
    [InlineData("SELECT 'it''s; here'; SELECT 2", 2)]
    [InlineData("SELECT \"a;b\" FROM x; SELECT 2", 2)]
    [InlineData("SELECT 1 -- ; comment\n; SELECT 2", 2)]
    [InlineData("SELECT 1 /* ; /* nested ; */ still ; */; SELECT 2", 2)]
    [InlineData("DO $$ BEGIN PERFORM 1; END $$; SELECT 2", 2)]
    [InlineData("DO $fn$ BEGIN PERFORM ';'; END $fn$; SELECT 2", 2)]
    [InlineData("SELECT E'a\\';b'; SELECT 2", 2)]
    [InlineData("SELECT $1; SELECT 2", 2)]
    [InlineData("SELECT 1;;; SELECT 2", 2)]
    [InlineData("   ;  ", 0)]
    [InlineData("SELECT 1", 1)]
    public void NeverSplitsInsideQuotesCommentsOrBodies(string script, int count)
    {
        Assert.Equal(count, ScriptStatements.Split(script).Count);
    }

    [Fact]
    public void AnUnterminatedQuote_IsOneStatementToTheEnd()
    {
        var statements = ScriptStatements.Split("SELECT 'open; SELECT 2");
        Assert.Single(statements);
    }

    [Fact]
    public void StartOffset_SkipsLeadingWhitespaceAndComments()
    {
        const string script = "BEGIN;\n-- note\n  CREATE TABLE a ();";
        var statement = ScriptStatements.Split(script)[1];
        Assert.Equal(script.IndexOf("CREATE", StringComparison.Ordinal), statement.StartOffset);
    }
}
