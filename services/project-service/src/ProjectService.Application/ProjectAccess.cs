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

/// <summary>
/// Owner-scoped project storage (FR-040, research R10). Every method takes an
/// <see cref="OwnerId"/>, so a lookup without an owner doesn't compile; a project of another owner
/// is never returned.
/// </summary>
public interface IProjectRepository
{
    Task<ProjectSummary?> FindAsync(OwnerId owner, Guid projectId, CancellationToken cancellationToken);

    Task<IReadOnlyList<ProjectSummary>> ListAsync(OwnerId owner, bool archived, CancellationToken cancellationToken);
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
