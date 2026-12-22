using System.Globalization;
using System.Text;
using System.Text.Json;

namespace SandboxWorker.Domain;

/// <summary>A column of an API session's table, from the catalog (feature 013).</summary>
public sealed record ApiColumn(string Name, string Type, bool Nullable, bool Generated);

/// <summary>
/// A table of an API session (feature 013): its catalog name, its path in the generated API (the
/// name, or <c>schema.name</c> outside <c>public</c>), its columns and its primary key.
/// </summary>
public sealed record ApiTable(string Schema, string Name, string Path, IReadOnlyList<ApiColumn> Columns, IReadOnlyList<string> PrimaryKey)
{
    /// <summary>The quoted, schema-qualified name; built only from the catalog.</summary>
    public string Qualified => StoredRows.Quote(Schema) + "." + StoredRows.Quote(Name);

    public ApiColumn? Column(string name) => Columns.FirstOrDefault(c => string.Equals(c.Name, name, StringComparison.Ordinal));
}

/// <summary>The per-request caps of a session (spec FR-020).</summary>
public sealed record ApiLimits(int MaxRows, int MaxResponseBytes, int MaxRequestBytes)
{
    public const int DefaultLimit = 25;
    public const int MaxOffset = 10_000;
    public const int MaxSortKeys = 8;
    public const int MaxFilters = 32;
}

/// <summary>A structured call of the generated API: never SQL (spec FR-013).</summary>
public sealed record ApiCall(string Method, string Table, IReadOnlyList<string>? Key, IReadOnlyList<KeyValuePair<string, string>> Query, string? Body);

public enum ApiOperation
{
    List,
    Get,
    Create,
    Update,
    Delete,
}

/// <summary>
/// One parameterized statement. <see cref="Sql"/> holds only quoted catalog identifiers, fixed
/// keywords and <c>$n</c> placeholders; every value is in <see cref="Parameters"/> (bound as text).
/// </summary>
public sealed record ApiStatement(ApiOperation Operation, string Sql, IReadOnlyList<string> Parameters, int Limit = 0, int Offset = 0);

/// <summary>An answer of the generated API: a status and a JSON body (null for 204).</summary>
public sealed record ApiAnswer(int Status, string? Body);

/// <summary>A statement to run, or the refusal to send instead.</summary>
public sealed record ApiPlan(ApiStatement? Statement, ApiAnswer? Refusal);

/// <summary>
/// The API runner (feature 013, ADR-0017): turns a structured call into one parameterized
/// statement against the session's catalog, and the statement's rows into the answer. Values reach
/// PostgreSQL only as bound parameters, converted to each column's type by
/// <c>json_populate_record(NULL::table, $n::json)</c>; rows come back as <c>row_to_json</c>.
/// </summary>
public static class ApiRunner
{
    private static readonly Dictionary<string, string> Comparisons = new(StringComparer.Ordinal)
    {
        ["eq"] = "=",
        ["ne"] = "<>",
        ["gt"] = ">",
        ["gte"] = ">=",
        ["lt"] = "<",
        ["lte"] = "<=",
    };

    private static readonly HashSet<string> Operators = ["eq", "ne", "gt", "gte", "lt", "lte", "like", "ilike", "null"];

    /// <summary>The session's tables from the run's catalog, in catalog order.</summary>
    public static IReadOnlyList<ApiTable> Catalog(IReadOnlyList<IntrospectedTable> tables)
    {
        ArgumentNullException.ThrowIfNull(tables);
        return [.. tables.Select(table => new ApiTable(
            table.Schema,
            table.Name,
            string.Equals(table.Schema, "public", StringComparison.Ordinal) ? table.Name : table.Schema + "." + table.Name,
            [.. table.Columns.OrderBy(c => c.Position).Select(c => new ApiColumn(c.Name, c.Type, c.Nullable, c.Default is not null || c.Identity is not null))],
            table.Constraints.FirstOrDefault(c => string.Equals(c.Kind, "primaryKey", StringComparison.Ordinal))?.Columns ?? []))];
    }

    public static ApiPlan Plan(IReadOnlyList<ApiTable> catalog, ApiCall call, ApiLimits limits)
    {
        ArgumentNullException.ThrowIfNull(catalog);
        ArgumentNullException.ThrowIfNull(call);
        ArgumentNullException.ThrowIfNull(limits);
        var table = catalog.FirstOrDefault(t => string.Equals(t.Path, call.Table, StringComparison.Ordinal));
        if (table is null)
        {
            return Refuse(404, "TABLE_NOT_FOUND", "There is no table with this path in the session.");
        }

        var keyed = call.Key is not null;
        return (call.Method, keyed) switch
        {
            ("GET", false) => List(table, call.Query, limits),
            ("POST", false) => Create(table, call.Body, limits),
            ("GET", true) or ("PATCH", true) or ("DELETE", true) when table.PrimaryKey.Count == 0 =>
                Refuse(405, "NO_PRIMARY_KEY", $"The table {table.Path} has no primary key, so its rows have no address. Use the list with filters."),
            ("GET", true) => Keyed(table, call.Key!, ApiOperation.Get, null, limits),
            ("PATCH", true) => Keyed(table, call.Key!, ApiOperation.Update, call.Body, limits),
            ("DELETE", true) => Keyed(table, call.Key!, ApiOperation.Delete, null, limits),
            _ => Refuse(400, "INVALID_QUERY", "This method isn't offered on this path."),
        };
    }

    private static ApiPlan List(ApiTable table, IReadOnlyList<KeyValuePair<string, string>> query, ApiLimits limits)
    {
        var parameters = new List<string>();
        var predicates = new List<string>();
        int? limit = null;
        int? offset = null;
        string? sort = null;
        var filters = 0;
        foreach (var (name, value) in query)
        {
            switch (name)
            {
                case "limit":
                    if (limit is not null || !int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var l) || l < 1 || l > limits.MaxRows)
                    {
                        return Refuse(400, "INVALID_QUERY", $"limit must be a whole number from 1 to {limits.MaxRows}, given once.");
                    }

                    limit = l;
                    continue;
                case "offset":
                    if (offset is not null || !int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var o) || o > ApiLimits.MaxOffset)
                    {
                        return Refuse(400, "INVALID_QUERY", $"offset must be a whole number from 0 to {ApiLimits.MaxOffset}, given once.");
                    }

                    offset = o;
                    continue;
                case "sort":
                    if (sort is not null)
                    {
                        return Refuse(400, "INVALID_QUERY", "sort may be given once.");
                    }

                    sort = value;
                    continue;
            }

            if (++filters > ApiLimits.MaxFilters)
            {
                return Refuse(400, "INVALID_QUERY", $"At most {ApiLimits.MaxFilters} filters are allowed.");
            }

            var (columnName, op) = SplitFilter(table, name);
            var column = table.Column(columnName);
            if (column is null)
            {
                return Refuse(400, "INVALID_QUERY", $"The table {table.Path} has no column named \"{Clip(columnName)}\".");
            }

            var target = "x." + StoredRows.Quote(column.Name);
            switch (op)
            {
                case "null":
                    if (value is not ("true" or "false"))
                    {
                        return Refuse(400, "INVALID_QUERY", $"{Clip(name)} must be true or false.");
                    }

                    predicates.Add(target + (value == "true" ? " IS NULL" : " IS NOT NULL"));
                    break;
                case "like" or "ilike":
                    parameters.Add(value);
                    predicates.Add($"{target}::text {(op == "like" ? "LIKE" : "ILIKE")} ${parameters.Count}");
                    break;
                default:
                    parameters.Add(Values([new KeyValuePair<string, string>(column.Name, value)]));
                    predicates.Add($"{target} {Comparisons[op]} (json_populate_record(NULL::{table.Qualified}, ${parameters.Count}::json)).{StoredRows.Quote(column.Name)}");
                    break;
            }
        }

        var order = new List<string>();
        if (!string.IsNullOrEmpty(sort))
        {
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var part in sort.Split(','))
            {
                var descending = part.StartsWith('-');
                var name = descending ? part[1..] : part;
                var column = table.Column(name);
                if (column is null || !seen.Add(name) || seen.Count > ApiLimits.MaxSortKeys)
                {
                    return Refuse(400, "INVALID_QUERY", $"sort takes up to {ApiLimits.MaxSortKeys} distinct column names of {table.Path}, each optionally preceded by -.");
                }

                order.Add("x." + StoredRows.Quote(column.Name) + (descending ? " DESC" : " ASC"));
            }
        }
        else
        {
            order.AddRange(table.PrimaryKey.Select(key => "x." + StoredRows.Quote(key) + " ASC"));
        }

        var pageSize = limit ?? Math.Min(ApiLimits.DefaultLimit, limits.MaxRows);
        var skip = offset ?? 0;
        parameters.Add((pageSize + 1).ToString(CultureInfo.InvariantCulture));
        var limitParameter = parameters.Count;
        parameters.Add(skip.ToString(CultureInfo.InvariantCulture));
        var sql = new StringBuilder("SELECT row_to_json(x)::text FROM ").Append(table.Qualified).Append(" AS x");
        if (predicates.Count > 0)
        {
            sql.Append(" WHERE ").AppendJoin(" AND ", predicates);
        }

        if (order.Count > 0)
        {
            sql.Append(" ORDER BY ").AppendJoin(", ", order);
        }

        sql.Append(CultureInfo.InvariantCulture, $" LIMIT ${limitParameter}::integer OFFSET ${limitParameter + 1}::integer");
        return new ApiPlan(new ApiStatement(ApiOperation.List, sql.ToString(), parameters, pageSize, skip), null);
    }

    private static ApiPlan Create(ApiTable table, string? body, ApiLimits limits)
    {
        var (columns, refusal) = ReadBody(table, body, limits, allowEmpty: true);
        if (refusal is not null)
        {
            return new ApiPlan(null, refusal);
        }

        if (columns!.Count == 0)
        {
            return new ApiPlan(new ApiStatement(ApiOperation.Create, $"INSERT INTO {table.Qualified} AS x DEFAULT VALUES RETURNING row_to_json(x)::text", []), null);
        }

        var list = string.Join(", ", columns.Select(StoredRows.Quote));
        var sql = $"INSERT INTO {table.Qualified} AS x ({list}) SELECT {list} FROM json_populate_record(NULL::{table.Qualified}, $1::json) RETURNING row_to_json(x)::text";
        return new ApiPlan(new ApiStatement(ApiOperation.Create, sql, [body!]), null);
    }

    private static ApiPlan Keyed(ApiTable table, IReadOnlyList<string> key, ApiOperation operation, string? body, ApiLimits limits)
    {
        if (key.Count != table.PrimaryKey.Count)
        {
            return Refuse(400, "INVALID_KEY", table.PrimaryKey.Count == 1
                ? $"The key of {table.Path} is one value ({table.PrimaryKey[0]})."
                : $"The key of {table.Path} is {table.PrimaryKey.Count} values separated by commas ({string.Join(", ", table.PrimaryKey)}).");
        }

        var parameters = new List<string>();
        List<string>? columns = null;
        if (operation == ApiOperation.Update)
        {
            var (read, refusal) = ReadBody(table, body, limits, allowEmpty: false);
            if (refusal is not null)
            {
                return new ApiPlan(null, refusal);
            }

            columns = read;
            parameters.Add(body!);
        }

        parameters.Add(Values([.. table.PrimaryKey.Select((name, i) => new KeyValuePair<string, string>(name, key[i]))]));
        var keyParameter = parameters.Count;
        var where = string.Join(" AND ", table.PrimaryKey.Select(name =>
            $"x.{StoredRows.Quote(name)} = (json_populate_record(NULL::{table.Qualified}, ${keyParameter}::json)).{StoredRows.Quote(name)}"));
        var sql = operation switch
        {
            ApiOperation.Get => $"SELECT row_to_json(x)::text FROM {table.Qualified} AS x WHERE {where} LIMIT 2",
            ApiOperation.Update => $"UPDATE {table.Qualified} AS x SET {string.Join(", ", columns!.Select(c => $"{StoredRows.Quote(c)} = p.{StoredRows.Quote(c)}"))} FROM json_populate_record(NULL::{table.Qualified}, $1::json) AS p WHERE {where} RETURNING row_to_json(x)::text",
            _ => $"DELETE FROM {table.Qualified} AS x WHERE {where} RETURNING 1",
        };
        return new ApiPlan(new ApiStatement(operation, sql, parameters), null);
    }

    /// <summary>A filter's column and operator: <c>name.op</c> when <c>op</c> is an operator, else <c>name</c> (equals).</summary>
    private static (string Column, string Op) SplitFilter(ApiTable table, string name)
    {
        var dot = name.LastIndexOf('.');
        if (dot > 0 && Operators.Contains(name[(dot + 1)..]) && table.Column(name) is null)
        {
            return (name[..dot], name[(dot + 1)..]);
        }

        return (name, "eq");
    }

    /// <summary>The body's column names, checked: a JSON object with known, distinct columns.</summary>
    private static (List<string>? Columns, ApiAnswer? Refusal) ReadBody(ApiTable table, string? body, ApiLimits limits, bool allowEmpty)
    {
        if (string.IsNullOrWhiteSpace(body))
        {
            return (null, Answer(400, "INVALID_BODY", "The body must be a JSON object of column values."));
        }

        if (Encoding.UTF8.GetByteCount(body) > limits.MaxRequestBytes)
        {
            return (null, Answer(413, "REQUEST_TOO_LARGE", $"The body is larger than {limits.MaxRequestBytes / 1024} KB."));
        }

        try
        {
            using var document = JsonDocument.Parse(body, new JsonDocumentOptions { MaxDepth = 32 });
            if (document.RootElement.ValueKind != JsonValueKind.Object)
            {
                return (null, Answer(400, "INVALID_BODY", "The body must be a JSON object of column values."));
            }

            var columns = new List<string>();
            foreach (var property in document.RootElement.EnumerateObject())
            {
                if (table.Column(property.Name) is null)
                {
                    return (null, Answer(400, "UNKNOWN_COLUMN", $"The table {table.Path} has no column named \"{Clip(property.Name)}\"."));
                }

                if (columns.Contains(property.Name, StringComparer.Ordinal))
                {
                    return (null, Answer(400, "INVALID_BODY", $"The column \"{Clip(property.Name)}\" is given twice."));
                }

                columns.Add(property.Name);
            }

            if (columns.Count == 0 && !allowEmpty)
            {
                return (null, Answer(400, "INVALID_BODY", "Name at least one column to change."));
            }

            return (columns, null);
        }
        catch (JsonException)
        {
            return (null, Answer(400, "INVALID_BODY", "The body isn't valid JSON."));
        }
    }

    /// <summary>A JSON object of column names to string values: the one parameter json_populate_record reads.</summary>
    private static string Values(IReadOnlyList<KeyValuePair<string, string>> values)
    {
        using var buffer = new MemoryStream();
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            foreach (var (name, value) in values)
            {
                writer.WriteString(name, value);
            }

            writer.WriteEndObject();
        }

        return Encoding.UTF8.GetString(buffer.ToArray());
    }

    /// <summary>The answer for a statement's rows (each row is PostgreSQL's row_to_json text).</summary>
    public static ApiAnswer Answer(ApiStatement statement, IReadOnlyList<string> rows, ApiLimits limits)
    {
        ArgumentNullException.ThrowIfNull(statement);
        ArgumentNullException.ThrowIfNull(rows);
        ArgumentNullException.ThrowIfNull(limits);
        switch (statement.Operation)
        {
            case ApiOperation.List:
                return Page(statement, rows, limits);
            case ApiOperation.Delete:
                return rows.Count == 0 ? RowNotFound() : new ApiAnswer(204, null);
            default:
                if (rows.Count == 0)
                {
                    return RowNotFound();
                }

                return Encoding.UTF8.GetByteCount(rows[0]) > limits.MaxResponseBytes
                    ? Answer(422, "RESPONSE_TOO_LARGE", $"The row is larger than the {limits.MaxResponseBytes / 1024} KB answer limit.")
                    : new ApiAnswer(statement.Operation == ApiOperation.Create ? 201 : 200, rows[0]);
        }
    }

    private static ApiAnswer Page(ApiStatement statement, IReadOnlyList<string> rows, ApiLimits limits)
    {
        var hasMore = rows.Count > statement.Limit;
        var tail = string.Create(CultureInfo.InvariantCulture, $"],\"limit\":{statement.Limit},\"offset\":{statement.Offset},\"hasMore\":{(hasMore ? "true" : "false")}");
        const string Truncated = ",\"truncated\":true}";
        var budget = limits.MaxResponseBytes - Encoding.UTF8.GetByteCount(tail) - Truncated.Length - "{\"items\":[".Length;
        var body = new StringBuilder("{\"items\":[");
        var used = 0;
        var truncated = false;
        for (var i = 0; i < Math.Min(rows.Count, statement.Limit); i++)
        {
            var size = Encoding.UTF8.GetByteCount(rows[i]) + (i > 0 ? 1 : 0);
            if (used + size > budget)
            {
                truncated = true;
                break;
            }

            if (i > 0)
            {
                body.Append(',');
            }

            body.Append(rows[i]);
            used += size;
        }

        body.Append(tail).Append(truncated ? Truncated : "}");
        return new ApiAnswer(200, body.ToString());
    }

    /// <summary>
    /// A database error as an answer (spec FR-014): constraint violations 409, bad values 400, the
    /// statement timeout 504, anything else 500. The text is sanitized first.
    /// </summary>
    public static ApiAnswer Error(DatabaseError error, Sanitizer sanitizer)
    {
        ArgumentNullException.ThrowIfNull(error);
        ArgumentNullException.ThrowIfNull(sanitizer);
        var message = sanitizer.Text(error.MessageText);
        if (!string.IsNullOrWhiteSpace(error.Detail))
        {
            message += ". " + sanitizer.Text(error.Detail);
        }

        var state = error.SqlState ?? string.Empty;
        return state switch
        {
            "57014" => Answer(504, "API_TIMEOUT", "The request took longer than its time limit and was stopped."),
            "428C9" => Answer(400, "INVALID_VALUE", message),
            _ when state.StartsWith("23", StringComparison.Ordinal) => Answer(409, "CONSTRAINT_VIOLATION", message),
            _ when state.StartsWith("22", StringComparison.Ordinal) => Answer(400, "INVALID_VALUE", message),
            _ => Answer(500, "API_ERROR", "The database couldn't answer this request."),
        };
    }

    public static ApiAnswer RowNotFound() => Answer(404, "ROW_NOT_FOUND", "There is no row with this key.");

    /// <summary>An error answer: <c>{ code, message }</c> (the orchestrator adds the correlation ID).</summary>
    public static ApiAnswer Answer(int status, string code, string message)
    {
        using var buffer = new MemoryStream();
        using (var writer = new Utf8JsonWriter(buffer))
        {
            writer.WriteStartObject();
            writer.WriteString("code", code);
            writer.WriteString("message", message);
            writer.WriteEndObject();
        }

        return new ApiAnswer(status, Encoding.UTF8.GetString(buffer.ToArray()));
    }

    private static ApiPlan Refuse(int status, string code, string message) => new(null, Answer(status, code, message));

    private static string Clip(string value) => value.Length <= 64 ? value : value[..64] + "…";
}
