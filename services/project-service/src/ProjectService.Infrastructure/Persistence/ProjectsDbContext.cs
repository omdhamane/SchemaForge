using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace ProjectService.Infrastructure.Persistence;

/// <summary>Row of <c>projects</c> (data-model §2).</summary>
public sealed class ProjectRow
{
    public Guid Id { get; set; }
    public Guid OwnerId { get; set; }
    public required string Name { get; set; }
    public DateTimeOffset? ArchivedAt { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public int LatestRevision { get; set; }
    public required byte[] LatestHash { get; set; }
}

/// <summary>Row of <c>revisions</c> (data-model §2). Append-only: never updated or deleted.</summary>
public sealed class RevisionRow
{
    public Guid ProjectId { get; set; }
    public int Number { get; set; }
    public required string Kind { get; set; }
    public int? RestoredFrom { get; set; }
    public required string Document { get; set; }
    public required byte[] ContentHash { get; set; }
    public int SizeBytes { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>
/// The project database (research R2, R10). The runtime role may insert revisions but never
/// change or delete them (SC-009); the grants are part of the migrations.
/// </summary>
public sealed class ProjectsDbContext(DbContextOptions<ProjectsDbContext> options) : DbContext(options)
{
    public DbSet<ProjectRow> Projects => Set<ProjectRow>();
    public DbSet<RevisionRow> Revisions => Set<RevisionRow>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        modelBuilder.Entity<ProjectRow>(project =>
        {
            project.ToTable("projects");
            project.ToTable(table => table.HasCheckConstraint("ck_projects_latest_revision", "latest_revision >= 1"));
            project.ToTable(table => table.HasCheckConstraint("ck_projects_name_length", "char_length(name) BETWEEN 1 AND 100"));
            project.HasKey(p => p.Id);
            project.Property(p => p.Id).HasColumnName("id").ValueGeneratedNever();
            project.Property(p => p.OwnerId).HasColumnName("owner_id");
            project.Property(p => p.Name).HasColumnName("name");
            project.Property(p => p.ArchivedAt).HasColumnName("archived_at");
            project.Property(p => p.CreatedAt).HasColumnName("created_at");
            project.Property(p => p.UpdatedAt).HasColumnName("updated_at");
            project.Property(p => p.LatestRevision).HasColumnName("latest_revision");
            project.Property(p => p.LatestHash).HasColumnName("latest_hash");
            project.HasIndex(p => new { p.OwnerId, p.UpdatedAt }).HasDatabaseName("ix_projects_owner_updated");
        });
        modelBuilder.Entity<RevisionRow>(revision =>
        {
            revision.ToTable("revisions");
            revision.ToTable(table => table.HasCheckConstraint("ck_revisions_number", "number >= 1"));
            revision.ToTable(table => table.HasCheckConstraint("ck_revisions_size", "size_bytes BETWEEN 0 AND 10485760"));
            revision.ToTable(table => table.HasCheckConstraint("ck_revisions_kind", "kind IN ('create', 'import', 'duplicate', 'manual', 'autosave', 'restore')"));
            revision.HasKey(r => new { r.ProjectId, r.Number });
            revision.Property(r => r.ProjectId).HasColumnName("project_id");
            revision.Property(r => r.Number).HasColumnName("number");
            revision.Property(r => r.Kind).HasColumnName("kind");
            revision.Property(r => r.RestoredFrom).HasColumnName("restored_from");
            revision.Property(r => r.Document).HasColumnName("document");
            revision.Property(r => r.ContentHash).HasColumnName("content_hash");
            revision.Property(r => r.SizeBytes).HasColumnName("size_bytes");
            revision.Property(r => r.CreatedAt).HasColumnName("created_at");
            revision.HasOne<ProjectRow>().WithMany().HasForeignKey(r => r.ProjectId).OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_revisions_project_id");
        });
    }
}

/// <summary>Lets <c>dotnet ef</c> create migrations without a running database.</summary>
public sealed class ProjectsDbContextDesignFactory : IDesignTimeDbContextFactory<ProjectsDbContext>
{
    public ProjectsDbContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<ProjectsDbContext>()
            .UseNpgsql("Host=localhost;Database=projects;Username=projects_owner")
            .Options);
}
