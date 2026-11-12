namespace SandboxWorker.Domain;

/// <summary>One statement of a script: its text and where it is in the script.</summary>
/// <param name="Text">The statement as it is in the script, without its semicolon.</param>
/// <param name="Offset">The index of the statement's first character (after the previous semicolon).</param>
/// <param name="StartOffset">The index of its first character that isn't whitespace or a comment.</param>
public sealed record ScriptStatement(string Text, int Offset, int StartOffset);

/// <summary>
/// Splits a script into statements on the semicolons PostgreSQL itself would split on, the same way
/// Npgsql does for a multi-statement command: never inside single-quoted strings (with <c>''</c>
/// and, in <c>E'…'</c> strings, backslash escapes), double-quoted identifiers, <c>--</c> and nested
/// <c>/* */</c> comments, or dollar-quoted bodies. The worker uses it only to know which statement an
/// error belongs to (FR-022); PostgreSQL parses every statement itself, so a mistake here can only
/// misplace an error's line, never change what runs.
/// </summary>
public static class ScriptStatements
{
    public static IReadOnlyList<ScriptStatement> Split(string script)
    {
        ArgumentNullException.ThrowIfNull(script);
        var statements = new List<ScriptStatement>();
        var start = 0;
        var i = 0;
        while (i < script.Length)
        {
            var c = script[i];
            if (c == ';')
            {
                Add(statements, script, start, i);
                start = ++i;
                continue;
            }

            i = Skip(script, i);
        }

        Add(statements, script, start, script.Length);
        return statements;
    }

    /// <summary>Advances past the token at <paramref name="i"/>: a quote, an identifier, a comment, a dollar body, or one character.</summary>
    private static int Skip(string s, int i)
    {
        var c = s[i];
        if (c == '\'')
        {
            var escapes = i > 0 && (s[i - 1] is 'E' or 'e') && (i < 2 || !char.IsLetterOrDigit(s[i - 2]) && s[i - 2] != '_');
            return Quoted(s, i, '\'', escapes);
        }

        if (c == '"')
        {
            return Quoted(s, i, '"', escapes: false);
        }

        if (c == '-' && i + 1 < s.Length && s[i + 1] == '-')
        {
            var end = s.IndexOf('\n', i);
            return end < 0 ? s.Length : end + 1;
        }

        if (c == '/' && i + 1 < s.Length && s[i + 1] == '*')
        {
            return BlockComment(s, i);
        }

        if (c == '$' && DollarTag(s, i) is { } tag)
        {
            var end = s.IndexOf(tag, i + tag.Length, StringComparison.Ordinal);
            return end < 0 ? s.Length : end + tag.Length;
        }

        return i + 1;
    }

    private static int Quoted(string s, int i, char quote, bool escapes)
    {
        var j = i + 1;
        while (j < s.Length)
        {
            if (escapes && s[j] == '\\')
            {
                j += 2;
                continue;
            }

            if (s[j] == quote)
            {
                if (j + 1 < s.Length && s[j + 1] == quote)
                {
                    j += 2;
                    continue;
                }

                return j + 1;
            }

            j++;
        }

        return s.Length;
    }

    private static int BlockComment(string s, int i)
    {
        var depth = 0;
        var j = i;
        while (j < s.Length)
        {
            if (j + 1 < s.Length && s[j] == '/' && s[j + 1] == '*')
            {
                depth++;
                j += 2;
            }
            else if (j + 1 < s.Length && s[j] == '*' && s[j + 1] == '/')
            {
                depth--;
                j += 2;
                if (depth == 0)
                {
                    return j;
                }
            }
            else
            {
                j++;
            }
        }

        return s.Length;
    }

    /// <summary>A dollar-quote opening tag at <paramref name="i"/> (<c>$$</c> or <c>$tag$</c>); null for <c>$1</c> and the like.</summary>
    private static string? DollarTag(string s, int i)
    {
        if (i > 0 && (char.IsLetterOrDigit(s[i - 1]) || s[i - 1] == '_'))
        {
            return null;
        }

        var j = i + 1;
        if (j < s.Length && char.IsAsciiDigit(s[j]))
        {
            return null;
        }

        while (j < s.Length && (char.IsLetterOrDigit(s[j]) || s[j] == '_'))
        {
            j++;
        }

        return j < s.Length && s[j] == '$' ? s[i..(j + 1)] : null;
    }

    private static void Add(List<ScriptStatement> statements, string script, int from, int to)
    {
        var text = script[from..to];
        var startOffset = from;
        while (startOffset < to)
        {
            if (char.IsWhiteSpace(script[startOffset]))
            {
                startOffset++;
            }
            else if (script[startOffset] == '-' && startOffset + 1 < to && script[startOffset + 1] == '-'
                || script[startOffset] == '/' && startOffset + 1 < to && script[startOffset + 1] == '*')
            {
                startOffset = Math.Min(Skip(script, startOffset), to);
            }
            else
            {
                break;
            }
        }

        if (startOffset < to)
        {
            statements.Add(new ScriptStatement(text, from, startOffset));
        }
    }
}
