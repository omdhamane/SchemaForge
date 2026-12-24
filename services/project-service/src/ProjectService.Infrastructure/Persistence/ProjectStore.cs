using Microsoft.EntityFrameworkCore;
using Npgsql;
using ProjectService.Application;
using ProjectService.Domain;
using ProjectService.Infrastructure.Documents;

namespace ProjectService.Infrastructure.Persistence;

/// <summary>
/// EF Core implementation of <see cref="IProjectRepository"/> (research R10). Every query filters
/// on the owner. A save is one guarded <c>UPDATE</c> of the project head plus one revision
/// <c>INSERT</c> in a transaction; the primary key (project, number) is a second guard against two
/// concurrent writers. The runtime role can't change or delete revisions (SC-009).
/// </summary>
public sealed class ProjectStore(IDbContextFactory<ProjectsDbContext> contexts, TimeProvider clock) : IProjectRepository
{
    public async Task<ProjectSummary?> FindAsync(OwnerId owner, Guid projectId, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        var row = await Owned(db, owner).AsNoTracking().FirstOrDefaultAsync(p => p.Id == projectId, cancellationToken).ConfigureAwait(false);
        return row is null ? null : Summary(row);
    }

    public async Task<IReadOnlyList<ProjectSummary>> ListAsync(OwnerId owner, bool archived, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        var rows = await Owned(db, owner).AsNoTracking()
            .Where(p => archived ? p.ArchivedAt != null : p.ArchivedAt == null)
            .OrderByDescending(p => p.UpdatedAt).ThenBy(p => p.Id)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return rows.Select(Summary).ToList();
    }

    public async Task<ProjectSummary> CreateAsync(OwnerId owner, ProjectName name, RevisionKind kind, CheckedDocument document, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(name);
        ArgumentNullException.ThrowIfNull(document);
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        var now = clock.GetUtcNow();
        var project = new ProjectRow
        {
            Id = Guid.CreateVersion7(),
            OwnerId = owner.Value,
            Name = name.Value,
            CreatedAt = now,
            UpdatedAt = now,
            LatestRevision = 1,
            LatestHash = document.Hash,
        };
        db.Projects.Add(project);
        db.Revisions.Add(Revision(project.Id, 1, kind, null, document, now));
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return Summary(project);
    }

    public async Task<ProjectSummary?> UpdateAsync(OwnerId owner, Guid projectId, ProjectName? name, bool? archived, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        var row = await Owned(db, owner).FirstOrDefaultAsync(p => p.Id == projectId, cancellationToken).ConfigureAwait(false);
        if (row is null)
        {
            return null;
        }

        var now = clock.GetUtcNow();
        if (name is not null && name.Value != row.Name)
        {
            row.Name = name.Value;
            // A rename is a modification; archiving and restoring to the list are not (data-model §2).
            row.UpdatedAt = now;
        }

        if (archived is { } archive)
        {
            row.ArchivedAt = archive ? row.ArchivedAt ?? now : null;
        }

        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return Summary(row);
    }

    public async Task<ProjectSummary?> DuplicateAsync(OwnerId owner, Guid projectId, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        var source = await Owned(db, owner).AsNoTracking().FirstOrDefaultAsync(p => p.Id == projectId, cancellationToken).ConfigureAwait(false);
        if (source is null)
        {
            return null;
        }

        var latest = await db.Revisions.AsNoTracking()
            .FirstAsync(r => r.ProjectId == source.Id && r.Number == source.LatestRevision, cancellationToken).ConfigureAwait(false);
        var name = (ProjectName.Parse(source.Name) ?? ProjectName.Parse("Untitled")!).CopyName();
        var now = clock.GetUtcNow();
        var copy = new ProjectRow
        {
            Id = Guid.CreateVersion7(),
            OwnerId = owner.Value,
            Name = name.Value,
            CreatedAt = now,
            UpdatedAt = now,
            LatestRevision = 1,
            LatestHash = latest.ContentHash,
        };
        db.Projects.Add(copy);
        db.Revisions.Add(new RevisionRow
        {
            ProjectId = copy.Id,
            Number = 1,
            Kind = RevisionKinds.Name(RevisionKind.Duplicate),
            Document = latest.Document,
            ContentHash = latest.ContentHash,
            SizeBytes = latest.SizeBytes,
            CreatedAt = now,
        });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        return Summary(copy);
    }

    public async Task<string?> GetDocumentAsync(OwnerId owner, Guid projectId, int number, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        return await db.Revisions.AsNoTracking()
            .Where(r => r.ProjectId == projectId && r.Number == number && Owned(db, owner).Any(p => p.Id == r.ProjectId))
            .Select(r => r.Document)
            .FirstOrDefaultAsync(cancellationToken).ConfigureAwait(false);
    }

    public async Task<StoreOutcome> TrySaveAsync(OwnerId owner, Guid projectId, int baseRevision, RevisionKind kind, CheckedDocument document, int? restoredFrom, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(document);
        var next = RevisionRule.NextNumber(baseRevision);
        var hash = document.Hash;
        var force = restoredFrom is not null;
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken).ConfigureAwait(false);
        var now = clock.GetUtcNow();

        var head = Owned(db, owner).Where(p => p.Id == projectId && p.ArchivedAt == null && p.LatestRevision == baseRevision);
        if (!force)
        {
            head = head.Where(p => p.LatestHash != hash);
        }

        var updated = await head.ExecuteUpdateAsync(
            set => set.SetProperty(p => p.LatestRevision, next).SetProperty(p => p.UpdatedAt, now).SetProperty(p => p.LatestHash, hash),
            cancellationToken).ConfigureAwait(false);

        if (updated == 1)
        {
            db.Revisions.Add(Revision(projectId, next, kind, restoredFrom, document, now));
            try
            {
                await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
            }
            catch (DbUpdateException exception) when (exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            {
                await transaction.RollbackAsync(cancellationToken).ConfigureAwait(false);
                return await Explain(owner, projectId, baseRevision, hash, cancellationToken).ConfigureAwait(false);
            }

            var saved = await Owned(db, owner).AsNoTracking().FirstAsync(p => p.Id == projectId, cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            return new StoreOutcome(StoreStatus.Saved, Summary(saved), new RevisionSummary(next, kind, restoredFrom, now, document.SizeBytes));
        }

        await transaction.RollbackAsync(cancellationToken).ConfigureAwait(false);
        return await Explain(owner, projectId, baseRevision, hash, cancellationToken).ConfigureAwait(false);
    }

    public async Task<IReadOnlyList<RevisionSummary>> ListRevisionsAsync(OwnerId owner, Guid projectId, int? before, int limit, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        var query = db.Revisions.AsNoTracking().Where(r => r.ProjectId == projectId && Owned(db, owner).Any(p => p.Id == r.ProjectId));
        if (before is { } upper)
        {
            query = query.Where(r => r.Number < upper);
        }

        var rows = await query.OrderByDescending(r => r.Number).Take(limit)
            .Select(r => new { r.Number, r.Kind, r.RestoredFrom, r.CreatedAt, r.SizeBytes })
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        return rows.Select(r => new RevisionSummary(r.Number, RevisionKinds.Parse(r.Kind) ?? RevisionKind.Manual, r.RestoredFrom, r.CreatedAt, r.SizeBytes)).ToList();
    }

    public async Task<IReadOnlyList<ProjectOverview>> OverviewAsync(OwnerId owner, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        // One query: counts and sizes from revisions, table and row counts from the latest document.
        var rows = await db.Database.SqlQuery<OverviewRow>($$"""
            SELECT p.id AS "Id", p.name AS "Name", p.archived_at AS "ArchivedAt", p.created_at AS "CreatedAt",
                   p.updated_at AS "UpdatedAt", p.latest_revision AS "LatestRevision",
                   (SELECT count(*)::int FROM revisions r WHERE r.project_id = p.id) AS "Revisions",
                   (SELECT coalesce(sum(r.size_bytes), 0)::bigint FROM revisions r WHERE r.project_id = p.id) AS "StorageBytes",
                   coalesce(jsonb_array_length(d.doc #> '{schema,tables}'), 0) AS "Tables",
                   coalesce((SELECT sum(jsonb_array_length(t.value -> 'rows'))::int
                             FROM jsonb_each(coalesce(d.doc #> '{data,tables}', '{}'::jsonb)) t), 0) AS "Rows"
            FROM projects p
            CROSS JOIN LATERAL (SELECT r.document::jsonb AS doc FROM revisions r
                                WHERE r.project_id = p.id AND r.number = p.latest_revision) d
            WHERE p.owner_id = {{owner.Value}}
            ORDER BY p.updated_at DESC, p.id
            """).ToListAsync(cancellationToken).ConfigureAwait(false);
        return rows.Select(r => new ProjectOverview(
            new ProjectSummary(r.Id, r.Name, r.ArchivedAt is not null, r.CreatedAt, r.UpdatedAt, r.LatestRevision),
            r.Revisions,
            r.StorageBytes,
            r.Tables,
            r.Rows)).ToList();
    }

    public async Task<bool> DeleteAsync(OwnerId owner, Guid projectId, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        // The runtime role can't delete revisions; delete_project (migration DeleteProject) can,
        // for one project of one owner at a time.
        var deleted = await db.Database
            .SqlQuery<bool>($"SELECT delete_project({owner.Value}, {projectId}) AS \"Value\"")
            .SingleAsync(cancellationToken).ConfigureAwait(false);
        return deleted;
    }

    /// <summary>Why a guarded update matched nothing, read after the fact (research R10 step 4).</summary>
    private async Task<StoreOutcome> Explain(OwnerId owner, Guid projectId, int baseRevision, byte[] hash, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken).ConfigureAwait(false);
        var row = await Owned(db, owner).AsNoTracking().FirstOrDefaultAsync(p => p.Id == projectId, cancellationToken).ConfigureAwait(false);
        if (row is null)
        {
            return new StoreOutcome(StoreStatus.NotFound);
        }

        return RevisionRule.Decide(row.ArchivedAt is not null, row.LatestRevision, baseRevision, row.LatestHash.AsSpan().SequenceEqual(hash), isRestore: false) switch
        {
            SaveDecision.Archived => new StoreOutcome(StoreStatus.Archived),
            SaveDecision.Unchanged => new StoreOutcome(StoreStatus.Unchanged, Summary(row)),
            // Store can only be seen here after a lost race on the primary key: report a conflict.
            _ => new StoreOutcome(StoreStatus.Conflict, LatestRevision: row.LatestRevision),
        };
    }

    private static IQueryable<ProjectRow> Owned(ProjectsDbContext db, OwnerId owner) =>
        db.Projects.Where(p => p.OwnerId == owner.Value);

    private static ProjectSummary Summary(ProjectRow row) =>
        new(row.Id, row.Name, row.ArchivedAt is not null, row.CreatedAt, row.UpdatedAt, row.LatestRevision);

    private static RevisionRow Revision(Guid projectId, int number, RevisionKind kind, int? restoredFrom, CheckedDocument document, DateTimeOffset now) => new()
    {
        ProjectId = projectId,
        Number = number,
        Kind = RevisionKinds.Name(kind),
        RestoredFrom = restoredFrom,
        Document = document.Text,
        ContentHash = document.Hash,
        SizeBytes = document.SizeBytes,
        CreatedAt = now,
    };
}

/// <summary>One row of <see cref="ProjectStore.OverviewAsync"/>.</summary>
public sealed record OverviewRow(
    Guid Id,
    string Name,
    DateTimeOffset? ArchivedAt,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    int LatestRevision,
    int Revisions,
    long StorageBytes,
    int Tables,
    int Rows);

/// <summary>Adapts <see cref="DocumentChecker"/> to the Application port.</summary>
public sealed class DocumentChecks(DocumentChecker checker) : IDocumentChecks
{
    public DocumentVerdict Check(ReadOnlySpan<byte> body)
    {
        var result = checker.Check(body);
        if (result.Accepted is { } accepted)
        {
            return new DocumentVerdict(new CheckedDocument(accepted.Text, accepted.Hash, accepted.SizeBytes), null, null);
        }

        var reason = result.Reason switch
        {
            DocumentReason.TooLarge => "TOO_LARGE",
            DocumentReason.InvalidUtf8 => "INVALID_UTF8",
            DocumentReason.InvalidJson => "INVALID_JSON",
            DocumentReason.InvalidUnicode => "INVALID_UNICODE",
            DocumentReason.NotAModel => "NOT_A_MODEL",
            DocumentReason.UnsupportedFormatVersion => "UNSUPPORTED_FORMAT_VERSION",
            _ => "SCHEMA_VIOLATION",
        };
        return new DocumentVerdict(null, reason, result.Path);
    }
}
