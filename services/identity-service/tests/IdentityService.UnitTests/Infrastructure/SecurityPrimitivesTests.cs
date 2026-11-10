using System.Text.Json;
using IdentityService.Infrastructure.Security;
using IdentityService.Infrastructure.Tokens;
using Microsoft.Extensions.Time.Testing;
using Microsoft.IdentityModel.JsonWebTokens;

namespace IdentityService.UnitTests.Infrastructure;

/// <summary>T034: PBKDF2 hashing (R6), the common-password list, the ES256 issuer and the JWKS file (R4).</summary>
public sealed class Pbkdf2PasswordHasherTests
{
    private readonly Pbkdf2PasswordHasher _hasher = new();

    [Fact]
    public void Hash_HasTheVersionedFormat()
    {
        var hash = _hasher.Hash("correct horse battery staple");
        var parts = hash.Split('$');
        Assert.Equal(4, parts.Length);
        Assert.Equal("pbkdf2-sha512", parts[0]);
        Assert.Equal("210000", parts[1]);
        Assert.Equal(16, Convert.FromBase64String(parts[2]).Length);
        Assert.Equal(32, Convert.FromBase64String(parts[3]).Length);
    }

    [Fact]
    public void Hash_UsesAFreshSalt()
    {
        Assert.NotEqual(_hasher.Hash("same password here"), _hasher.Hash("same password here"));
    }

    [Fact]
    public void Verify_AcceptsTheRightPasswordOnly()
    {
        var hash = _hasher.Hash("correct horse battery staple");
        Assert.True(_hasher.Verify("correct horse battery staple", hash));
        Assert.False(_hasher.Verify("correct horse battery stapl", hash));
        Assert.False(_hasher.Verify("Correct horse battery staple", hash));
    }

    [Theory]
    [InlineData("")]
    [InlineData("garbage")]
    [InlineData("pbkdf2-sha512$abc$AAAA$AAAA")]
    [InlineData("pbkdf2-sha512$210000$not-base64$AAAA")]
    [InlineData("md5$1$AAAA$AAAA")]
    public void Verify_ReturnsFalseForAMalformedStoredHash(string stored)
    {
        Assert.False(_hasher.Verify("anything at all", stored));
    }

    [Fact]
    public void Verify_ReadsTheIterationsFromTheStoredString()
    {
        var weaker = new Pbkdf2PasswordHasher(iterations: 1000);
        var hash = weaker.Hash("an older password hash");
        Assert.StartsWith("pbkdf2-sha512$1000$", hash, StringComparison.Ordinal);
        Assert.True(_hasher.Verify("an older password hash", hash));
    }

    [Fact]
    public void DummyVerify_DoesTheSameWorkAndFails()
    {
        Assert.False(_hasher.VerifyDummy("whatever password"));
    }
}

public sealed class CommonPasswordListTests
{
    [Fact]
    public void List_HasOneHundredThousandEntries()
    {
        var list = CommonPasswordList.Load();
        Assert.Equal(100_000, list.SourceLines);
        Assert.InRange(list.Count, 90_000, 100_000);
        Assert.True(list.Contains("123456"));
        Assert.True(list.Contains("password"));
        Assert.False(list.Contains("a long and unusual passphrase 2026"));
    }

    [Fact]
    public void SourceAndLicence_AreNextToTheList()
    {
        var dir = Path.Combine(RepoPaths.Root, "services", "identity-service", "src", "IdentityService.Infrastructure", "Security", "CommonPasswords");
        Assert.True(File.Exists(Path.Combine(dir, "SOURCE.md")));
        Assert.Contains("MIT License", File.ReadAllText(Path.Combine(dir, "LICENSE")), StringComparison.Ordinal);
    }
}

public sealed class Es256TokenIssuerTests
{
    private static readonly DateTimeOffset Now = new(2026, 11, 10, 12, 0, 0, TimeSpan.Zero);

    [Fact]
    public void Token_HasTheContractClaimsAndNoEmail()
    {
        using var issuer = new Es256TokenIssuer(new FakeTimeProvider(Now));
        var userId = Guid.CreateVersion7();
        var sessionId = Guid.CreateVersion7();
        var issued = issuer.Issue(userId, sessionId);

        var jwt = new JsonWebToken(issued.Token);
        Assert.Equal("ES256", jwt.Alg);
        Assert.Equal(issuer.KeyId, jwt.Kid);
        Assert.Equal("schemaforge-identity", jwt.Issuer);
        Assert.Equal(["schemaforge-api"], jwt.Audiences);
        Assert.Equal(userId.ToString(), jwt.Subject);
        Assert.Equal(sessionId.ToString(), jwt.GetClaim("sid").Value);
        Assert.False(string.IsNullOrEmpty(jwt.Id));
        Assert.Equal(Now.UtcDateTime, jwt.IssuedAt);
        Assert.Equal(Now.AddSeconds(900), issued.ExpiresAt);
        Assert.Equal(Now.AddSeconds(900).UtcDateTime, jwt.ValidTo);
        Assert.DoesNotContain(jwt.Claims, c => c.Type is "email" or "name");
    }

    [Fact]
    public void EveryStart_HasANewKey()
    {
        using var a = new Es256TokenIssuer(TimeProvider.System);
        using var b = new Es256TokenIssuer(TimeProvider.System);
        Assert.NotEqual(a.KeyId, b.KeyId);
        Assert.Matches("^[A-Za-z0-9_-]{22}$", a.KeyId);
    }

    [Fact]
    public async Task Tokens_ValidateWithThePublishedKeyOnly()
    {
        using var issuer = new Es256TokenIssuer(TimeProvider.System);
        using var other = new Es256TokenIssuer(TimeProvider.System);
        var token = issuer.Issue(Guid.CreateVersion7(), Guid.CreateVersion7()).Token;
        Assert.True((await issuer.ValidateAsync(token)).IsValid);
        Assert.False((await other.ValidateAsync(token)).IsValid);
    }
}

public sealed class JwksFileWriterTests
{
    [Fact]
    public void Write_PublishesOnlyThePublicKey()
    {
        using var issuer = new Es256TokenIssuer(TimeProvider.System);
        var dir = Directory.CreateTempSubdirectory("sf-jwks-").FullName;
        var path = Path.Combine(dir, "keys", "jwks.json");
        JwksFileWriter.Write(path, issuer);
        JwksFileWriter.Write(path, issuer); // replacing an existing (read-only) file works

        using var doc = JsonDocument.Parse(File.ReadAllText(path));
        var key = Assert.Single(doc.RootElement.GetProperty("keys").EnumerateArray());
        Assert.Equal("EC", key.GetProperty("kty").GetString());
        Assert.Equal("P-256", key.GetProperty("crv").GetString());
        Assert.Equal("ES256", key.GetProperty("alg").GetString());
        Assert.Equal("sig", key.GetProperty("use").GetString());
        Assert.Equal(issuer.KeyId, key.GetProperty("kid").GetString());
        Assert.True(key.TryGetProperty("x", out _));
        Assert.True(key.TryGetProperty("y", out _));
        Assert.False(key.TryGetProperty("d", out _));
        if (!OperatingSystem.IsWindows())
        {
            Assert.Equal(UnixFileMode.UserRead | UnixFileMode.GroupRead | UnixFileMode.OtherRead, File.GetUnixFileMode(path));
        }

        Directory.Delete(dir, recursive: true);
    }
}

internal static class RepoPaths
{
    public static string Root { get; } = Find();

    private static string Find()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            if (File.Exists(Path.Combine(dir.FullName, "compose.yaml")))
            {
                return dir.FullName;
            }
        }

        throw new InvalidOperationException("Repository root not found.");
    }
}
