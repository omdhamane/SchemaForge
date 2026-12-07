namespace SandboxWorker.Domain;

public sealed record IntrospectedColumn(string Name, int Position, string Type, bool Nullable, string? Default, string? Identity);

public sealed record IntrospectedReference(string Table, IReadOnlyList<string> Columns, string OnDelete, string OnUpdate);

public sealed record IntrospectedConstraint(string Name, string Kind, IReadOnlyList<string> Columns, string Definition, IntrospectedReference? References);

public sealed record IntrospectedIndex(string Name, IReadOnlyList<string> Columns, bool Unique, string Method);

/// <summary>
/// Feature 010 (ADR-0016; specs/010-table-data/contracts/sandbox-rows.md): up to
/// <see cref="StoredRows.Limit"/> stored rows of a table, values as text cut at
/// <see cref="StoredRows.MaxValueLength"/> characters, and the table's row count.
/// </summary>
public sealed record IntrospectedRows(IReadOnlyList<string> Columns, IReadOnlyList<IReadOnlyList<string?>> Values, int Total);

public sealed record IntrospectedTable(
    string Schema,
    string Name,
    IReadOnlyList<IntrospectedColumn> Columns,
    IReadOnlyList<IntrospectedConstraint> Constraints,
    IReadOnlyList<IntrospectedIndex> Indexes,
    IntrospectedRows? Rows = null);

/// <summary>Limits of the stored-row read-back (feature 010).</summary>
public static class StoredRows
{
    public const int Limit = 100;
    public const int MaxValueLength = 200;

    /// <summary>A value as returned: NULL stays null; longer text is cut and ends with "…".</summary>
    public static string? Cut(string? value) =>
        value is null || value.Length <= MaxValueLength ? value : string.Concat(value.AsSpan(0, MaxValueLength), "…");

    /// <summary>A double-quoted identifier (embedded quotes doubled).</summary>
    public static string Quote(string identifier)
    {
        ArgumentNullException.ThrowIfNull(identifier);
        return "\"" + identifier.Replace("\"", "\"\"", StringComparison.Ordinal) + "\"";
    }
}

/// <summary>
/// The result of a succeeded run (FR-021; contracts/execution.md §4): mapping of catalog codes and a
/// deterministic order (tables by schema and name in byte order, columns by position, constraints
/// and indexes by name), so equal scripts give equal results.
/// </summary>
public static class Introspection
{
    /// <summary><c>pg_constraint.confdeltype</c> / <c>confupdtype</c> → the contract's action names.</summary>
    public static string Action(char code) => code switch
    {
        'a' => "noAction",
        'r' => "restrict",
        'c' => "cascade",
        'n' => "setNull",
        'd' => "setDefault",
        _ => throw new ArgumentOutOfRangeException(nameof(code)),
    };

    /// <summary><c>pg_attribute.attidentity</c> → always | byDefault | null.</summary>
    public static string? Identity(char code) => code switch
    {
        'a' => "always",
        'd' => "byDefault",
        _ => null,
    };

    /// <summary><c>pg_constraint.contype</c> → the contract's kinds; other kinds (exclusion, trigger, not-null) are not listed.</summary>
    public static string? ConstraintKind(char code) => code switch
    {
        'p' => "primaryKey",
        'u' => "unique",
        'f' => "foreignKey",
        'c' => "check",
        _ => null,
    };

    public static IReadOnlyList<IntrospectedTable> Order(IEnumerable<IntrospectedTable> tables) =>
        [.. tables
            .OrderBy(table => table.Schema, StringComparer.Ordinal)
            .ThenBy(table => table.Name, StringComparer.Ordinal)
            .Select(table => table with
            {
                Columns = [.. table.Columns.OrderBy(column => column.Position)],
                Constraints = [.. table.Constraints.OrderBy(constraint => constraint.Name, StringComparer.Ordinal)],
                Indexes = [.. table.Indexes.OrderBy(index => index.Name, StringComparer.Ordinal)],
            })];
}
