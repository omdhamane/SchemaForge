using IdentityService.Domain;

namespace IdentityService.UnitTests.Domain;

/// <summary>T033: password rules (FR-002, research R6): 12 – 128 code points, not common.</summary>
public sealed class PasswordPolicyTests
{
    private sealed class FakeList(params string[] entries) : ICommonPasswordList
    {
        public bool Contains(string lowercase) => entries.Contains(lowercase, StringComparer.Ordinal);
    }

    private static readonly PasswordPolicy Policy = new(new FakeList("correcthorsebattery", "passwordpassword"));

    [Theory]
    [InlineData(11, PasswordProblem.Length)]
    [InlineData(12, PasswordProblem.None)]
    [InlineData(128, PasswordProblem.None)]
    [InlineData(129, PasswordProblem.Length)]
    public void Length_IsCountedInCodePoints(int length, PasswordProblem expected)
    {
        Assert.Equal(expected, Policy.Check(new string('x', length - 1) + "y"));
    }

    [Fact]
    public void AstralCharacters_CountAsOne()
    {
        // 12 emoji are 24 UTF-16 units but 12 code points.
        Assert.Equal(PasswordProblem.None, Policy.Check(string.Concat(Enumerable.Repeat("\U0001F600", 12))));
        Assert.Equal(PasswordProblem.Length, Policy.Check(string.Concat(Enumerable.Repeat("\U0001F600", 11))));
    }

    [Theory]
    [InlineData("correcthorsebattery")]
    [InlineData("CorrectHorseBattery")]
    [InlineData("PASSWORDPASSWORD")]
    public void CommonPasswords_AreRefusedInAnyCase(string password)
    {
        Assert.Equal(PasswordProblem.Common, Policy.Check(password));
    }

    [Fact]
    public void NoCompositionRules()
    {
        Assert.Equal(PasswordProblem.None, Policy.Check("all lowercase words here"));
    }
}
