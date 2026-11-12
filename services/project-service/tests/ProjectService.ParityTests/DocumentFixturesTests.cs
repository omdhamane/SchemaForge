using System.Text.Json;
using ProjectService.Infrastructure.Documents;

namespace ProjectService.ParityTests;

/// <summary>
/// T054 (FR-026, research R11, contracts/document-checks.md): project-service accepts and refuses
/// the shared fixtures exactly as the editor and the schema engine do. The fixtures are read from
/// packages/contracts directly, with the expected stage from document-reasons.json.
/// </summary>
public sealed class DocumentFixturesTests
{
    private static readonly string Root = Path.Combine(RepoRoot(), "packages", "contracts", "fixtures", "canonical-schema", "v1");
    private static readonly DocumentChecker Checker = new();

    private static string RepoRoot()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            if (File.Exists(Path.Combine(dir.FullName, "compose.yaml")))
            {
                return dir.FullName;
            }
        }

        throw new InvalidOperationException("Repository root not found.");
    }

    public static TheoryData<string> AcceptedFixtures()
    {
        var data = new TheoryData<string>();
        foreach (var folder in new[] { "valid", "semantic", "reader", "perf" })
        {
            foreach (var file in Directory.EnumerateFiles(Path.Combine(Root, folder), "*.json")
                .Where(f => !f.EndsWith(".expected.json", StringComparison.Ordinal))
                .Order(StringComparer.Ordinal))
            {
                data.Add($"{folder}/{Path.GetFileName(file)}");
            }
        }

        return data;
    }

    public static TheoryData<string, string> RefusedFixtures()
    {
        using var reasons = JsonDocument.Parse(File.ReadAllText(Path.Combine(Root, "document-reasons.json")));
        var data = new TheoryData<string, string>();
        foreach (var entry in reasons.RootElement.GetProperty("reasons").EnumerateObject())
        {
            data.Add(entry.Name, entry.Value.GetString()!);
        }

        return data;
    }

    [Theory]
    [MemberData(nameof(AcceptedFixtures))]
    public void AcceptedFixture_IsAccepted(string fixture)
    {
        var result = Checker.Check(File.ReadAllBytes(Path.Combine(Root, fixture)));
        Assert.True(result.Ok, $"{fixture} was refused: {result.Reason} at {result.Path}");
    }

    [Theory]
    [MemberData(nameof(RefusedFixtures))]
    public void RefusedFixture_IsRefusedAtTheExpectedStage(string fixture, string reason)
    {
        var result = Checker.Check(File.ReadAllBytes(Path.Combine(Root, fixture)));
        Assert.False(result.Ok, $"{fixture} was accepted");
        Assert.Equal(reason, Code(result.Reason!.Value));
    }

    [Fact]
    public void EveryInvalidAndRefusedFile_HasAnExpectedStage()
    {
        using var reasons = JsonDocument.Parse(File.ReadAllText(Path.Combine(Root, "document-reasons.json")));
        var listed = reasons.RootElement.GetProperty("reasons").EnumerateObject().Select(e => e.Name).ToHashSet(StringComparer.Ordinal);
        var files = new[] { "invalid-structure", "refused" }
            .SelectMany(folder => Directory.EnumerateFiles(Path.Combine(Root, folder)).Select(f => $"{folder}/{Path.GetFileName(f)}"));
        Assert.All(files, file => Assert.Contains(file, listed));
    }

    [Theory]
    [MemberData(nameof(AcceptedFixtures))]
    public void ValidFixtures_AreStoredByteForByte(string fixture)
    {
        if (!fixture.StartsWith("valid/", StringComparison.Ordinal))
        {
            return;
        }

        var bytes = File.ReadAllBytes(Path.Combine(Root, fixture));
        var accepted = Checker.Check(bytes).Accepted!;
        Assert.Equal(bytes, System.Text.Encoding.UTF8.GetBytes(accepted.Text));
        Assert.Equal(bytes.Length, accepted.SizeBytes);
    }

    private static string Code(DocumentReason reason) => reason switch
    {
        DocumentReason.InvalidUtf8 => "INVALID_UTF8",
        DocumentReason.InvalidJson => "INVALID_JSON",
        DocumentReason.InvalidUnicode => "INVALID_UNICODE",
        DocumentReason.NotAModel => "NOT_A_MODEL",
        DocumentReason.UnsupportedFormatVersion => "UNSUPPORTED_FORMAT_VERSION",
        DocumentReason.SchemaViolation => "SCHEMA_VIOLATION",
        _ => "TOO_LARGE",
    };
}
