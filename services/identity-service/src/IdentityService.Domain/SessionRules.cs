namespace IdentityService.Domain;

/// <summary>Lifetimes of the session and the access token (FR-005, research R4, R5).</summary>
public static class SessionRules
{
    /// <summary>Access tokens last 15 minutes.</summary>
    public static readonly TimeSpan AccessTokenLifetime = TimeSpan.FromMinutes(15);

    /// <summary>A session ends 7 days after its last renewal (sliding).</summary>
    public static readonly TimeSpan IdleLifetime = TimeSpan.FromDays(7);

    /// <summary>A session is usable while it is not revoked and not expired.</summary>
    public static bool IsActive(DateTimeOffset? revokedAt, DateTimeOffset expiresAt, DateTimeOffset now) =>
        revokedAt is null && expiresAt > now;
}
