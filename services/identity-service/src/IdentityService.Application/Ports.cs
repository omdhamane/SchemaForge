namespace IdentityService.Application;

/// <summary>Password hashing (research R6).</summary>
public interface IPasswordHasher
{
    string Hash(string password);

    bool Verify(string password, string stored);

    /// <summary>Does the same work as <see cref="Verify"/> and returns false (unknown email, FR-003).</summary>
    bool VerifyDummy(string password);
}

/// <summary>An access token and when it expires.</summary>
public sealed record IssuedToken(string Token, DateTimeOffset ExpiresAt);

/// <summary>Issues access tokens (research R4).</summary>
public interface ITokenIssuer
{
    IssuedToken Issue(Guid userId, Guid sessionId);
}

public sealed record UserRecord(Guid Id, string Email, string EmailNormalized, string PasswordHash, DateTimeOffset CreatedAt);

public sealed record SessionRecord(
    Guid Id,
    Guid UserId,
    byte[] TokenHash,
    DateTimeOffset CreatedAt,
    DateTimeOffset LastUsedAt,
    DateTimeOffset ExpiresAt,
    DateTimeOffset? RevokedAt);

public interface IUserRepository
{
    Task<UserRecord?> FindByEmailAsync(string emailNormalized, CancellationToken cancellationToken);

    Task<UserRecord?> FindAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>False when the normalized email is already taken.</summary>
    Task<bool> TryCreateAsync(UserRecord user, CancellationToken cancellationToken);
}

public interface ISessionRepository
{
    Task CreateAsync(SessionRecord session, CancellationToken cancellationToken);

    Task<SessionRecord?> FindByTokenHashAsync(byte[] tokenHash, CancellationToken cancellationToken);

    Task TouchAsync(Guid id, DateTimeOffset lastUsedAt, DateTimeOffset expiresAt, CancellationToken cancellationToken);

    Task RevokeAsync(Guid id, DateTimeOffset revokedAt, CancellationToken cancellationToken);
}

/// <summary>Throttling history (research R7); keyed by the email's hash, also for unknown emails.</summary>
public interface IThrottleStore
{
    Task<IReadOnlyList<DateTimeOffset>> EmailFailuresAsync(byte[] emailKey, DateTimeOffset since, CancellationToken cancellationToken);

    Task<IReadOnlyList<DateTimeOffset>> ClientFailuresAsync(string clientAddress, DateTimeOffset since, CancellationToken cancellationToken);

    Task RecordFailureAsync(byte[] emailKey, string clientAddress, DateTimeOffset at, CancellationToken cancellationToken);

    Task ClearEmailFailuresAsync(byte[] emailKey, CancellationToken cancellationToken);

    Task<IReadOnlyList<DateTimeOffset>> SignUpAttemptsAsync(string clientAddress, DateTimeOffset since, CancellationToken cancellationToken);

    Task RecordSignUpAttemptAsync(string clientAddress, DateTimeOffset at, CancellationToken cancellationToken);

    /// <summary>Deletes rows older than <paramref name="before"/>.</summary>
    Task SweepAsync(DateTimeOffset before, CancellationToken cancellationToken);
}
