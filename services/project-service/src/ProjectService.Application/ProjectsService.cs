using ProjectService.Domain;

namespace ProjectService.Application;

/// <summary>The document checks (FR-026), implemented in Infrastructure.</summary>
public interface IDocumentChecks
{
    /// <summary>The accepted document, or the refusal code (projects.v1.yaml reason) and path.</summary>
    DocumentVerdict Check(ReadOnlySpan<byte> body);
}

/// <summary><see cref="Accepted"/> or <see cref="Reason"/> (TOO_LARGE, INVALID_UTF8, …, SCHEMA_VIOLATION).</summary>
public sealed record DocumentVerdict(CheckedDocument? Accepted, string? Reason, string? Path);

public enum ProjectError
{
    NotFound,
    RevisionNotFound,
    NameInvalid,
    Invalid,
    DocumentRefused,
    DocumentTooLarge,
    Conflict,
    Archived,
}

/// <summary>A use-case result; <see cref="Refused"/> marks a well-formed ID that wasn't found (logged).</summary>
public sealed record ProjectResult<T>(
    T? Value = default,
    ProjectError? Error = null,
    bool Refused = false,
    int? LatestRevision = null,
    string? Reason = null,
    string? Path = null)
{
    public bool Ok => Error is null;
}

/// <summary>A save or restore: the new revision, or "unchanged" with no revision.</summary>
public sealed record SaveResult(bool Unchanged, ProjectSummary Project, RevisionSummary? Revision);

/// <summary>A page of revisions (newest first) and the <c>before</c> value of the next page.</summary>
public sealed record RevisionPage(IReadOnlyList<RevisionSummary> Revisions, int? NextBefore);

/// <summary>
/// Projects and revisions (FR-011 – FR-031; contracts/api.md §4). Every operation first finds the
/// project for its owner (404 for anything else), then checks the state (409 archived), then the
/// document (422/413), then the revision (409 conflict), so a refused document never reveals
/// anything about a project the caller doesn't own.
/// </summary>
public sealed class ProjectsService(IProjectRepository projects, IDocumentChecks documents)
{
    public const int PageSize = 50;

    private readonly ProjectAccess _access = new(projects);

    public Task<IReadOnlyList<ProjectSummary>> ListAsync(OwnerId owner, bool archived, CancellationToken cancellationToken) =>
        projects.ListAsync(owner, archived, cancellationToken);

    public Task<IReadOnlyList<ProjectOverview>> OverviewAsync(OwnerId owner, CancellationToken cancellationToken) =>
        projects.OverviewAsync(owner, cancellationToken);

    /// <summary>Feature 015: permanent delete (404 for anything the owner doesn't own).</summary>
    public async Task<ProjectResult<bool>> DeleteAsync(OwnerId owner, string? rawId, CancellationToken cancellationToken)
    {
        var access = await _access.FindAsync(owner, rawId, cancellationToken).ConfigureAwait(false);
        if (!access.Found)
        {
            return NotFound<bool>(access);
        }

        var deleted = await projects.DeleteAsync(owner, access.Project!.Id, cancellationToken).ConfigureAwait(false);
        return deleted ? new(true) : new(Error: ProjectError.NotFound);
    }

    public async Task<ProjectResult<ProjectSummary>> GetAsync(OwnerId owner, string? rawId, CancellationToken cancellationToken)
    {
        var access = await _access.FindAsync(owner, rawId, cancellationToken).ConfigureAwait(false);
        return access.Found ? new(access.Project) : NotFound<ProjectSummary>(access);
    }

    public async Task<ProjectResult<ProjectSummary>> CreateAsync(OwnerId owner, string? rawName, string? rawKind, ReadOnlyMemory<byte> body, CancellationToken cancellationToken)
    {
        var kind = RevisionKinds.Parse(rawKind);
        if (kind is not (RevisionKind.Create or RevisionKind.Import))
        {
            return new(Error: ProjectError.Invalid, Path: "/kind");
        }

        var name = ProjectName.Parse(rawName);
        if (name is null)
        {
            return new(Error: ProjectError.NameInvalid, Path: "/name");
        }

        var verdict = documents.Check(body.Span);
        if (verdict.Accepted is null)
        {
            return Refusal<ProjectSummary>(verdict);
        }

        return new(await projects.CreateAsync(owner, name, kind.Value, verdict.Accepted, cancellationToken).ConfigureAwait(false));
    }

    public async Task<ProjectResult<ProjectSummary>> UpdateAsync(OwnerId owner, string? rawId, string? rawName, bool nameGiven, bool? archived, CancellationToken cancellationToken)
    {
        var access = await _access.FindAsync(owner, rawId, cancellationToken).ConfigureAwait(false);
        if (!access.Found)
        {
            return NotFound<ProjectSummary>(access);
        }

        ProjectName? name = null;
        if (nameGiven)
        {
            name = ProjectName.Parse(rawName);
            if (name is null)
            {
                return new(Error: ProjectError.NameInvalid, Path: "/name");
            }
        }

        var updated = await projects.UpdateAsync(owner, access.Project!.Id, name, archived, cancellationToken).ConfigureAwait(false);
        return updated is null ? new(Error: ProjectError.NotFound) : new(updated);
    }

    public async Task<ProjectResult<ProjectSummary>> DuplicateAsync(OwnerId owner, string? rawId, CancellationToken cancellationToken)
    {
        var access = await _access.FindAsync(owner, rawId, cancellationToken).ConfigureAwait(false);
        if (!access.Found)
        {
            return NotFound<ProjectSummary>(access);
        }

        var copy = await projects.DuplicateAsync(owner, access.Project!.Id, cancellationToken).ConfigureAwait(false);
        return copy is null ? new(Error: ProjectError.NotFound) : new(copy);
    }

    public async Task<ProjectResult<string>> GetDocumentAsync(OwnerId owner, string? rawId, int number, CancellationToken cancellationToken)
    {
        var access = await _access.FindAsync(owner, rawId, cancellationToken).ConfigureAwait(false);
        if (!access.Found)
        {
            return NotFound<string>(access);
        }

        var document = number < 1 ? null : await projects.GetDocumentAsync(owner, access.Project!.Id, number, cancellationToken).ConfigureAwait(false);
        return document is null ? new(Error: ProjectError.RevisionNotFound) : new(document);
    }

    public async Task<ProjectResult<SaveResult>> SaveAsync(OwnerId owner, string? rawId, int baseRevision, string? rawKind, ReadOnlyMemory<byte> body, CancellationToken cancellationToken)
    {
        var access = await _access.FindAsync(owner, rawId, cancellationToken).ConfigureAwait(false);
        if (!access.Found)
        {
            return NotFound<SaveResult>(access);
        }

        if (access.Project!.Archived)
        {
            return new(Error: ProjectError.Archived);
        }

        var kind = RevisionKinds.Parse(rawKind);
        if (kind is not (RevisionKind.Manual or RevisionKind.Autosave) || baseRevision < 1)
        {
            return new(Error: ProjectError.Invalid, Path: kind is null ? "/kind" : "/baseRevision");
        }

        var verdict = documents.Check(body.Span);
        if (verdict.Accepted is null)
        {
            return Refusal<SaveResult>(verdict);
        }

        var outcome = await projects.TrySaveAsync(owner, access.Project.Id, baseRevision, kind.Value, verdict.Accepted, null, cancellationToken).ConfigureAwait(false);
        return FromOutcome(outcome);
    }

    public async Task<ProjectResult<SaveResult>> RestoreAsync(OwnerId owner, string? rawId, int number, int baseRevision, CancellationToken cancellationToken)
    {
        var access = await _access.FindAsync(owner, rawId, cancellationToken).ConfigureAwait(false);
        if (!access.Found)
        {
            return NotFound<SaveResult>(access);
        }

        var project = access.Project!;
        if (project.Archived)
        {
            return new(Error: ProjectError.Archived);
        }

        var text = number < 1 ? null : await projects.GetDocumentAsync(owner, project.Id, number, cancellationToken).ConfigureAwait(false);
        if (text is null)
        {
            return new(Error: ProjectError.RevisionNotFound);
        }

        // The stored document passed the checks when it was saved; re-checking yields its hash.
        var verdict = documents.Check(System.Text.Encoding.UTF8.GetBytes(text));
        if (verdict.Accepted is null)
        {
            return Refusal<SaveResult>(verdict);
        }

        var outcome = await projects.TrySaveAsync(owner, project.Id, baseRevision, RevisionKind.Restore, verdict.Accepted, number, cancellationToken).ConfigureAwait(false);
        return FromOutcome(outcome);
    }

    public async Task<ProjectResult<RevisionPage>> ListRevisionsAsync(OwnerId owner, string? rawId, int? before, CancellationToken cancellationToken)
    {
        var access = await _access.FindAsync(owner, rawId, cancellationToken).ConfigureAwait(false);
        if (!access.Found)
        {
            return NotFound<RevisionPage>(access);
        }

        var page = await projects.ListRevisionsAsync(owner, access.Project!.Id, before, PageSize, cancellationToken).ConfigureAwait(false);
        var oldest = page.Count > 0 ? page[^1].Number : (int?)null;
        return new(new RevisionPage(page, page.Count == PageSize && oldest > 1 ? oldest : null));
    }

    private static ProjectResult<T> NotFound<T>(AccessResult access) => new(Error: ProjectError.NotFound, Refused: access.Refused);

    private static ProjectResult<T> Refusal<T>(DocumentVerdict verdict) =>
        verdict.Reason == "TOO_LARGE"
            ? new(Error: ProjectError.DocumentTooLarge)
            : new(Error: ProjectError.DocumentRefused, Reason: verdict.Reason, Path: verdict.Path);

    private static ProjectResult<SaveResult> FromOutcome(StoreOutcome outcome) => outcome.Status switch
    {
        StoreStatus.Saved => new(new SaveResult(false, outcome.Project!, outcome.Revision)),
        StoreStatus.Unchanged => new(new SaveResult(true, outcome.Project!, null)),
        StoreStatus.Conflict => new(Error: ProjectError.Conflict, LatestRevision: outcome.LatestRevision),
        StoreStatus.Archived => new(Error: ProjectError.Archived),
        _ => new(Error: ProjectError.NotFound),
    };
}
