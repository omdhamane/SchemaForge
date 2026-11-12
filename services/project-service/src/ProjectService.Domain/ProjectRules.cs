using System.Text;

namespace ProjectService.Domain;

/// <summary>
/// A project name (FR-012, data-model §2): trimmed, 1 to 100 code points, no control characters
/// other than the space. Duplicate names are allowed.
/// </summary>
public sealed record ProjectName
{
    public const int MaxCodePoints = 100;
    private const string CopySuffix = " (copy)";

    private ProjectName(string value) => Value = value;

    public string Value { get; }

    /// <summary>The trimmed name, or null when it breaks the rules.</summary>
    public static ProjectName? Parse(string? raw)
    {
        var value = raw?.Trim();
        if (string.IsNullOrEmpty(value))
        {
            return null;
        }

        var length = value.EnumerateRunes().Count();
        if (length > MaxCodePoints || value.EnumerateRunes().Any(Rune.IsControl))
        {
            return null;
        }

        return new ProjectName(value);
    }

    /// <summary>
    /// "&lt;name&gt; (copy)" (FR-014). If that would exceed 100 code points, the source name is cut
    /// to 93 code points, on a code-point boundary, before the suffix is appended (data-model §3).
    /// </summary>
    public ProjectName CopyName()
    {
        var limit = MaxCodePoints - CopySuffix.Length;
        var runes = Value.EnumerateRunes().ToList();
        var stem = runes.Count <= limit ? Value : string.Concat(runes.Take(limit).Select(r => r.ToString()));
        return new ProjectName(stem.TrimEnd() + CopySuffix);
    }

    public override string ToString() => Value;
}

/// <summary>How a revision came about (data-model §2).</summary>
public enum RevisionKind
{
    Create,
    Import,
    Duplicate,
    Manual,
    Autosave,
    Restore,
}

public static class RevisionKinds
{
    public static string Name(RevisionKind kind) => kind switch
    {
        RevisionKind.Create => "create",
        RevisionKind.Import => "import",
        RevisionKind.Duplicate => "duplicate",
        RevisionKind.Manual => "manual",
        RevisionKind.Autosave => "autosave",
        _ => "restore",
    };

    public static RevisionKind? Parse(string? name) => name switch
    {
        "create" => RevisionKind.Create,
        "import" => RevisionKind.Import,
        "duplicate" => RevisionKind.Duplicate,
        "manual" => RevisionKind.Manual,
        "autosave" => RevisionKind.Autosave,
        "restore" => RevisionKind.Restore,
        _ => null,
    };
}

public enum SaveDecision
{
    /// <summary>Store revision base + 1.</summary>
    Store,

    /// <summary>Another revision was saved since the base: 409 REVISION_CONFLICT.</summary>
    Conflict,

    /// <summary>The project is archived: 409 PROJECT_ARCHIVED.</summary>
    Archived,

    /// <summary>The document equals the latest revision: 200, nothing stored.</summary>
    Unchanged,
}

/// <summary>
/// The revision check (FR-021, FR-022, FR-031, clarification Q2). A restore always stores, even an
/// identical document, because an explicit restore of the latest revision is allowed.
/// </summary>
public static class RevisionRule
{
    public static SaveDecision Decide(bool archived, int latestRevision, int baseRevision, bool sameContent, bool isRestore)
    {
        if (archived)
        {
            return SaveDecision.Archived;
        }

        if (latestRevision != baseRevision)
        {
            return SaveDecision.Conflict;
        }

        return sameContent && !isRestore ? SaveDecision.Unchanged : SaveDecision.Store;
    }

    public static int NextNumber(int baseRevision) => checked(baseRevision + 1);
}
