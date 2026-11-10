using System.Security.Cryptography;
using System.Text;
using IdentityService.Domain;

namespace IdentityService.Application;

public enum AuthError
{
    EmailInvalid,
    PasswordLength,
    PasswordCommon,
    EmailUnavailable,
    InvalidCredentials,
    SignInLocked,
    SignUpLimited,
    SessionExpired,
    NotSignedIn,
}

/// <summary>A started or renewed session: the access token and the renewal token for the cookie.</summary>
public sealed record SessionGrant(
    Guid UserId,
    string Email,
    Guid SessionId,
    IssuedToken Access,
    string RenewalToken,
    DateTimeOffset SessionExpiresAt);

/// <summary>
/// The outcome of a use case. <see cref="EmailKey"/> (hex SHA-256 prefix of the normalized email)
/// and <see cref="UserId"/> are for the security log (FR-045); the email itself never is.
/// </summary>
public sealed record AuthResult(
    SessionGrant? Grant = null,
    AuthError? Error = null,
    int? RetryAfterSeconds = null,
    Guid? UserId = null,
    string? EmailKey = null)
{
    public bool Succeeded => Error is null;
}

/// <summary>
/// Accounts and sessions (FR-001 – FR-005; research R5 – R7; contracts/api.md §3).
/// </summary>
public sealed class AuthService(
    IUserRepository users,
    ISessionRepository sessions,
    IThrottleStore throttle,
    IPasswordHasher hasher,
    ITokenIssuer tokens,
    PasswordPolicy passwords,
    ThrottlePolicy limits,
    TimeProvider clock)
{
    /// <summary>Longest input accepted before any work (the contract's maxLength).</summary>
    public const int MaxEmailInput = 320;
    public const int MaxPasswordInput = 1024;

    /// <summary>
    /// Sign-up. Order (contracts/api.md §3): email syntax, password length, common password,
    /// sign-up limit, email taken.
    /// </summary>
    public async Task<AuthResult> SignUpAsync(string email, string password, string clientAddress, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(password);
        var parsed = Email.Parse(email);
        if (parsed is null)
        {
            return new AuthResult(Error: AuthError.EmailInvalid);
        }

        switch (passwords.Check(password))
        {
            case PasswordProblem.Length:
                return new AuthResult(Error: AuthError.PasswordLength);
            case PasswordProblem.Common:
                return new AuthResult(Error: AuthError.PasswordCommon);
        }

        var now = clock.GetUtcNow();
        var attempts = await throttle.SignUpAttemptsAsync(clientAddress, now - ThrottlePolicy.SignUpWindow, cancellationToken).ConfigureAwait(false);
        if (limits.SignUpLimitedFor(attempts, now) is { } wait)
        {
            return new AuthResult(Error: AuthError.SignUpLimited, RetryAfterSeconds: ThrottlePolicy.RetryAfterSeconds(wait));
        }

        await throttle.RecordSignUpAttemptAsync(clientAddress, now, cancellationToken).ConfigureAwait(false);
        var user = new UserRecord(Guid.CreateVersion7(), parsed.Display, parsed.Normalized, hasher.Hash(password), now);
        if (!await users.TryCreateAsync(user, cancellationToken).ConfigureAwait(false))
        {
            return new AuthResult(Error: AuthError.EmailUnavailable);
        }

        var grant = await StartSessionAsync(user, now, cancellationToken).ConfigureAwait(false);
        return new AuthResult(grant, UserId: user.Id);
    }

    /// <summary>
    /// Sign-in. Throttled emails and clients are refused before the password is checked; wrong
    /// password and unknown email are indistinguishable (FR-003, FR-004).
    /// </summary>
    public async Task<AuthResult> SignInAsync(string email, string password, string clientAddress, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(email);
        ArgumentNullException.ThrowIfNull(password);
        var normalized = Email.Parse(email)?.Normalized ?? email.Trim().ToLowerInvariant();
        var emailKey = EmailKey(normalized);
        var keyText = Convert.ToHexStringLower(emailKey)[..12];
        var now = clock.GetUtcNow();

        var clientFailures = await throttle.ClientFailuresAsync(clientAddress, now - ThrottlePolicy.FailureWindow, cancellationToken).ConfigureAwait(false);
        var emailFailures = await throttle.EmailFailuresAsync(emailKey, now - ThrottlePolicy.FailureWindow, cancellationToken).ConfigureAwait(false);
        var wait = Max(limits.ClientLockedFor(clientFailures, now), limits.EmailLockedFor(emailFailures, now));
        if (wait is not null)
        {
            return new AuthResult(Error: AuthError.SignInLocked, RetryAfterSeconds: ThrottlePolicy.RetryAfterSeconds(wait.Value), EmailKey: keyText);
        }

        var user = await users.FindByEmailAsync(normalized, cancellationToken).ConfigureAwait(false);
        var valid = user is null ? hasher.VerifyDummy(password) : hasher.Verify(password, user.PasswordHash);
        if (!valid || user is null)
        {
            await throttle.RecordFailureAsync(emailKey, clientAddress, now, cancellationToken).ConfigureAwait(false);
            return new AuthResult(Error: AuthError.InvalidCredentials, EmailKey: keyText);
        }

        await throttle.ClearEmailFailuresAsync(emailKey, cancellationToken).ConfigureAwait(false);
        var grant = await StartSessionAsync(user, now, cancellationToken).ConfigureAwait(false);
        return new AuthResult(grant, UserId: user.Id, EmailKey: keyText);
    }

    /// <summary>A new access token for a valid session; slides its 7-day expiry (FR-005).</summary>
    public async Task<AuthResult> RefreshAsync(string? renewalToken, CancellationToken cancellationToken)
    {
        var session = await FindActiveSessionAsync(renewalToken, cancellationToken).ConfigureAwait(false);
        if (session is null)
        {
            return new AuthResult(Error: AuthError.SessionExpired);
        }

        var user = await users.FindAsync(session.UserId, cancellationToken).ConfigureAwait(false);
        if (user is null)
        {
            return new AuthResult(Error: AuthError.SessionExpired);
        }

        var now = clock.GetUtcNow();
        var expires = now + SessionRules.IdleLifetime;
        await sessions.TouchAsync(session.Id, now, expires, cancellationToken).ConfigureAwait(false);
        var grant = new SessionGrant(user.Id, user.Email, session.Id, tokens.Issue(user.Id, session.Id), renewalToken!, expires);
        return new AuthResult(grant, UserId: user.Id);
    }

    /// <summary>Revokes the session if there is one; always succeeds.</summary>
    public async Task<AuthResult> SignOutAsync(string? renewalToken, CancellationToken cancellationToken)
    {
        var session = await FindActiveSessionAsync(renewalToken, cancellationToken).ConfigureAwait(false);
        if (session is null)
        {
            return new AuthResult();
        }

        await sessions.RevokeAsync(session.Id, clock.GetUtcNow(), cancellationToken).ConfigureAwait(false);
        return new AuthResult(UserId: session.UserId);
    }

    public async Task<(AuthResult Result, UserRecord? User)> GetCurrentUserAsync(Guid userId, CancellationToken cancellationToken)
    {
        var user = await users.FindAsync(userId, cancellationToken).ConfigureAwait(false);
        return user is null ? (new AuthResult(Error: AuthError.NotSignedIn), null) : (new AuthResult(UserId: user.Id), user);
    }

    /// <summary>SHA-256 of the normalized email: the throttle key (research R7).</summary>
    public static byte[] EmailKey(string emailNormalized) => SHA256.HashData(Encoding.UTF8.GetBytes(emailNormalized));

    /// <summary>SHA-256 of a renewal token: what the session row stores (research R5).</summary>
    public static byte[] TokenHash(string renewalToken) => SHA256.HashData(Encoding.ASCII.GetBytes(renewalToken));

    private async Task<SessionGrant> StartSessionAsync(UserRecord user, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var renewal = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        var expires = now + SessionRules.IdleLifetime;
        var session = new SessionRecord(Guid.CreateVersion7(), user.Id, TokenHash(renewal), now, now, expires, null);
        await sessions.CreateAsync(session, cancellationToken).ConfigureAwait(false);
        return new SessionGrant(user.Id, user.Email, session.Id, tokens.Issue(user.Id, session.Id), renewal, expires);
    }

    private async Task<SessionRecord?> FindActiveSessionAsync(string? renewalToken, CancellationToken cancellationToken)
    {
        if (string.IsNullOrEmpty(renewalToken) || renewalToken.Length > 128)
        {
            return null;
        }

        var session = await sessions.FindByTokenHashAsync(TokenHash(renewalToken), cancellationToken).ConfigureAwait(false);
        return session is not null && SessionRules.IsActive(session.RevokedAt, session.ExpiresAt, clock.GetUtcNow()) ? session : null;
    }

    private static TimeSpan? Max(TimeSpan? a, TimeSpan? b) => a is null ? b : b is null ? a : a > b ? a : b;
}
