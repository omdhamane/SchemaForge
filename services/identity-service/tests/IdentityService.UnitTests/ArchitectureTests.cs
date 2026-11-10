using System.Reflection;

namespace IdentityService.UnitTests;

/// <summary>
/// Clean-architecture rule (Constitution VI.2, research R1): dependencies point inward only,
/// Domain ← Application ← Infrastructure ← Api.
/// </summary>
public sealed class ArchitectureTests
{
    private static readonly string[] Layers = ["Domain", "Application", "Infrastructure", "Api"];

    public static TheoryData<string> LayerNames() => new(Layers);

    [Theory]
    [MemberData(nameof(LayerNames))]
    public void Layer_ReferencesOnlyInnerLayers(string layer)
    {
        var assembly = Assembly.Load($"IdentityService.{layer}");
        var index = Array.IndexOf(Layers, layer);
        var outer = Layers.Skip(index + 1).Select(name => $"IdentityService.{name}").ToHashSet();
        var referenced = assembly.GetReferencedAssemblies().Select(reference => reference.Name!);
        Assert.DoesNotContain(referenced, outer.Contains);
    }

    [Fact]
    public void Domain_ReferencesNoFrameworkPackages()
    {
        var referenced = Assembly.Load("IdentityService.Domain").GetReferencedAssemblies().Select(r => r.Name!);
        Assert.DoesNotContain(referenced, name =>
            name.StartsWith("Microsoft.EntityFrameworkCore", StringComparison.Ordinal)
            || name.StartsWith("Npgsql", StringComparison.Ordinal)
            || name.StartsWith("Microsoft.AspNetCore", StringComparison.Ordinal));
    }
}
