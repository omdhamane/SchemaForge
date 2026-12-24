using System.Security.Cryptography;
using System.Text;
using ProjectService.Application;
using ProjectService.Domain;

namespace ProjectService.UnitTests.Support;

/// <summary>An in-memory <see cref="IProjectRepository"/> with the same owner and revision rules.</summary>
public sealed class InMemoryProjects : IProjectRepository
{
    private readonly Lock _gate = new();
    private readonly List<(OwnerId Owner, ProjectSummary Project, byte[] Hash)> _projects = [];
    private readonly Dictionary<Guid, List<(RevisionSummary Revision, string Document)>> _revisions = [];

    public DateTimeOffset Now { get; set; } = new(2026, 11, 12, 9, 0, 0, TimeSpan.Zero);

    public IReadOnlyList<(RevisionSummary Revision, string Document)> RevisionsOf(Guid projectId) => _revisions[projectId];

    public Task<ProjectSummary?> FindAsync(OwnerId owner, Guid projectId, CancellationToken cancellationToken)
    {
        lock (_gate)
        {
            return Task.FromResult(_projects.Where(p => p.Owner == owner && p.Project.Id == projectId).Select(p => p.Project).FirstOrDefault());
        }
    }

    public Task<IReadOnlyList<ProjectSummary>> ListAsync(OwnerId owner, bool archived, CancellationToken cancellationToken)
    {
        lock (_gate)
        {
            return Task.FromResult<IReadOnlyList<ProjectSummary>>(_projects
                .Where(p => p.Owner == owner && p.Project.Archived == archived)
                .Select(p => p.Project).OrderByDescending(p => p.UpdatedAt).ToList());
        }
    }

    public Task<ProjectSummary> CreateAsync(OwnerId owner, ProjectName name, RevisionKind kind, CheckedDocument document, CancellationToken cancellationToken)
    {
        lock (_gate)
        {
            var project = new ProjectSummary(Guid.CreateVersion7(), name.Value, false, Now, Now, 1);
            _projects.Add((owner, project, document.Hash));
            _revisions[project.Id] = [(new RevisionSummary(1, kind, null, Now, document.SizeBytes), document.Text)];
            return Task.FromResult(project);
        }
    }

    public Task<ProjectSummary?> UpdateAsync(OwnerId owner, Guid projectId, ProjectName? name, bool? archived, CancellationToken cancellationToken)
    {
        lock (_gate)
        {
            var index = _projects.FindIndex(p => p.Owner == owner && p.Project.Id == projectId);
            if (index < 0)
            {
                return Task.FromResult<ProjectSummary?>(null);
            }

            var (o, project, hash) = _projects[index];
            if (name is not null && name.Value != project.Name)
            {
                project = project with { Name = name.Value, UpdatedAt = Now };
            }

            if (archived is { } a)
            {
                project = project with { Archived = a };
            }

            _projects[index] = (o, project, hash);
            return Task.FromResult<ProjectSummary?>(project);
        }
    }

    public async Task<ProjectSummary?> DuplicateAsync(OwnerId owner, Guid projectId, CancellationToken cancellationToken)
    {
        var source = await FindAsync(owner, projectId, cancellationToken);
        if (source is null)
        {
            return null;
        }

        var latest = _revisions[projectId].Single(r => r.Revision.Number == source.LatestRevision).Document;
        var bytes = Encoding.UTF8.GetBytes(latest);
        return await CreateAsync(owner, ProjectName.Parse(source.Name)!.CopyName(), RevisionKind.Duplicate, new CheckedDocument(latest, SHA256.HashData(bytes), bytes.Length), cancellationToken);
    }

    public async Task<string?> GetDocumentAsync(OwnerId owner, Guid projectId, int number, CancellationToken cancellationToken)
    {
        if (await FindAsync(owner, projectId, cancellationToken) is null)
        {
            return null;
        }

        lock (_gate)
        {
            return _revisions[projectId].Where(r => r.Revision.Number == number).Select(r => r.Document).FirstOrDefault();
        }
    }

    public Task<StoreOutcome> TrySaveAsync(OwnerId owner, Guid projectId, int baseRevision, RevisionKind kind, CheckedDocument document, int? restoredFrom, CancellationToken cancellationToken)
    {
        lock (_gate)
        {
            var index = _projects.FindIndex(p => p.Owner == owner && p.Project.Id == projectId);
            if (index < 0)
            {
                return Task.FromResult(new StoreOutcome(StoreStatus.NotFound));
            }

            var (o, project, hash) = _projects[index];
            switch (RevisionRule.Decide(project.Archived, project.LatestRevision, baseRevision, hash.AsSpan().SequenceEqual(document.Hash), restoredFrom is not null))
            {
                case SaveDecision.Archived:
                    return Task.FromResult(new StoreOutcome(StoreStatus.Archived));
                case SaveDecision.Conflict:
                    return Task.FromResult(new StoreOutcome(StoreStatus.Conflict, LatestRevision: project.LatestRevision));
                case SaveDecision.Unchanged:
                    return Task.FromResult(new StoreOutcome(StoreStatus.Unchanged, project));
            }

            var next = RevisionRule.NextNumber(baseRevision);
            var revision = new RevisionSummary(next, kind, restoredFrom, Now, document.SizeBytes);
            project = project with { LatestRevision = next, UpdatedAt = Now };
            _projects[index] = (o, project, document.Hash);
            _revisions[projectId].Add((revision, document.Text));
            return Task.FromResult(new StoreOutcome(StoreStatus.Saved, project, revision));
        }
    }

    public Task<IReadOnlyList<ProjectOverview>> OverviewAsync(OwnerId owner, CancellationToken cancellationToken)
    {
        lock (_gate)
        {
            return Task.FromResult<IReadOnlyList<ProjectOverview>>(_projects
                .Where(p => p.Owner == owner)
                .Select(p => p.Project)
                .OrderByDescending(p => p.UpdatedAt)
                .Select(p =>
                {
                    var revisions = _revisions[p.Id];
                    var latest = revisions.First(r => r.Revision.Number == p.LatestRevision).Document;
                    var (tables, rows) = Counts(latest);
                    return new ProjectOverview(p, revisions.Count, revisions.Sum(r => (long)r.Revision.SizeBytes), tables, rows);
                })
                .ToList());
        }
    }

    public Task<bool> DeleteAsync(OwnerId owner, Guid projectId, CancellationToken cancellationToken)
    {
        lock (_gate)
        {
            var removed = _projects.RemoveAll(p => p.Owner == owner && p.Project.Id == projectId) > 0;
            if (removed)
            {
                _revisions.Remove(projectId);
            }

            return Task.FromResult(removed);
        }
    }

    public bool HasRevisions(Guid projectId)
    {
        lock (_gate)
        {
            return _revisions.ContainsKey(projectId);
        }
    }

    private static (int Tables, int Rows) Counts(string document)
    {
        using var json = System.Text.Json.JsonDocument.Parse(document);
        var root = json.RootElement;
        var tables = root.TryGetProperty("schema", out var schema) && schema.TryGetProperty("tables", out var t) ? t.GetArrayLength() : 0;
        var rows = 0;
        if (root.TryGetProperty("data", out var data) && data.TryGetProperty("tables", out var byTable))
        {
            foreach (var table in byTable.EnumerateObject())
            {
                rows += table.Value.GetProperty("rows").GetArrayLength();
            }
        }

        return (tables, rows);
    }

    public async Task<IReadOnlyList<RevisionSummary>> ListRevisionsAsync(OwnerId owner, Guid projectId, int? before, int limit, CancellationToken cancellationToken)
    {
        if (await FindAsync(owner, projectId, cancellationToken) is null)
        {
            return [];
        }

        lock (_gate)
        {
            return _revisions[projectId].Select(r => r.Revision)
                .Where(r => before is null || r.Number < before)
                .OrderByDescending(r => r.Number).Take(limit).ToList();
        }
    }
}

/// <summary>Accepts any body that starts with '{', refuses "too large" above 1 KB, else INVALID_JSON.</summary>
public sealed class FakeDocumentChecks : IDocumentChecks
{
    public DocumentVerdict Check(ReadOnlySpan<byte> body)
    {
        if (body.Length > 1024)
        {
            return new DocumentVerdict(null, "TOO_LARGE", null);
        }

        if (body.Length == 0 || body[0] != (byte)'{')
        {
            return new DocumentVerdict(null, "INVALID_JSON", null);
        }

        var text = Encoding.UTF8.GetString(body);
        return new DocumentVerdict(new CheckedDocument(text, SHA256.HashData(body), body.Length), null, null);
    }
}
