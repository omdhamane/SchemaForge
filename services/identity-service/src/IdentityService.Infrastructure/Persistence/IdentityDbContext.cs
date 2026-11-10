using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace IdentityService.Infrastructure.Persistence;

/// <summary>Row of <c>users</c> (data-model §1).</summary>
public sealed class UserRow
{
    public Guid Id { get; set; }
    public required string Email { get; set; }
    public required string EmailNormalized { get; set; }
    public required string PasswordHash { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>Row of <c>sessions</c> (data-model §1). Only the renewal token's SHA-256 is stored.</summary>
public sealed class SessionRow
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public required byte[] TokenHash { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset LastUsedAt { get; set; }
    public DateTimeOffset ExpiresAt { get; set; }
    public DateTimeOffset? RevokedAt { get; set; }
}

/// <summary>Row of <c>sign_in_failures</c>: keyed by the email's hash, also for unknown emails (R7).</summary>
public sealed class SignInFailureRow
{
    public long Id { get; set; }
    public required byte[] EmailKey { get; set; }
    public required string ClientAddress { get; set; }
    public DateTimeOffset FailedAt { get; set; }
}

/// <summary>Row of <c>sign_up_attempts</c> (R7).</summary>
public sealed class SignUpAttemptRow
{
    public long Id { get; set; }
    public required string ClientAddress { get; set; }
    public DateTimeOffset AttemptedAt { get; set; }
}

/// <summary>
/// The identity database (research R2). The schema is changed only by migrations run by the
/// migrator with the owner role; the runtime role's rights are granted in the migrations.
/// </summary>
public sealed class IdentityDbContext(DbContextOptions<IdentityDbContext> options) : DbContext(options)
{
    public DbSet<UserRow> Users => Set<UserRow>();
    public DbSet<SessionRow> Sessions => Set<SessionRow>();
    public DbSet<SignInFailureRow> SignInFailures => Set<SignInFailureRow>();
    public DbSet<SignUpAttemptRow> SignUpAttempts => Set<SignUpAttemptRow>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        modelBuilder.Entity<UserRow>(user =>
        {
            user.ToTable("users");
            user.HasKey(u => u.Id);
            user.Property(u => u.Id).HasColumnName("id").ValueGeneratedNever();
            user.Property(u => u.Email).HasColumnName("email").HasMaxLength(254);
            user.Property(u => u.EmailNormalized).HasColumnName("email_normalized").HasMaxLength(254);
            user.Property(u => u.PasswordHash).HasColumnName("password_hash");
            user.Property(u => u.CreatedAt).HasColumnName("created_at");
            user.HasIndex(u => u.EmailNormalized).IsUnique().HasDatabaseName("ux_users_email_normalized");
        });
        modelBuilder.Entity<SessionRow>(session =>
        {
            session.ToTable("sessions");
            session.HasKey(s => s.Id);
            session.Property(s => s.Id).HasColumnName("id").ValueGeneratedNever();
            session.Property(s => s.UserId).HasColumnName("user_id");
            session.Property(s => s.TokenHash).HasColumnName("token_hash");
            session.Property(s => s.CreatedAt).HasColumnName("created_at");
            session.Property(s => s.LastUsedAt).HasColumnName("last_used_at");
            session.Property(s => s.ExpiresAt).HasColumnName("expires_at");
            session.Property(s => s.RevokedAt).HasColumnName("revoked_at");
            session.HasIndex(s => s.TokenHash).IsUnique().HasDatabaseName("ux_sessions_token_hash");
            session.HasIndex(s => s.UserId).HasDatabaseName("ix_sessions_user_id");
            session.HasOne<UserRow>().WithMany().HasForeignKey(s => s.UserId).OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_sessions_user_id");
        });
        modelBuilder.Entity<SignInFailureRow>(failure =>
        {
            failure.ToTable("sign_in_failures");
            failure.HasKey(f => f.Id);
            failure.Property(f => f.Id).HasColumnName("id").UseIdentityByDefaultColumn();
            failure.Property(f => f.EmailKey).HasColumnName("email_key");
            failure.Property(f => f.ClientAddress).HasColumnName("client_address").HasMaxLength(64);
            failure.Property(f => f.FailedAt).HasColumnName("failed_at");
            failure.HasIndex(f => new { f.EmailKey, f.FailedAt }).HasDatabaseName("ix_sign_in_failures_email_key");
            failure.HasIndex(f => new { f.ClientAddress, f.FailedAt }).HasDatabaseName("ix_sign_in_failures_client");
        });
        modelBuilder.Entity<SignUpAttemptRow>(attempt =>
        {
            attempt.ToTable("sign_up_attempts");
            attempt.HasKey(a => a.Id);
            attempt.Property(a => a.Id).HasColumnName("id").UseIdentityByDefaultColumn();
            attempt.Property(a => a.ClientAddress).HasColumnName("client_address").HasMaxLength(64);
            attempt.Property(a => a.AttemptedAt).HasColumnName("attempted_at");
            attempt.HasIndex(a => new { a.ClientAddress, a.AttemptedAt }).HasDatabaseName("ix_sign_up_attempts_client");
        });
    }
}

/// <summary>Lets <c>dotnet ef</c> create migrations without a running database.</summary>
public sealed class IdentityDbContextDesignFactory : IDesignTimeDbContextFactory<IdentityDbContext>
{
    public IdentityDbContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<IdentityDbContext>()
            .UseNpgsql("Host=localhost;Database=identity;Username=identity_owner")
            .Options);
}
