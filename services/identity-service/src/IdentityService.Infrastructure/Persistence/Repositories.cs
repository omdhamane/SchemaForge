using IdentityService.Application;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace IdentityService.Infrastructure.Persistence;

/// <summary>
/// EF Core implementations of the persistence ports (T044). Each call uses its own short-lived
/// context from the factory, so the repositories can be singletons.
/// </summary>
public sealed class EfIdentityStore(IDbContextFactory<IdentityDbContext> contexts)
    : IUserRepository, ISessionRepository, IThrottleStore
{
    public async Task<UserRecord?> FindByEmailAsync(string emailNormalized, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        var row = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.EmailNormalized == emailNormalized, cancellationToken).ConfigureAwait(false);
        return row is null ? null : ToRecord(row);
    }

    public async Task<UserRecord?> FindAsync(Guid id, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        var row = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == id, cancellationToken).ConfigureAwait(false);
        return row is null ? null : ToRecord(row);
    }

    public async Task<bool> TryCreateAsync(UserRecord user, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(user);
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        db.Users.Add(new UserRow
        {
            Id = user.Id,
            Email = user.Email,
            EmailNormalized = user.EmailNormalized,
            PasswordHash = user.PasswordHash,
            CreatedAt = user.CreatedAt,
        });
        try
        {
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            return true;
        }
        catch (DbUpdateException exception) when (exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            return false;
        }
    }

    public async Task CreateAsync(SessionRecord session, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(session);
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        db.Sessions.Add(new SessionRow
        {
            Id = session.Id,
            UserId = session.UserId,
            TokenHash = session.TokenHash,
            CreatedAt = session.CreatedAt,
            LastUsedAt = session.LastUsedAt,
            ExpiresAt = session.ExpiresAt,
            RevokedAt = session.RevokedAt,
        });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task<SessionRecord?> FindByTokenHashAsync(byte[] tokenHash, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        var row = await db.Sessions.AsNoTracking().FirstOrDefaultAsync(s => s.TokenHash == tokenHash, cancellationToken).ConfigureAwait(false);
        return row is null
            ? null
            : new SessionRecord(row.Id, row.UserId, row.TokenHash, row.CreatedAt, row.LastUsedAt, row.ExpiresAt, row.RevokedAt);
    }

    public async Task TouchAsync(Guid id, DateTimeOffset lastUsedAt, DateTimeOffset expiresAt, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        await db.Sessions.Where(s => s.Id == id && s.RevokedAt == null)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.LastUsedAt, lastUsedAt).SetProperty(s => s.ExpiresAt, expiresAt), cancellationToken)
            .ConfigureAwait(false);
    }

    public async Task RevokeAsync(Guid id, DateTimeOffset revokedAt, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        await db.Sessions.Where(s => s.Id == id && s.RevokedAt == null)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.RevokedAt, revokedAt), cancellationToken)
            .ConfigureAwait(false);
    }

    public async Task<IReadOnlyList<DateTimeOffset>> EmailFailuresAsync(byte[] emailKey, DateTimeOffset since, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        return await db.SignInFailures.AsNoTracking().Where(f => f.EmailKey == emailKey && f.FailedAt >= since)
            .Select(f => f.FailedAt).ToListAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task<IReadOnlyList<DateTimeOffset>> ClientFailuresAsync(string clientAddress, DateTimeOffset since, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        return await db.SignInFailures.AsNoTracking().Where(f => f.ClientAddress == clientAddress && f.FailedAt >= since)
            .Select(f => f.FailedAt).ToListAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task RecordFailureAsync(byte[] emailKey, string clientAddress, DateTimeOffset at, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        db.SignInFailures.Add(new SignInFailureRow { EmailKey = emailKey, ClientAddress = clientAddress, FailedAt = at });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task ClearEmailFailuresAsync(byte[] emailKey, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        await db.SignInFailures.Where(f => f.EmailKey == emailKey).ExecuteDeleteAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task<IReadOnlyList<DateTimeOffset>> SignUpAttemptsAsync(string clientAddress, DateTimeOffset since, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        return await db.SignUpAttempts.AsNoTracking().Where(a => a.ClientAddress == clientAddress && a.AttemptedAt >= since)
            .Select(a => a.AttemptedAt).ToListAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task RecordSignUpAttemptAsync(string clientAddress, DateTimeOffset at, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        db.SignUpAttempts.Add(new SignUpAttemptRow { ClientAddress = clientAddress, AttemptedAt = at });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task SweepAsync(DateTimeOffset before, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        await db.SignInFailures.Where(f => f.FailedAt < before).ExecuteDeleteAsync(cancellationToken).ConfigureAwait(false);
        await db.SignUpAttempts.Where(a => a.AttemptedAt < before).ExecuteDeleteAsync(cancellationToken).ConfigureAwait(false);
    }

    private static UserRecord ToRecord(UserRow row) => new(row.Id, row.Email, row.EmailNormalized, row.PasswordHash, row.CreatedAt);
}
