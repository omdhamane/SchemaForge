using ProjectService.Domain;

namespace ProjectService.Application;

/// <summary>A project as its owner sees it (projects.v1.yaml <c>Project</c>).</summary>
public sealed record ProjectSummary(
    Guid Id,
    string Name,
    bool Archived,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    int LatestRevision);

/// <summary>One revision's metadata (projects.v1.yaml <c>Revision</c>).</summary>
public sealed record RevisionSummary(int Number, RevisionKind Kind, int? RestoredFrom, DateTimeOffset CreatedAt, int SizeBytes);

/// <summary>
/// A project with what Manage schemas shows (feature 015): revision count, the total size of its
/// stored revisions, and the table and row counts of its latest revision.
/// </summary>
public sealed record ProjectOverview(ProjectSummary Project, int Revisions, long StorageBytes, int Tables, int Rows);

/// <summary>A document that passed the checks: UTF-8 text without BOM, its SHA-256 and size.</summary>
public sealed record CheckedDocument(string Text, byte[] Hash, int SizeBytes);

public enum StoreStatus
{
    Saved,
    Unchanged,
    Conflict,
    Archived,
    NotFound,
}

/// <summary>What a guarded save did (research R10).</summary>
public sealed record StoreOutcome(StoreStatus Status, ProjectSummary? Project = null, RevisionSummary? Revision = null, int? LatestRevision = null);

/// <summary>
/// Owner-scoped project storage (FR-040, research R10). Every method takes an
/// <see cref="OwnerId"/>, so a lookup without an owner doesn't compile; a project of another owner
/// is never returned or changed.
/// </summary>
public interface IProjectRepository
{
    Task<ProjectSummary?> FindAsync(OwnerId owner, Guid projectId, CancellationToken cancellationToken);

    Task<IReadOnlyList<ProjectSummary>> ListAsync(OwnerId owner, bool archived, CancellationToken cancellationToken);

    /// <summary>A new project whose revision 1 is <paramref name="document"/>.</summary>
    Task<ProjectSummary> CreateAsync(OwnerId owner, ProjectName name, RevisionKind kind, CheckedDocument document, CancellationToken cancellationToken);

    /// <summary>Renames and/or archives; renaming updates "last modified", archiving doesn't.</summary>
    Task<ProjectSummary?> UpdateAsync(OwnerId owner, Guid projectId, ProjectName? name, bool? archived, CancellationToken cancellationToken);

    /// <summary>A copy "&lt;name&gt; (copy)" whose revision 1 is the source's latest document.</summary>
    Task<ProjectSummary?> DuplicateAsync(OwnerId owner, Guid projectId, CancellationToken cancellationToken);

    /// <summary>The stored document of one revision, or null when the revision doesn't exist.</summary>
    Task<string?> GetDocumentAsync(OwnerId owner, Guid projectId, int number, CancellationToken cancellationToken);

    /// <summary>
    /// Stores <paramref name="document"/> as revision <paramref name="baseRevision"/> + 1, if
    /// the base is still the latest revision and the project isn't archived, in one transaction.
    /// Without <paramref name="restoredFrom"/>, a document identical to the latest stores nothing.
    /// </summary>
    Task<StoreOutcome> TrySaveAsync(OwnerId owner, Guid projectId, int baseRevision, RevisionKind kind, CheckedDocument document, int? restoredFrom, CancellationToken cancellationToken);

    /// <summary>Revisions newest first, numbers below <paramref name="before"/> when given.</summary>
    Task<IReadOnlyList<RevisionSummary>> ListRevisionsAsync(OwnerId owner, Guid projectId, int? before, int limit, CancellationToken cancellationToken);

    /// <summary>Every project of the owner (active and archived) with its overview, newest first.</summary>
    Task<IReadOnlyList<ProjectOverview>> OverviewAsync(OwnerId owner, CancellationToken cancellationToken);

    /// <summary>
    /// Feature 015: permanently deletes the owner's project and all its revisions in one
    /// transaction; false when the owner has no such project.
    /// </summary>
    Task<bool> DeleteAsync(OwnerId owner, Guid projectId, CancellationToken cancellationToken);
}

/// <summary>The outcome of looking up a project for an owner.</summary>
public sealed record AccessResult(ProjectSummary? Project, bool Refused)
{
    public static readonly AccessResult NotFound = new(null, false);

    public bool Found => Project is not null;
}

/// <summary>
/// The one way to reach a project (FR-040): an unknown ID, a malformed ID and another owner's
/// project all give the same "not found". A well-formed ID that isn't found is marked
/// <see cref="AccessResult.Refused"/>, so the caller can log <c>project_access_refused</c>; the
/// response is identical either way.
/// </summary>
public sealed class ProjectAccess(IProjectRepository projects)
{
    public async Task<AccessResult> FindAsync(OwnerId owner, string? rawProjectId, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(rawProjectId, out var projectId))
        {
            return AccessResult.NotFound;
        }

        var project = await projects.FindAsync(owner, projectId, cancellationToken).ConfigureAwait(false);
        return project is null ? new AccessResult(null, Refused: true) : new AccessResult(project, Refused: false);
    }
}
