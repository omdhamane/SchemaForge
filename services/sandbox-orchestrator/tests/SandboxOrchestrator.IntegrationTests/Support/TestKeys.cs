using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace SandboxOrchestrator.IntegrationTests.Support;

/// <summary>
/// A stand-in for identity-service's per-start signing key (research R4): an ES256 key whose
/// public half is written as a JWKS file, and tokens signed with it.
/// </summary>
public sealed class TestKeys : IDisposable
{
    public const string Issuer = "schemaforge-identity";
    public const string Audience = "schemaforge-api";

    private readonly ECDsa _key = ECDsa.Create(ECCurve.NamedCurves.nistP256);

    public TestKeys(string kid) => KeyId = kid;

    public string KeyId { get; }

    public void WriteJwks(string path, params TestKeys[] others)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var keys = new[] { this }.Concat(others).Select(k => k.Jwk()).ToArray();
        File.WriteAllText(path, JsonSerializer.Serialize(new { keys }));
    }

    private Dictionary<string, string> Jwk()
    {
        var parameters = _key.ExportParameters(includePrivateParameters: false);
        return new Dictionary<string, string>(StringComparer.Ordinal)
        {
            ["kty"] = "EC",
            ["crv"] = "P-256",
            ["x"] = Base64UrlEncoder.Encode(parameters.Q.X),
            ["y"] = Base64UrlEncoder.Encode(parameters.Q.Y),
            ["kid"] = KeyId,
            ["alg"] = "ES256",
            ["use"] = "sig",
        };
    }

    /// <summary>A token for <paramref name="userId"/>; override claims to make it invalid.</summary>
    public string Token(
        Guid userId,
        string issuer = Issuer,
        string audience = Audience,
        DateTimeOffset? issuedAt = null,
        TimeSpan? lifetime = null)
    {
        var now = issuedAt ?? DateTimeOffset.UtcNow;
        return new JsonWebTokenHandler { SetDefaultTimesOnTokenCreation = false }.CreateToken(new SecurityTokenDescriptor
        {
            Issuer = issuer,
            Audience = audience,
            IssuedAt = now.UtcDateTime,
            NotBefore = now.UtcDateTime,
            Expires = (now + (lifetime ?? TimeSpan.FromMinutes(15))).UtcDateTime,
            Subject = new ClaimsIdentity([new Claim("sub", userId.ToString()), new Claim("sid", Guid.NewGuid().ToString())]),
            SigningCredentials = new SigningCredentials(new ECDsaSecurityKey(_key) { KeyId = KeyId }, SecurityAlgorithms.EcdsaSha256),
        });
    }

    /// <summary>An HS256 token "signed" with the public key's x coordinate as a shared secret.</summary>
    public string Hs256Token(Guid userId)
    {
        var secret = Encoding.UTF8.GetBytes(Jwk()["x"].PadRight(64, 'x'));
        return new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Issuer = Issuer,
            Audience = Audience,
            Expires = DateTime.UtcNow.AddMinutes(10),
            Subject = new ClaimsIdentity([new Claim("sub", userId.ToString())]),
            SigningCredentials = new SigningCredentials(new SymmetricSecurityKey(secret) { KeyId = KeyId }, SecurityAlgorithms.HmacSha256),
        });
    }

    /// <summary>An unsigned token (<c>alg: none</c>).</summary>
    public static string UnsignedToken(Guid userId) =>
        new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Issuer = Issuer,
            Audience = Audience,
            Expires = DateTime.UtcNow.AddMinutes(10),
            Subject = new ClaimsIdentity([new Claim("sub", userId.ToString())]),
        });

    public void Dispose() => _key.Dispose();
}
