using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace SandboxWorker.Domain;

/// <summary>
/// The limits of one worksheet query (feature 018, FR-021, FR-032). The time limit is enforced by
/// the worker's watchdog; the row and byte caps by the fetch loop; the rest are role defaults and
/// <c>SET LOCAL</c>s that the read-only role can't raise.
/// </summary>
public sealed record WorksheetLimits(int TimeoutMs, int MaxRows, int MaxBytes, int ConcurrentPerUser)
{
    public static readonly WorksheetLimits Default = new(30_000, 10_000, 5 * 1024 * 1024, 2);

    /// <summary>Rows per <c>FETCH</c>: bounds the worker's memory per query (S3 probe 01).</summary>
    public const int FetchBatch = 500;

    public const string WorkMem = "16MB";
    public const string TempFileLimit = "64MB";
    public const int IdleInTransactionSeconds = 5;
    public const int LockTimeoutSeconds = 5;

    public TimeSpan Timeout => TimeSpan.FromMilliseconds(TimeoutMs);
}

/// <summary>A result column: its name and PostgreSQL's type name.</summary>
public sealed record WorksheetColumnInfo(string Name, string Type);

/// <summary>A table of a worksheet session, for completion and the gate (schema public).</summary>
public sealed record WorksheetTableInfo(string Name, IReadOnlyList<WorksheetColumnInfo> Columns);

/// <summary>Rows as PostgreSQL's text output (null is SQL NULL), and why they stop early.</summary>
public sealed record WorksheetRows(IReadOnlyList<WorksheetColumnInfo> Columns, IReadOnlyList<IReadOnlyList<string?>> Rows, string? Truncated);

/// <summary>Where an error is in the user's query: 0-based offset, 1-based line and column, UTF-16 units.</summary>
public sealed record WorksheetPositionInfo(int Offset, int Line, int Column);

/// <summary>A worksheet error code with a user-facing, sanitized message.</summary>
public sealed record WorksheetFailure(string Code, string Message, WorksheetPositionInfo? Position = null);

/// <summary>Either rows or a failure, with the database part's elapsed time.</summary>
public sealed record WorksheetOutcome(WorksheetRows? Rows, WorksheetFailure? Failure, long ElapsedMs)
{
    public string OutcomeCode => Failure?.Code ?? "ok";
}

/// <summary>Why the worker stopped a query, if it did.</summary>
public enum WorksheetStop
{
    None,
    Timeout,
    Cancelled,
}

/// <summary>
/// The pure rules of the worksheet executor (feature 018, ADR-0018): the single cursor statement,
/// the caps of the fetch loop, the SQLSTATE mapping and the query fingerprint used in logs.
/// </summary>
public static class WorksheetRunner
{
    public const string CursorName = "worksheet";

    /// <summary>What precedes the user's query in the one prepared statement.</summary>
    public const string CursorPrefix = "DECLARE " + CursorName + " NO SCROLL CURSOR FOR ";

    public const string Busy = "WORKSHEET_BUSY";
    public const string Capacity = "WORKSHEET_CAPACITY";
    public const string Ended = "WORKSHEET_SESSION_ENDED";
    public const string Timeout = "QUERY_TIMEOUT";
    public const string Cancelled = "QUERY_CANCELLED";
    public const string ResourceLimit = "QUERY_RESOURCE_LIMIT";
    public const string Error = "QUERY_ERROR";

    /// <summary>
    /// The one statement sent for a query. A second statement in <paramref name="sql"/> makes it
    /// a protocol error (42601), never a batch: it is prepared over the extended protocol.
    /// </summary>
    public static string Declare(string sql)
    {
        ArgumentNullException.ThrowIfNull(sql);
        return CursorPrefix + sql;
    }

    /// <summary>
    /// What a value costs against the byte cap: its size in the answer's JSON (UTF-8, with
    /// surrogates, control characters, quotes and backslashes escaped) and a little framing, so a
    /// capped result always fits a broker message.
    /// </summary>
    public static int Cost(string? value)
    {
        if (value is null)
        {
            return 5;
        }

        var cost = 3;
        foreach (var c in value)
        {
            cost += char.IsSurrogate(c) || c < 0x20 || c is '"' or '\\' ? 6
                : c < 0x80 ? 1
                : c < 0x800 ? 2
                : 3;
        }

        return cost;
    }

    /// <summary>The SHA-256 of the query text, the only trace of it in logs (FR-033).</summary>
    public static string Fingerprint(string sql)
    {
        ArgumentNullException.ThrowIfNull(sql);
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(sql)));
    }

    /// <summary>The failure for a query the worker stopped.</summary>
    public static WorksheetFailure Stopped(WorksheetStop stop, WorksheetLimits limits)
    {
        ArgumentNullException.ThrowIfNull(limits);
        return stop == WorksheetStop.Cancelled
            ? new WorksheetFailure(Cancelled, "The query was cancelled.")
            : new WorksheetFailure(Timeout, string.Create(CultureInfo.InvariantCulture, $"The query ran longer than {limits.TimeoutMs / 1000.0:0.#} s and was stopped."));
    }

    /// <summary>Maps a PostgreSQL error of the query to the worksheet's codes (FR-024).</summary>
    public static WorksheetFailure Failed(DatabaseError error, string sql, Sanitizer sanitizer, WorksheetLimits limits)
    {
        ArgumentNullException.ThrowIfNull(error);
        ArgumentNullException.ThrowIfNull(sql);
        ArgumentNullException.ThrowIfNull(sanitizer);
        ArgumentNullException.ThrowIfNull(limits);
        var state = error.SqlState ?? string.Empty;
        if (state is "57014" or "25P03" or "25P04" or "57P01")
        {
            return Stopped(WorksheetStop.Timeout, limits);
        }

        if (state == "53300")
        {
            return new WorksheetFailure(Busy, "Too many queries are running in this session. Wait for one to finish.");
        }

        if (state == "53400" && error.MessageText.Contains("temp_file_limit", StringComparison.Ordinal))
        {
            return new WorksheetFailure(ResourceLimit, $"The query needed more temporary space than the worksheet allows ({WorksheetLimits.TempFileLimit}).");
        }

        if (state.StartsWith("53", StringComparison.Ordinal) || state.StartsWith("54", StringComparison.Ordinal))
        {
            return new WorksheetFailure(ResourceLimit, $"The query reached a limit of the sandbox: {sanitizer.Text(error.MessageText)}");
        }

        return new WorksheetFailure(Error, sanitizer.Text(error.MessageText), Position(sql, error.Position));
    }

    /// <summary>
    /// PostgreSQL's 1-based character position in the cursor statement, as a position in the
    /// user's query (UTF-16 offset, line and column). Null when there is none or it is outside it.
    /// </summary>
    public static WorksheetPositionInfo? Position(string sql, int statementPosition)
    {
        ArgumentNullException.ThrowIfNull(sql);
        var index = statementPosition - 1 - CursorPrefix.Length; // code points into the user's query
        if (statementPosition <= 0 || index < 0)
        {
            return null;
        }

        int offset = 0, line = 1, column = 1, runes = 0;
        foreach (var rune in sql.EnumerateRunes())
        {
            if (runes == index)
            {
                return new WorksheetPositionInfo(offset, line, column);
            }

            runes++;
            offset += rune.Utf16SequenceLength;
            if (rune.Value == '\n')
            {
                line++;
                column = 1;
            }
            else
            {
                column += rune.Utf16SequenceLength;
            }
        }

        return runes == index ? new WorksheetPositionInfo(offset, line, column) : null;
    }
}
