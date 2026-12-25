using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace SandboxWorker.Domain;

/// <summary>A PostgreSQL error or notice, reduced to the fields the sanitizer may keep (contracts/execution.md §5).</summary>
public sealed record DatabaseError(string Severity, string SqlState, string MessageText, string? Detail, string? Hint, int Position);

/// <summary>One log entry (packages/contracts/asyncapi/schemas/log-entry.json).</summary>
public sealed record LogEntryData(DateTimeOffset At, string Kind, string Message, string? Detail = null, string? Hint = null, string? SqlState = null, int? Line = null, int? Column = null);

/// <summary>
/// The worker's sanitizer (research R12, FR-022, FR-023; contracts/execution.md §5), the first of
/// two passes (the orchestrator runs the second). From a database error it keeps severity,
/// SQLSTATE, message, detail, hint and the script line and column; it drops the C source file and
/// line, routine, where, internal query and position. In every kept string it replaces the run's
/// role and database name with <c>run</c>, a worksheet's read-only role with <c>reader</c>, the
/// admin role names with <c>admin</c>, and redacts
/// addresses, the stack's service names, <c>host:port</c> pairs, absolute paths and version
/// strings. Text from the user's model is kept as it is.
/// </summary>
public sealed partial class Sanitizer(string runName)
{
    public const string Redacted = "[redacted]";
    public const string PathMark = "[path]";

    [GeneratedRegex(@"\[[0-9A-Fa-f:.]*:[0-9A-Fa-f:.%a-zA-Z0-9]*\](:[0-9]{1,5})?|(?<![\w:])(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?![\w:])|(?<![\w.])(?:[0-9]{1,3}\.){3}[0-9]{1,3}(:[0-9]{1,5})?(?![\w.])")]
    private static partial Regex Addresses();

    [GeneratedRegex(@"\b(?:sandbox-db|sandbox-orchestrator|sandbox-worker|sandbox-otel-collector|otel-collector|rabbitmq|redis|api-gateway|schema-engine|identity-db|project-db|identity-service|project-service)(?::[0-9]{1,5})?\b")]
    private static partial Regex ServiceNames();

    [GeneratedRegex(@"(?<![\w.])(?:/[A-Za-z0-9._-]+){2,}/?|\b[A-Za-z]:\\(?:[^\s""\\]+\\?)+")]
    private static partial Regex Paths();

    [GeneratedRegex(@"\brun_[0-9a-f]{32}\b")]
    private static partial Regex RunNames();

    // Feature 018: a worksheet session's read-only role.
    [GeneratedRegex(@"\bro_[0-9a-f]{32}\b")]
    private static partial Regex ReaderNames();

    [GeneratedRegex(@"\b(?:sandbox_admin|postgres)\b")]
    private static partial Regex AdminNames();

    [GeneratedRegex(@"PostgreSQL 17(?:\.[0-9]+)*(?: on [^\n]*)?")]
    private static partial Regex Version();

    public string Text(string text)
    {
        ArgumentNullException.ThrowIfNull(text);
        var result = Version().Replace(text, "PostgreSQL 17");
        result = result.Replace(runName, "run", StringComparison.Ordinal);
        result = RunNames().Replace(result, "run");
        result = ReaderNames().Replace(result, "reader");
        result = AdminNames().Replace(result, "admin");
        result = Paths().Replace(result, PathMark);
        result = Addresses().Replace(result, Redacted);
        result = ServiceNames().Replace(result, Redacted);
        return result;
    }

    public string? OptionalText(string? text) => text is null ? null : Text(text);

    /// <summary>A sanitized error entry, with the script line and column of its position.</summary>
    public LogEntryData Error(DatabaseError error, string script, DateTimeOffset at)
    {
        ArgumentNullException.ThrowIfNull(error);
        var position = ErrorPosition.LineAndColumn(script, error.Position);
        return new LogEntryData(at, "error", Text(error.MessageText), OptionalText(error.Detail), OptionalText(error.Hint), Sqlstate(error.SqlState), position?.Line, position?.Column);
    }

    /// <summary>A sanitized notice entry.</summary>
    public LogEntryData Notice(DatabaseError notice, string script, DateTimeOffset at)
    {
        ArgumentNullException.ThrowIfNull(notice);
        var position = ErrorPosition.LineAndColumn(script, notice.Position);
        return new LogEntryData(at, "notice", Text(notice.MessageText), OptionalText(notice.Detail), OptionalText(notice.Hint), Sqlstate(notice.SqlState), position?.Line, position?.Column);
    }

    /// <summary>Only NOTICE and WARNING notices are kept (contracts/execution.md §5).</summary>
    public static bool KeepsNotice(string severity) => severity is "NOTICE" or "WARNING";

    private static string? Sqlstate(string value) => value.Length == 5 && value.All(c => char.IsAsciiDigit(c) || char.IsAsciiLetterUpper(c)) ? value : null;
}

/// <summary>
/// A run's log (FR-022): at most 200 entries and 64 KiB serialized, each message at most 4096
/// characters. Past either limit the log ends with "Log truncated at 64 KiB".
/// </summary>
public sealed class RunLog(DateTimeOffset started)
{
    public const int MaxEntries = 200;
    public const int MaxBytes = 64 * 1024;
    public const int MaxText = 4096;
    public const string TruncatedMessage = "Log truncated at 64 KiB";

    private readonly List<LogEntryData> _entries = [];
    private bool _truncated;

    public DateTimeOffset Started { get; } = started;

    public void Timeline(string message, DateTimeOffset? at = null) => Add(new LogEntryData(at ?? Started, "timeline", message));

    public void Add(LogEntryData entry)
    {
        ArgumentNullException.ThrowIfNull(entry);
        if (_truncated)
        {
            return;
        }

        var clipped = entry with { Message = Clip(entry.Message)!, Detail = Clip(entry.Detail), Hint = Clip(entry.Hint) };
        var candidate = _entries.Append(clipped).ToList();
        if (candidate.Count >= MaxEntries || SerializedBytes(candidate) > MaxBytes - 256)
        {
            _truncated = true;
            _entries.Add(new LogEntryData(entry.At, "timeline", TruncatedMessage));
            return;
        }

        _entries.Add(clipped);
    }

    public IReadOnlyList<LogEntryData> Entries() => _entries;

    public static int SerializedBytes(IEnumerable<LogEntryData> entries) => Encoding.UTF8.GetByteCount(JsonSerializer.Serialize(entries));

    private static string? Clip(string? text) => text is null || text.Length <= MaxText ? text : text[..MaxText];
}

/// <summary>PostgreSQL's 1-based character position in the script → line and column (in code points).</summary>
public static class ErrorPosition
{
    public static (int Line, int Column)? LineAndColumn(string script, int position)
    {
        ArgumentNullException.ThrowIfNull(script);
        if (position < 1)
        {
            return null;
        }

        int line = 1, column = 1, index = 0;
        var enumerator = script.EnumerateRunes();
        foreach (var rune in enumerator)
        {
            index++;
            if (index == position)
            {
                return (line, column);
            }

            if (rune.Value == '\n')
            {
                line++;
                column = 1;
            }
            else if (rune.Value != '\r')
            {
                column++;
            }
        }

        return null;
    }
}
