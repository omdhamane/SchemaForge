using System.Text.RegularExpressions;

namespace SandboxOrchestrator.Domain;

/// <summary>
/// The second sanitization pass, run by the orchestrator over every log and result string before
/// it is stored (research R12, FR-023, SC-007). The worker's sanitizer is the first pass; this one
/// catches what it misses: addresses, the stack's service names, absolute paths, run role names
/// read-only role names (feature 018) and server version strings. Text from the user's model (table and column names, defaults) is
/// kept as it is.
/// </summary>
public static partial class StoredTextScan
{
    public const string Redacted = "[redacted]";
    public const string PathMark = "[path]";

    // IPv6 in brackets (optionally with a zone and a port), then bare IPv6 with at least two
    // colons, then IPv4 with an optional port.
    [GeneratedRegex(@"\[[0-9A-Fa-f:.]*:[0-9A-Fa-f:.%a-zA-Z0-9]*\](:[0-9]{1,5})?|(?<![\w:])(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?![\w:])|(?<![\w.])(?:[0-9]{1,3}\.){3}[0-9]{1,3}(:[0-9]{1,5})?(?![\w.])")]
    private static partial Regex Addresses();

    [GeneratedRegex(@"\b(?:sandbox-db|sandbox-orchestrator|sandbox-worker|sandbox-otel-collector|otel-collector|rabbitmq|redis|api-gateway|schema-engine|identity-db|project-db|identity-service|project-service|web)(?::[0-9]{1,5})?\b")]
    private static partial Regex ServiceNames();

    [GeneratedRegex(@"(?<![\w.])(?:/[A-Za-z0-9._-]+){2,}/?|\b[A-Za-z]:\\(?:[^\s""\\]+\\?)+")]
    private static partial Regex Paths();

    [GeneratedRegex(@"\brun_[0-9a-f]{32}\b")]
    private static partial Regex RunNames();

    // Feature 018: a worksheet session's read-only role.
    [GeneratedRegex(@"\bro_[0-9a-f]{32}\b")]
    private static partial Regex ReaderNames();

    [GeneratedRegex(@"PostgreSQL 17(?:\.[0-9]+)*(?: on [^\n]*)?")]
    private static partial Regex Version();

    public static string Redact(string text)
    {
        ArgumentNullException.ThrowIfNull(text);
        var result = Version().Replace(text, "PostgreSQL 17");
        result = RunNames().Replace(result, "run");
        result = ReaderNames().Replace(result, "reader");
        result = Paths().Replace(result, PathMark);
        result = Addresses().Replace(result, Redacted);
        result = ServiceNames().Replace(result, Redacted);
        return result;
    }

    public static bool HasLeak(string text) => !string.Equals(Redact(text), text, StringComparison.Ordinal);
}
