using Microsoft.IdentityModel.Tokens;

namespace SandboxOrchestrator.Infrastructure.Tokens;

/// <summary>
/// identity-service's public signing keys, read from the JWKS file on the read-only
/// <c>identity-public-keys</c> volume (research R4, ADR-0011). On an unknown <c>kid</c> the file is
/// read again, at most once per <c>reloadInterval</c>. A missing or unreadable file yields no keys,
/// so every token is refused, never accepted; <paramref name="onUnavailable"/> is called once per
/// failed read (for the <c>jwks_unavailable</c> log line).
/// </summary>
public sealed class JwksFileKeyResolver(string path, TimeSpan reloadInterval, TimeProvider clock, Action? onUnavailable = null)
{
    private readonly Lock _gate = new();
    private Dictionary<string, SecurityKey> _keys = new(StringComparer.Ordinal);
    private DateTimeOffset? _loadedAt;

    /// <summary>The ES256 key with this <c>kid</c>, or none.</summary>
    public IEnumerable<SecurityKey> Resolve(string? kid)
    {
        if (string.IsNullOrEmpty(kid))
        {
            return [];
        }

        lock (_gate)
        {
            if (!_keys.ContainsKey(kid) && Due())
            {
                Load();
            }

            return _keys.TryGetValue(kid, out var key) ? [key] : [];
        }
    }

    private bool Due() => _loadedAt is null || clock.GetUtcNow() - _loadedAt.Value >= reloadInterval;

    private void Load()
    {
        _loadedAt = clock.GetUtcNow();
        try
        {
            var set = new JsonWebKeySet(File.ReadAllText(path));
            _keys = set.Keys
                .Where(k => k.Kty == "EC" && k.Crv == "P-256" && (k.Alg is null or SecurityAlgorithms.EcdsaSha256) && !k.HasPrivateKey && !string.IsNullOrEmpty(k.Kid))
                .ToDictionary(k => k.Kid, k => (SecurityKey)k, StringComparer.Ordinal);
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException or ArgumentException or FormatException)
        {
            _keys = new Dictionary<string, SecurityKey>(StringComparer.Ordinal);
            onUnavailable?.Invoke();
        }
    }
}
