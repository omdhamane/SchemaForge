using SandboxWorker.Domain;

namespace SandboxWorker.UnitTests.Domain;

/// <summary>T032 (error positions), T033 (introspection ordering and mapping), T034 (deadline policy).</summary>
public sealed class PositionOrderingDeadlineTests
{
    [Theory]
    [InlineData("abc", 1, 1, 1)]
    [InlineData("abc", 3, 1, 3)]
    [InlineData("a\nbc", 3, 2, 1)]
    [InlineData("a\r\nbc", 4, 2, 1)]
    [InlineData("é\nxyz", 4, 2, 2)]
    [InlineData("😀x", 2, 1, 2)]
    public void Position_CountsCodePointsAndLines(string script, int position, int line, int column)
    {
        Assert.Equal((line, column), ErrorPosition.LineAndColumn(script, position));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(100)]
    public void Position_OutsideTheScript_IsNull(int position)
    {
        Assert.Null(ErrorPosition.LineAndColumn("abc", position));
    }

    [Theory]
    [InlineData('a', "noAction")]
    [InlineData('r', "restrict")]
    [InlineData('c', "cascade")]
    [InlineData('n', "setNull")]
    [InlineData('d', "setDefault")]
    public void ForeignKeyActions_AreMapped(char code, string name)
    {
        Assert.Equal(name, Introspection.Action(code));
    }

    [Theory]
    [InlineData('a', "always")]
    [InlineData('d', "byDefault")]
    [InlineData(' ', null)]
    [InlineData('\0', null)]
    public void Identity_IsMapped(char code, string? name)
    {
        Assert.Equal(name, Introspection.Identity(code));
    }

    [Theory]
    [InlineData('p', "primaryKey")]
    [InlineData('u', "unique")]
    [InlineData('f', "foreignKey")]
    [InlineData('c', "check")]
    [InlineData('x', null)]
    public void ConstraintKinds_AreMapped(char code, string? kind)
    {
        Assert.Equal(kind, Introspection.ConstraintKind(code));
    }

    [Fact]
    public void Tables_AreOrderedByByteOrder_AndTheirPartsToo()
    {
        var tables = Introspection.Order([
            new IntrospectedTable("public", "b", [new("y", 2, "text", true, null, null), new("x", 1, "bigint", false, null, "always")],
                [new("b_z", "unique", ["y"], "UNIQUE (y)", null), new("b_pkey", "primaryKey", ["x"], "PRIMARY KEY (x)", null)],
                [new("b_z", ["y"], true, "btree"), new("b_pkey", ["x"], true, "btree")]),
            new IntrospectedTable("public", "B", [], [], []),
            new IntrospectedTable("public", "a", [], [], []),
        ]);
        Assert.Equal(["B", "a", "b"], tables.Select(t => t.Name));
        var b = tables[^1];
        Assert.Equal(["x", "y"], b.Columns.Select(c => c.Name));
        Assert.Equal(["b_pkey", "b_z"], b.Constraints.Select(c => c.Name));
        Assert.Equal(["b_pkey", "b_z"], b.Indexes.Select(i => i.Name));
    }

    [Fact]
    public void Deadline_CancelsAt30s_AndTerminatesAt32s()
    {
        var deadline = new DeadlinePolicy(TimeSpan.FromSeconds(30));
        Assert.Equal(DeadlineStep.None, deadline.StepAt(TimeSpan.FromSeconds(29.9)));
        Assert.Equal(DeadlineStep.Cancel, deadline.StepAt(TimeSpan.FromSeconds(30)));
        Assert.Equal(DeadlineStep.Cancel, deadline.StepAt(TimeSpan.FromSeconds(31.9)));
        Assert.Equal(DeadlineStep.Terminate, deadline.StepAt(TimeSpan.FromSeconds(32)));
        Assert.Equal(TimeSpan.FromSeconds(2), DeadlinePolicy.TerminateAfterCancel);
    }

    [Theory]
    [InlineData(true, false, Outcome.TimedOut)]
    [InlineData(false, true, Outcome.Cancelled)]
    [InlineData(true, true, Outcome.Cancelled)]
    public void Deadline_StoppedRuns_AreReportedByWhoStoppedThem(bool deadline, bool cancelled, Outcome expected)
    {
        Assert.Equal(expected, DeadlinePolicy.StoppedOutcome(deadlineReached: deadline, cancelRequested: cancelled));
    }

    [Fact]
    public void Deadline_RefusesATimeLimitAboveTheSandboxMaximum()
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => new DeadlinePolicy(TimeSpan.FromSeconds(31)));
        Assert.Throws<ArgumentOutOfRangeException>(() => new DeadlinePolicy(TimeSpan.Zero));
    }

    [Theory]
    [InlineData("53100", "could not extend file", FailureKind.DiskLimit)]
    [InlineData("53400", "temporary file size exceeds temp_file_limit (262144kB)", FailureKind.DiskLimit)]
    [InlineData("53400", "too many connections", FailureKind.SqlError)]
    [InlineData("54000", "stack depth limit exceeded", FailureKind.SqlError)]
    [InlineData("57014", "canceling statement due to statement timeout", FailureKind.TimeLimit)]
    [InlineData("25P04", "canceling statement due to transaction timeout", FailureKind.TimeLimit)]
    [InlineData("53200", "out of memory", FailureKind.MemoryLimit)]
    [InlineData("42P07", "relation exists", FailureKind.SqlError)]
    public void Errors_MapToFailureKinds(string sqlState, string message, FailureKind kind)
    {
        Assert.Equal(kind, Failures.Classify(sqlState, message));
    }
}
