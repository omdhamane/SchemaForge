namespace IdentityService.Domain;

/// <summary>
/// A sign-in email address (FR-001, data-model §1). Surrounding whitespace is trimmed; accounts
/// are matched on the invariant-lowercase form, so <c>Ana@Example.com</c> and
/// <c>ana@example.com</c> are the same account.
/// </summary>
public sealed record Email
{
    public const int MaxLength = 254;
    private const int MaxLocalPart = 64;
    private const int MaxDomain = 253;

    private Email(string display, string normalized)
    {
        Display = display;
        Normalized = normalized;
    }

    /// <summary>As entered, after trimming.</summary>
    public string Display { get; }

    /// <summary>Trimmed and lowercased (invariant culture); unique per account.</summary>
    public string Normalized { get; }

    /// <summary>The address, or null when it is not a syntactically valid email.</summary>
    public static Email? Parse(string? raw)
    {
        var display = raw?.Trim();
        if (string.IsNullOrEmpty(display) || display.Length > MaxLength)
        {
            return null;
        }

        var at = display.IndexOf('@', StringComparison.Ordinal);
        if (at <= 0 || at != display.LastIndexOf('@') || at == display.Length - 1)
        {
            return null;
        }

        var local = display[..at];
        var domain = display[(at + 1)..];
        if (local.Length > MaxLocalPart || domain.Length > MaxDomain)
        {
            return null;
        }

        if (display.Any(c => char.IsWhiteSpace(c) || char.IsControl(c)))
        {
            return null;
        }

        var labels = domain.Split('.');
        if (labels.Length < 2 || labels.Any(label => label.Length == 0))
        {
            return null;
        }

        return new Email(display, display.ToLowerInvariant());
    }
}
