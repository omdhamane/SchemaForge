namespace SandboxWorker.Domain;

public sealed record IntrospectedColumn(string Name, int Position, string Type, bool Nullable, string? Default, string? Identity);

public sealed record IntrospectedReference(string Table, IReadOnlyList<string> Columns, string OnDelete, string OnUpdate);

public sealed record IntrospectedConstraint(string Name, string Kind, IReadOnlyList<string> Columns, string Definition, IntrospectedReference? References);

public sealed record IntrospectedIndex(string Name, IReadOnlyList<string> Columns, bool Unique, string Method);

public sealed record IntrospectedTable(
    string Schema,
    string Name,
    IReadOnlyList<IntrospectedColumn> Columns,
    IReadOnlyList<IntrospectedConstraint> Constraints,
    IReadOnlyList<IntrospectedIndex> Indexes);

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
