using Npgsql;
using SandboxWorker.Domain;

namespace SandboxWorker.Infrastructure.Database;

/// <summary>
/// Reads a run's objects from its own catalog, as the run role (FR-021; contracts/execution.md §4):
/// tables in <c>public</c> owned by the run role, their columns, constraints and indexes.
/// </summary>
public static class Catalog
{
    // Feature 018: the worksheet template revokes SELECT on pg_roles from PUBLIC, so the run role's
    // oid comes from to_regrole, which reads the role cache without that view.
    private const string TablesSql = """
        SELECT c.oid, n.nspname, c.relname
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p') AND n.nspname = 'public' AND c.relowner = to_regrole(quote_ident(current_user))
        """;

    private const string ColumnsSql = """
        SELECT a.attrelid, a.attname, a.attnum, format_type(a.atttypid, a.atttypmod), NOT a.attnotnull,
               pg_get_expr(d.adbin, d.adrelid), a.attidentity
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attrelid = ANY($1) AND a.attnum > 0 AND NOT a.attisdropped
        """;

    private const string ConstraintsSql = """
        SELECT con.conrelid, con.conname, con.contype, pg_get_constraintdef(con.oid),
               ARRAY(SELECT a.attname FROM unnest(con.conkey) WITH ORDINALITY k(num, ord)
                     JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.num ORDER BY k.ord),
               cf.relname,
               ARRAY(SELECT a.attname FROM unnest(con.confkey) WITH ORDINALITY k(num, ord)
                     JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.num ORDER BY k.ord),
               con.confdeltype, con.confupdtype
        FROM pg_constraint con LEFT JOIN pg_class cf ON cf.oid = con.confrelid
        WHERE con.conrelid = ANY($1) AND con.contype IN ('p', 'u', 'f', 'c')
        """;

    private const string IndexesSql = """
        SELECT i.indrelid, ic.relname, i.indisunique, am.amname,
               ARRAY(SELECT pg_get_indexdef(i.indexrelid, k, true) FROM generate_series(1, i.indnkeyatts) k)
        FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid JOIN pg_am am ON am.oid = ic.relam
        WHERE i.indrelid = ANY($1)
        """;

    public static async Task<IReadOnlyList<IntrospectedTable>> ReadAsync(NpgsqlConnection connection, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(connection);
        var tables = new Dictionary<uint, (string Schema, string Name)>();
        await using (var reader = await Command(connection, TablesSql).ExecuteReaderAsync(cancellationToken).ConfigureAwait(false))
        {
            while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
            {
                tables[reader.GetFieldValue<uint>(0)] = (reader.GetString(1), reader.GetString(2));
            }
        }

        var oids = tables.Keys.ToArray();
        var columns = oids.ToDictionary(oid => oid, _ => new List<IntrospectedColumn>());
        var constraints = oids.ToDictionary(oid => oid, _ => new List<IntrospectedConstraint>());
        var indexes = oids.ToDictionary(oid => oid, _ => new List<IntrospectedIndex>());

        await using (var reader = await Command(connection, ColumnsSql, oids).ExecuteReaderAsync(cancellationToken).ConfigureAwait(false))
        {
            while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
            {
                columns[reader.GetFieldValue<uint>(0)].Add(new IntrospectedColumn(
                    reader.GetString(1),
                    reader.GetInt16(2),
                    reader.GetString(3),
                    reader.GetBoolean(4),
                    reader.IsDBNull(5) ? null : reader.GetString(5),
                    Introspection.Identity(reader.GetChar(6))));
            }
        }

        await using (var reader = await Command(connection, ConstraintsSql, oids).ExecuteReaderAsync(cancellationToken).ConfigureAwait(false))
        {
            while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
            {
                var kind = Introspection.ConstraintKind(reader.GetChar(2));
                if (kind is null)
                {
                    continue;
                }

                var references = kind == "foreignKey"
                    ? new IntrospectedReference(reader.GetString(5), reader.GetFieldValue<string[]>(6), Introspection.Action(reader.GetChar(7)), Introspection.Action(reader.GetChar(8)))
                    : null;
                constraints[reader.GetFieldValue<uint>(0)].Add(new IntrospectedConstraint(
                    reader.GetString(1), kind, reader.GetFieldValue<string[]>(4), reader.GetString(3), references));
            }
        }

        await using (var reader = await Command(connection, IndexesSql, oids).ExecuteReaderAsync(cancellationToken).ConfigureAwait(false))
        {
            while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
            {
                indexes[reader.GetFieldValue<uint>(0)].Add(new IntrospectedIndex(
                    reader.GetString(1), reader.GetFieldValue<string[]>(4), reader.GetBoolean(2), reader.GetString(3)));
            }
        }

        return Introspection.Order(tables.Select(pair => new IntrospectedTable(
            pair.Value.Schema, pair.Value.Name, columns[pair.Key], constraints[pair.Key], indexes[pair.Key])));
    }

    private static NpgsqlCommand Command(NpgsqlConnection connection, string sql, uint[]? oids = null)
    {
        var command = new NpgsqlCommand(sql, connection);
        if (oids is not null)
        {
            command.Parameters.Add(new NpgsqlParameter { Value = oids, NpgsqlDbType = NpgsqlTypes.NpgsqlDbType.Array | NpgsqlTypes.NpgsqlDbType.Oid });
        }

        return command;
    }
}
