using System.Reflection;
using ProjectService.Application;
using ProjectService.Domain;

namespace ProjectService.UnitTests.Authorization;

/// <summary>T049 (FR-040, IV.2): the owner comes only from a verified subject.</summary>
public sealed class OwnerIdTests
{
    [Fact]
    public void Owner_IsBuiltFromAVerifiedSubject()
    {
        var id = Guid.CreateVersion7();
        var owner = OwnerId.FromVerifiedSubject(id.ToString())!.Value;
        Assert.Equal(id, owner.Value);
        Assert.Equal(id.ToString(), owner.ToString());
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("not-a-guid")]
    [InlineData("00000000-0000-0000-0000-000000000000")]
    public void InvalidSubjects_GiveNoOwner(string? subject)
    {
        Assert.Null(OwnerId.FromVerifiedSubject(subject));
    }

    [Fact]
    public void Owner_HasNoPublicConstructorTakingAValue()
    {
        var constructors = typeof(OwnerId).GetConstructors(BindingFlags.Public | BindingFlags.Instance);
        Assert.All(constructors, c => Assert.Empty(c.GetParameters()));
    }
}

/// <summary>T049: every repository method is scoped to an owner.</summary>
public sealed class RepositoryContractTests
{
    [Fact]
    public void EveryProjectRepositoryMethod_TakesAnOwnerId()
    {
        var methods = typeof(IProjectRepository).GetMethods();
        Assert.NotEmpty(methods);
        Assert.All(methods, method =>
            Assert.Contains(method.GetParameters(), parameter => parameter.ParameterType == typeof(OwnerId)));
    }
}

/// <summary>T049: unknown, malformed and other owners' projects are indistinguishable.</summary>
public sealed class ProjectAccessTests
{
    private static readonly OwnerId Ana = OwnerId.FromVerifiedSubject(Guid.CreateVersion7().ToString())!.Value;
    private static readonly OwnerId Ben = OwnerId.FromVerifiedSubject(Guid.CreateVersion7().ToString())!.Value;
    private static readonly ProjectSummary AnasProject =
        new(Guid.CreateVersion7(), "Shop", false, DateTimeOffset.UnixEpoch, DateTimeOffset.UnixEpoch, 1);

    private sealed class OneProject : IProjectRepository
    {
        public Task<ProjectSummary?> FindAsync(OwnerId owner, Guid projectId, CancellationToken cancellationToken) =>
            Task.FromResult(owner == Ana && projectId == AnasProject.Id ? AnasProject : null);

        public Task<IReadOnlyList<ProjectSummary>> ListAsync(OwnerId owner, bool archived, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<ProjectSummary>>(owner == Ana && !archived ? [AnasProject] : []);
    }

    private readonly ProjectAccess _access = new(new OneProject());

    [Fact]
    public async Task TheOwner_FindsTheProject()
    {
        var result = await _access.FindAsync(Ana, AnasProject.Id.ToString(), CancellationToken.None);
        Assert.True(result.Found);
        Assert.Same(AnasProject, result.Project);
        Assert.False(result.Refused);
    }

    [Fact]
    public async Task AnotherOwner_AndAnUnknownId_GetTheSameNotFound()
    {
        var other = await _access.FindAsync(Ben, AnasProject.Id.ToString(), CancellationToken.None);
        var unknown = await _access.FindAsync(Ana, Guid.CreateVersion7().ToString(), CancellationToken.None);
        Assert.False(other.Found);
        Assert.Equal(other, unknown);
        // Both are logged as refused access; the response is the same "not found".
        Assert.True(other.Refused);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("../etc")]
    [InlineData("not-a-guid")]
    public async Task MalformedIds_AreNotFound(string? raw)
    {
        var result = await _access.FindAsync(Ana, raw, CancellationToken.None);
        Assert.Same(AccessResult.NotFound, result);
    }
}
