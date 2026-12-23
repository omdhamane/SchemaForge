using System.Text;
using ProjectService.Application;
using ProjectService.Domain;
using ProjectService.UnitTests.Support;

namespace ProjectService.UnitTests.Application;

/// <summary>
/// The project use cases against an in-memory repository (FR-011 – FR-031, contracts/api.md §4):
/// the order of checks, conflicts, unchanged saves, restore and paging. The real database is
/// covered by the integration tests.
/// </summary>
public sealed class ProjectsServiceTests
{
    private static readonly OwnerId Ana = OwnerId.FromVerifiedSubject(Guid.CreateVersion7().ToString())!.Value;
    private static readonly OwnerId Ben = OwnerId.FromVerifiedSubject(Guid.CreateVersion7().ToString())!.Value;
    private static readonly CancellationToken None = CancellationToken.None;

    private readonly InMemoryProjects _store = new();
    private readonly ProjectsService _service;

    public ProjectsServiceTests() => _service = new ProjectsService(_store, new FakeDocumentChecks());

    private static ReadOnlyMemory<byte> Doc(string marker = "a") => Encoding.UTF8.GetBytes($"{{\"m\":\"{marker}\"}}");

    private async Task<ProjectSummary> Create(string name = "Shop", OwnerId? owner = null) =>
        (await _service.CreateAsync(owner ?? Ana, name, "create", Doc(), None)).Value!;

    [Fact]
    public async Task Create_ValidatesKindNameAndDocument()
    {
        Assert.Equal(ProjectError.Invalid, (await _service.CreateAsync(Ana, "Shop", "manual", Doc(), None)).Error);
        Assert.Equal(ProjectError.NameInvalid, (await _service.CreateAsync(Ana, "  ", "create", Doc(), None)).Error);
        var refused = await _service.CreateAsync(Ana, "Shop", "import", Encoding.UTF8.GetBytes("nope"), None);
        Assert.Equal((ProjectError.DocumentRefused, "INVALID_JSON"), (refused.Error!.Value, refused.Reason));
        Assert.Equal(ProjectError.DocumentTooLarge, (await _service.CreateAsync(Ana, "Shop", "create", new byte[2000], None)).Error);
        var created = await _service.CreateAsync(Ana, " Shop ", "import", Doc(), None);
        Assert.Equal("Shop", created.Value!.Name);
        Assert.Equal(RevisionKind.Import, _store.RevisionsOf(created.Value.Id)[0].Revision.Kind);
    }

    [Fact]
    public async Task List_ShowsOnlyTheOwnersProjects()
    {
        var mine = await Create();
        await Create("Other", Ben);
        Assert.Equal([mine.Id], (await _service.ListAsync(Ana, archived: false, None)).Select(p => p.Id));
        Assert.Empty(await _service.ListAsync(Ana, archived: true, None));
    }

    [Fact]
    public async Task AnotherOwnersProject_IsNotFoundAndMarkedRefused_ForEveryOperation()
    {
        var id = (await Create()).Id.ToString();
        var results = new object[]
        {
            await _service.GetAsync(Ben, id, None),
            await _service.UpdateAsync(Ben, id, "Taken", true, null, None),
            await _service.DuplicateAsync(Ben, id, None),
            await _service.GetDocumentAsync(Ben, id, 1, None),
            await _service.SaveAsync(Ben, id, 1, "manual", Doc("b"), None),
            await _service.RestoreAsync(Ben, id, 1, 1, None),
            await _service.ListRevisionsAsync(Ben, id, null, None),
        };
        Assert.All(results, result =>
        {
            dynamic r = result;
            Assert.Equal(ProjectError.NotFound, (ProjectError?)r.Error);
            Assert.True((bool)r.Refused);
        });
        Assert.Equal(1, (await _service.GetAsync(Ana, id, None)).Value!.LatestRevision);
    }

    [Fact]
    public async Task MalformedIds_AreNotFoundWithoutBeingMarked()
    {
        var result = await _service.GetAsync(Ana, "../x", None);
        Assert.Equal(ProjectError.NotFound, result.Error);
        Assert.False(result.Refused);
    }

    [Fact]
    public async Task Update_RenamesAndArchives()
    {
        var project = await Create();
        _store.Now = _store.Now.AddMinutes(5);
        var renamed = await _service.UpdateAsync(Ana, project.Id.ToString(), " Store ", true, null, None);
        Assert.Equal("Store", renamed.Value!.Name);
        Assert.True(renamed.Value.UpdatedAt > project.UpdatedAt);
        Assert.Equal(1, renamed.Value.LatestRevision);
        Assert.Equal(ProjectError.NameInvalid, (await _service.UpdateAsync(Ana, project.Id.ToString(), "", true, null, None)).Error);
        var archived = await _service.UpdateAsync(Ana, project.Id.ToString(), null, false, true, None);
        Assert.True(archived.Value!.Archived);
    }

    [Fact]
    public async Task Duplicate_CopiesTheLatestDocument()
    {
        var project = await Create();
        await _service.SaveAsync(Ana, project.Id.ToString(), 1, "manual", Doc("second"), None);
        var copy = (await _service.DuplicateAsync(Ana, project.Id.ToString(), None)).Value!;
        Assert.Equal("Shop (copy)", copy.Name);
        var revision = Assert.Single(_store.RevisionsOf(copy.Id));
        Assert.Equal(RevisionKind.Duplicate, revision.Revision.Kind);
        Assert.Contains("second", revision.Document, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Save_StoresTheNextRevision_RefusesStaleBases_AndSkipsIdenticalContent()
    {
        var id = (await Create()).Id.ToString();
        var saved = await _service.SaveAsync(Ana, id, 1, "autosave", Doc("b"), None);
        Assert.False(saved.Value!.Unchanged);
        Assert.Equal(2, saved.Value.Revision!.Number);
        Assert.Equal(RevisionKind.Autosave, saved.Value.Revision.Kind);

        var stale = await _service.SaveAsync(Ana, id, 1, "manual", Doc("c"), None);
        Assert.Equal((ProjectError.Conflict, 2), (stale.Error!.Value, stale.LatestRevision!.Value));

        var same = await _service.SaveAsync(Ana, id, 2, "manual", Doc("b"), None);
        Assert.True(same.Value!.Unchanged);
        Assert.Null(same.Value.Revision);
        Assert.Equal(2, _store.RevisionsOf(Guid.Parse(id)).Count);
    }

    [Theory]
    [InlineData("other", 1)]
    [InlineData("manual", 0)]
    [InlineData(null, 1)]
    public async Task Save_ValidatesKindAndBase(string? kind, int baseRevision)
    {
        var id = (await Create()).Id.ToString();
        Assert.Equal(ProjectError.Invalid, (await _service.SaveAsync(Ana, id, baseRevision, kind, Doc("b"), None)).Error);
    }

    [Fact]
    public async Task Save_OnAnArchivedProject_IsRefusedBeforeTheDocumentIsChecked()
    {
        var id = (await Create()).Id.ToString();
        await _service.UpdateAsync(Ana, id, null, false, true, None);
        Assert.Equal(ProjectError.Archived, (await _service.SaveAsync(Ana, id, 1, "manual", Encoding.UTF8.GetBytes("bad"), None)).Error);
        Assert.Equal(ProjectError.Archived, (await _service.RestoreAsync(Ana, id, 1, 1, None)).Error);
    }

    [Fact]
    public async Task Save_RefusesBadDocuments()
    {
        var id = (await Create()).Id.ToString();
        Assert.Equal(ProjectError.DocumentRefused, (await _service.SaveAsync(Ana, id, 1, "manual", Encoding.UTF8.GetBytes("bad"), None)).Error);
        Assert.Equal(ProjectError.DocumentTooLarge, (await _service.SaveAsync(Ana, id, 1, "manual", new byte[2000], None)).Error);
    }

    [Fact]
    public async Task Restore_AddsARevisionWithTheOldContent_EvenWhenIdentical()
    {
        var id = (await Create()).Id.ToString();
        await _service.SaveAsync(Ana, id, 1, "manual", Doc("b"), None);
        var restored = await _service.RestoreAsync(Ana, id, 1, 2, None);
        Assert.Equal(3, restored.Value!.Revision!.Number);
        Assert.Equal(RevisionKind.Restore, restored.Value.Revision.Kind);
        Assert.Equal(1, restored.Value.Revision.RestoredFrom);
        Assert.Equal(4, (await _service.RestoreAsync(Ana, id, 3, 3, None)).Value!.Revision!.Number);
        Assert.Equal(ProjectError.RevisionNotFound, (await _service.RestoreAsync(Ana, id, 9, 4, None)).Error);
        Assert.Equal(ProjectError.Conflict, (await _service.RestoreAsync(Ana, id, 1, 2, None)).Error);
    }

    [Fact]
    public async Task Documents_AreReturnedPerRevision()
    {
        var id = (await Create()).Id.ToString();
        Assert.Contains("\"a\"", (await _service.GetDocumentAsync(Ana, id, 1, None)).Value!, StringComparison.Ordinal);
        Assert.Equal(ProjectError.RevisionNotFound, (await _service.GetDocumentAsync(Ana, id, 2, None)).Error);
        Assert.Equal(ProjectError.RevisionNotFound, (await _service.GetDocumentAsync(Ana, id, 0, None)).Error);
    }

    [Fact]
    public async Task Revisions_ArePagedFiftyAtATime_NewestFirst()
    {
        var id = (await Create()).Id.ToString();
        for (var n = 1; n < 60; n++)
        {
            await _service.SaveAsync(Ana, id, n, "autosave", Doc($"v{n}"), None);
        }

        var first = (await _service.ListRevisionsAsync(Ana, id, null, None)).Value!;
        Assert.Equal(50, first.Revisions.Count);
        Assert.Equal(60, first.Revisions[0].Number);
        Assert.Equal(11, first.NextBefore);
        var second = (await _service.ListRevisionsAsync(Ana, id, first.NextBefore, None)).Value!;
        Assert.Equal(10, second.Revisions.Count);
        Assert.Equal(1, second.Revisions[^1].Number);
        Assert.Null(second.NextBefore);
    }

    [Fact]
    public async Task Delete_RemovesTheOwnersProjectAndItsRevisionsOnly()
    {
        var mine = await Create();
        await _service.SaveAsync(Ana, mine.Id.ToString(), 1, "manual", Doc("b"), None);
        var theirs = await Create("Other", Ben);

        // Another owner's, an unknown and a malformed ID: the same 404, nothing deleted.
        var refused = await _service.DeleteAsync(Ben, mine.Id.ToString(), None);
        Assert.Equal((ProjectError.NotFound, true), (refused.Error!.Value, refused.Refused));
        Assert.Equal(ProjectError.NotFound, (await _service.DeleteAsync(Ana, Guid.CreateVersion7().ToString(), None)).Error);
        Assert.Equal(ProjectError.NotFound, (await _service.DeleteAsync(Ana, "nope", None)).Error);
        Assert.True((await _service.GetAsync(Ana, mine.Id.ToString(), None)).Ok);

        Assert.True((await _service.DeleteAsync(Ana, mine.Id.ToString(), None)).Ok);
        Assert.Equal(ProjectError.NotFound, (await _service.GetAsync(Ana, mine.Id.ToString(), None)).Error);
        Assert.False(_store.HasRevisions(mine.Id));
        Assert.True((await _service.GetAsync(Ben, theirs.Id.ToString(), None)).Ok);
        Assert.Equal(ProjectError.NotFound, (await _service.DeleteAsync(Ana, mine.Id.ToString(), None)).Error);
    }

    [Fact]
    public async Task Overview_CountsRevisionsSizeTablesAndRowsOfTheOwnersProjects()
    {
        const string model = """{"schema":{"tables":[{},{}]},"data":{"tables":{"a":{"rows":[{},{}]},"b":{"rows":[{}]}}}}""";
        var mine = (await _service.CreateAsync(Ana, "Shop", "create", Encoding.UTF8.GetBytes(model), None)).Value!;
        await _service.UpdateAsync(Ana, mine.Id.ToString(), null, false, archived: true, None);
        await Create("Other", Ben);

        var overview = Assert.Single(await _service.OverviewAsync(Ana, None));
        Assert.Equal(mine.Id, overview.Project.Id);
        Assert.True(overview.Project.Archived);
        Assert.Equal((1, model.Length, 2, 3), (overview.Revisions, (int)overview.StorageBytes, overview.Tables, overview.Rows));
    }
}
