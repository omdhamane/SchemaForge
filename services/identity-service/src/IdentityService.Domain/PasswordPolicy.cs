namespace IdentityService.Domain;

/// <summary>The common-password list (FR-002); entries are lowercase.</summary>
public interface ICommonPasswordList
{
    bool Contains(string lowercase);
}

public enum PasswordProblem
{
    None,

    /// <summary>Fewer than 12 or more than 128 code points.</summary>
    Length,

    /// <summary>On the common-password list, in any letter case.</summary>
    Common,
}

/// <summary>
/// Password rules for new accounts (FR-002, research R6; NIST 800-63B): 12 to 128 code points,
/// not a common password, and no composition rules. There is no Unicode normalization: the
/// service runs with invariant globalization (no ICU in the runtime image), so a password is
/// compared exactly as typed (research R6, as built).
/// </summary>
public sealed class PasswordPolicy(ICommonPasswordList common)
{
    public const int MinCodePoints = 12;
    public const int MaxCodePoints = 128;

    public PasswordProblem Check(string password)
    {
        ArgumentNullException.ThrowIfNull(password);
        var length = password.EnumerateRunes().Count();
        if (length is < MinCodePoints or > MaxCodePoints)
        {
            return PasswordProblem.Length;
        }

        return common.Contains(password.ToLowerInvariant()) ? PasswordProblem.Common : PasswordProblem.None;
    }
}
