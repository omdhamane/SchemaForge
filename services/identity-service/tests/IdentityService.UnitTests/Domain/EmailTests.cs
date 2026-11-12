using IdentityService.Domain;

namespace IdentityService.UnitTests.Domain;

/// <summary>T033: email normalization and validity (FR-001, data-model §1).</summary>
public sealed class EmailTests
{
    [Theory]
    [InlineData("ana@example.com", "ana@example.com", "ana@example.com")]
    [InlineData("  Ana@Example.COM ", "Ana@Example.COM", "ana@example.com")]
    [InlineData("\tana.b+tag@sub.example.org\n", "ana.b+tag@sub.example.org", "ana.b+tag@sub.example.org")]
    [InlineData("ÉLODIE@exemple.fr", "ÉLODIE@exemple.fr", "élodie@exemple.fr")]
    public void Parse_TrimsAndLowercasesInvariantly(string raw, string display, string normalized)
    {
        var email = Email.Parse(raw);
        Assert.NotNull(email);
        Assert.Equal(display, email.Display);
        Assert.Equal(normalized, email.Normalized);
    }

    [Fact]
    public void SameAddressInAnotherCase_IsTheSameAccount()
    {
        Assert.Equal(Email.Parse("Ana@Example.com")!.Normalized, Email.Parse(" ana@example.com")!.Normalized);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("ana")]
    [InlineData("ana@")]
    [InlineData("@example.com")]
    [InlineData("ana@@example.com")]
    [InlineData("an@a@example.com")]
    [InlineData("ana@example")]
    [InlineData("ana@example.")]
    [InlineData("ana@.example.com")]
    [InlineData("ana@example..com")]
    [InlineData("an a@example.com")]
    [InlineData("ana@exa mple.com")]
    [InlineData("ana\u0000@example.com")]
    [InlineData("ana\u007f@example.com")]
    public void Parse_RefusesInvalidAddresses(string raw)
    {
        Assert.Null(Email.Parse(raw));
    }

    [Fact]
    public void LocalPart_IsAtMost64Characters()
    {
        Assert.NotNull(Email.Parse(new string('a', 64) + "@example.com"));
        Assert.Null(Email.Parse(new string('a', 65) + "@example.com"));
    }

    [Fact]
    public void Domain_IsAtMost253Characters()
    {
        var label = new string('d', 60);
        var domain = string.Join('.', label, label, label, label) + ".com"; // 247 characters
        Assert.NotNull(Email.Parse("a@" + domain));
        Assert.Null(Email.Parse("a@" + new string('d', 250) + ".com"));
    }

    [Fact]
    public void Total_IsAtMost254Characters()
    {
        var label = new string('d', 60);
        var domain = string.Join('.', label, label, label) + "." + new string('e', 12) + ".com"; // 199 characters
        var at254 = new string('a', 254 - 1 - domain.Length) + "@" + domain; // local part 54
        Assert.Equal(254, at254.Length);
        Assert.NotNull(Email.Parse(at254));
        Assert.Null(Email.Parse("a" + at254));
    }
}
