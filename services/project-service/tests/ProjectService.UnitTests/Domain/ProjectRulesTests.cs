using ProjectService.Domain;

namespace ProjectService.UnitTests.Domain;

/// <summary>T053 (FR-012 – FR-015, data-model §2 – §3): project names and copies.</summary>
public sealed class ProjectNameTests
{
    [Theory]
    [InlineData("Shop", "Shop")]
    [InlineData("  Shop  ", "Shop")]
    [InlineData("a", "a")]
    [InlineData("Ünïcødé ⭐ name", "Ünïcødé ⭐ name")]
    public void ValidNames_AreTrimmed(string raw, string expected)
    {
        Assert.Equal(expected, ProjectName.Parse(raw)!.Value);
    }

    [Fact]
    public void OneHundredCodePoints_AreAllowed_OneHundredAndOneAreNot()
    {
        Assert.NotNull(ProjectName.Parse(new string('n', 100)));
        Assert.Null(ProjectName.Parse(new string('n', 101)));
        // Astral characters count as one code point.
        Assert.NotNull(ProjectName.Parse(string.Concat(Enumerable.Repeat("\U0001F600", 100))));
        Assert.Null(ProjectName.Parse(string.Concat(Enumerable.Repeat("\U0001F600", 101))));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("tab\tname")]
    [InlineData("new\nline")]
    [InlineData("nul\u0000")]
    public void EmptyOrControlCharacters_AreRefused(string? raw)
    {
        Assert.Null(ProjectName.Parse(raw));
    }

    [Fact]
    public void CopyName_AppendsTheSuffix()
    {
        Assert.Equal("Shop (copy)", ProjectName.Parse("Shop")!.CopyName().Value);
        Assert.Equal("Shop (copy) (copy)", ProjectName.Parse("Shop (copy)")!.CopyName().Value);
    }

    [Fact]
    public void CopyName_CutsLongNamesTo93CodePointsFirst()
    {
        var copy = ProjectName.Parse(new string('n', 100))!.CopyName().Value;
        Assert.Equal(new string('n', 93) + " (copy)", copy);
        Assert.Equal(100, copy.Length);
        var astral = ProjectName.Parse(string.Concat(Enumerable.Repeat("\U0001F600", 100)))!.CopyName().Value;
        Assert.Equal(100, astral.EnumerateRunes().Count());
        Assert.NotNull(ProjectName.Parse(astral));
    }

    [Fact]
    public void ToString_IsTheName() => Assert.Equal("Shop", ProjectName.Parse("Shop")!.ToString());
}

public sealed class RevisionKindTests
{
    [Theory]
    [InlineData(RevisionKind.Create, "create")]
    [InlineData(RevisionKind.Import, "import")]
    [InlineData(RevisionKind.Duplicate, "duplicate")]
    [InlineData(RevisionKind.Manual, "manual")]
    [InlineData(RevisionKind.Autosave, "autosave")]
    [InlineData(RevisionKind.Restore, "restore")]
    public void Names_RoundTrip(RevisionKind kind, string name)
    {
        Assert.Equal(name, RevisionKinds.Name(kind));
        Assert.Equal(kind, RevisionKinds.Parse(name));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("Manual")]
    [InlineData("other")]
    public void UnknownNames_DoNotParse(string? name) => Assert.Null(RevisionKinds.Parse(name));
}

/// <summary>T066 (FR-021, FR-022, FR-031, clarification Q2): the revision check.</summary>
public sealed class RevisionRuleTests
{
    [Fact]
    public void TheLatestBase_WithNewContent_IsStoredAsTheNextNumber()
    {
        Assert.Equal(SaveDecision.Store, RevisionRule.Decide(archived: false, latestRevision: 3, baseRevision: 3, sameContent: false, isRestore: false));
        Assert.Equal(4, RevisionRule.NextNumber(3));
    }

    [Fact]
    public void AnOlderBase_IsAConflict()
    {
        Assert.Equal(SaveDecision.Conflict, RevisionRule.Decide(false, 4, 3, false, false));
        Assert.Equal(SaveDecision.Conflict, RevisionRule.Decide(false, 4, 3, true, false));
    }

    [Fact]
    public void IdenticalContent_IsUnchanged_ExceptForARestore()
    {
        Assert.Equal(SaveDecision.Unchanged, RevisionRule.Decide(false, 3, 3, true, false));
        Assert.Equal(SaveDecision.Store, RevisionRule.Decide(false, 3, 3, true, true));
    }

    [Fact]
    public void AnArchivedProject_IsRefusedFirst()
    {
        Assert.Equal(SaveDecision.Archived, RevisionRule.Decide(true, 4, 3, false, false));
        Assert.Equal(SaveDecision.Archived, RevisionRule.Decide(true, 3, 3, false, true));
    }

    [Fact]
    public void NextNumber_DoesNotOverflowSilently()
    {
        Assert.Throws<OverflowException>(() => RevisionRule.NextNumber(int.MaxValue));
    }
}
