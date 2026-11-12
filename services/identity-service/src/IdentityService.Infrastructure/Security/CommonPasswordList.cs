using System.Collections.Frozen;
using System.Text;
using IdentityService.Domain;

namespace IdentityService.Infrastructure.Security;

/// <summary>
/// The 100,000 most common passwords (SecLists Pwdb, MIT; see CommonPasswords/SOURCE.md), embedded
/// in this assembly and loaded into a frozen set of lowercase strings (FR-002, research R6).
/// No network lookups.
/// </summary>
public sealed class CommonPasswordList : ICommonPasswordList
{
    private readonly FrozenSet<string> _entries;

    private CommonPasswordList(FrozenSet<string> entries, int sourceLines)
    {
        _entries = entries;
        SourceLines = sourceLines;
    }

    /// <summary>Distinct entries after lowercasing (case variants of one password collapse).</summary>
    public int Count => _entries.Count;

    /// <summary>Lines in the embedded file (100,000).</summary>
    public int SourceLines { get; }

    public bool Contains(string lowercase) => _entries.Contains(lowercase);

    public static CommonPasswordList Load()
    {
        using var stream = typeof(CommonPasswordList).Assembly.GetManifestResourceStream("IdentityService.CommonPasswords.txt")
            ?? throw new InvalidOperationException("The embedded common-password list is missing.");
        using var reader = new StreamReader(stream, Encoding.UTF8);
        var entries = new HashSet<string>(StringComparer.Ordinal);
        var lines = 0;
        while (reader.ReadLine() is { } line)
        {
            lines++;
            if (line.Length > 0)
            {
                entries.Add(line.ToLowerInvariant());
            }
        }

        return new CommonPasswordList(entries.ToFrozenSet(StringComparer.Ordinal), lines);
    }
}
