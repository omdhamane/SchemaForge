using System.Security.Claims;
using System.Security.Cryptography;
using IdentityService.Application;
using IdentityService.Domain;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace IdentityService.Infrastructure.Tokens;

/// <summary>
/// Signs 15-minute ES256 access tokens with a P-256 key created in memory at every start
/// (research R4, ADR-0011). The key is never persisted; only its public half is published
/// (<see cref="JwksFileWriter"/>). Claims: <c>iss</c>, <c>aud</c>, <c>sub</c> (user ID),
/// <c>sid</c> (session ID), <c>jti</c>, <c>iat</c>, <c>exp</c>; no email or other personal data.
/// </summary>
public sealed class Es256TokenIssuer : ITokenIssuer, IDisposable
{
    public const string Issuer = "schemaforge-identity";
    public const string Audience = "schemaforge-api";

    private readonly ECDsa _key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
    private readonly ECDsaSecurityKey _securityKey;
    private readonly TimeProvider _clock;
    private readonly JsonWebTokenHandler _handler = new() { SetDefaultTimesOnTokenCreation = false };

    public Es256TokenIssuer(TimeProvider clock)
    {
        _clock = clock;
        KeyId = Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(16));
        _securityKey = new ECDsaSecurityKey(_key) { KeyId = KeyId };
    }

    /// <summary>The random <c>kid</c> of this start's key (22 characters).</summary>
    public string KeyId { get; }

    public IssuedToken Issue(Guid userId, Guid sessionId) => Issue(userId, sessionId, _clock.GetUtcNow(), Audience);

    /// <summary>
    /// A token issued at <paramref name="issuedAt"/> for <paramref name="audience"/>. Used by
    /// <see cref="Issue(Guid, Guid)"/>, and by the security tests to make expired and wrong-audience
    /// tokens with the real key.
    /// </summary>
    public IssuedToken Issue(Guid userId, Guid sessionId, DateTimeOffset issuedAt, string audience)
    {
        var now = issuedAt;
        var expires = now + SessionRules.AccessTokenLifetime;
        var descriptor = new SecurityTokenDescriptor
        {
            Issuer = Issuer,
            Audience = audience,
            IssuedAt = now.UtcDateTime,
            NotBefore = now.UtcDateTime,
            Expires = expires.UtcDateTime,
            Subject = new ClaimsIdentity(
            [
                new Claim("sub", userId.ToString()),
                new Claim("sid", sessionId.ToString()),
                new Claim("jti", Guid.NewGuid().ToString()),
            ]),
            SigningCredentials = new SigningCredentials(_securityKey, SecurityAlgorithms.EcdsaSha256),
        };
        return new IssuedToken(_handler.CreateToken(descriptor), expires);
    }

    /// <summary>Validates a token against this start's key (used for <c>/me</c>).</summary>
    public Task<TokenValidationResult> ValidateAsync(string token) =>
        _handler.ValidateTokenAsync(token, new TokenValidationParameters
        {
            ValidIssuer = Issuer,
            ValidAudience = Audience,
            IssuerSigningKey = _securityKey,
            ValidAlgorithms = [SecurityAlgorithms.EcdsaSha256],
            ClockSkew = TimeSpan.FromSeconds(30),
            RequireExpirationTime = true,
            RequireSignedTokens = true,
            // Checked against the service's clock; an expired token throws the "expired" exception,
            // so /me can answer TOKEN_EXPIRED rather than NOT_SIGNED_IN.
            LifetimeValidator = (notBefore, expires, _, parameters) =>
            {
                var now = _clock.GetUtcNow().UtcDateTime;
                if (expires is null)
                {
                    throw new SecurityTokenNoExpirationException("The token has no expiry.");
                }

                if (expires.Value < now - parameters.ClockSkew)
                {
                    throw new SecurityTokenExpiredException("The token has expired.") { Expires = expires.Value };
                }

                if (notBefore is not null && notBefore.Value > now + parameters.ClockSkew)
                {
                    throw new SecurityTokenNotYetValidException("The token is not valid yet.") { NotBefore = notBefore.Value };
                }

                return true;
            },
        });

    /// <summary>The public key as a JWK (no private parameter).</summary>
    public IReadOnlyDictionary<string, string> PublicJwk()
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

    public void Dispose() => _key.Dispose();
}
