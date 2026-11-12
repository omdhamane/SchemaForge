using System.Text;
using ProjectService.Infrastructure.Documents;

namespace ProjectService.UnitTests.Documents;

/// <summary>T054: each stage and normalization row of contracts/document-checks.md.</summary>
public sealed class DocumentCheckerTests
{
    private static readonly DocumentChecker Checker = new();

    private const string Minimal = """
        {"dialect":"postgresql","formatVersion":1,"layout":{"tables":{},"viewport":{"x":0,"y":0,"zoomPercent":100}},"schema":{"foreignKeys":[],"tables":[]}}
        """;

    private static DocumentCheckResult Check(string text) => Checker.Check(Encoding.UTF8.GetBytes(text));

    [Fact]
    public void AMinimalModel_IsAccepted_AndHashed()
    {
        var result = Check(Minimal);
        Assert.True(result.Ok, $"{result.Reason} {result.Path}");
        Assert.Equal(32, result.Accepted!.Hash.Length);
        Assert.Equal(Encoding.UTF8.GetByteCount(Minimal), result.Accepted.SizeBytes);
    }

    [Fact]
    public void AboveTenMegabytes_IsTooLarge()
    {
        Assert.Equal(DocumentReason.TooLarge, Checker.Check(new byte[DocumentChecker.MaxBytes + 1]).Reason);
    }

    [Fact]
    public void OneLeadingBom_IsRemoved()
    {
        var bytes = new byte[] { 0xEF, 0xBB, 0xBF }.Concat(Encoding.UTF8.GetBytes(Minimal)).ToArray();
        var result = Checker.Check(bytes);
        Assert.True(result.Ok);
        Assert.Equal(Minimal, result.Accepted!.Text);
    }

    [Fact]
    public void InvalidUtf8_IsRefused()
    {
        Assert.Equal(DocumentReason.InvalidUtf8, Checker.Check([0x7B, 0xC3, 0x28, 0x7D]).Reason);
    }

    [Theory]
    [InlineData("{ not json")]
    [InlineData("{\"formatVersion\": NaN}")]
    [InlineData("{\"formatVersion\": 1,}")]
    [InlineData("{\"formatVersion\": 1 /* c */}")]
    public void InvalidJson_IsRefused(string text) => Assert.Equal(DocumentReason.InvalidJson, Check(text).Reason);

    [Fact]
    public void NestingDeeperThan256_IsInvalidJson()
    {
        var deep = new string('[', 300) + new string(']', 300);
        Assert.Equal(DocumentReason.InvalidJson, Check(deep).Reason);
    }

    [Theory]
    [InlineData("{\"formatVersion\":1,\"x\":\"\\ud800\"}")]
    [InlineData("{\"formatVersion\":1,\"\\udc00\":1}")]
    public void LoneSurrogates_AreInvalidUnicode(string text) => Assert.Equal(DocumentReason.InvalidUnicode, Check(text).Reason);

    [Theory]
    [InlineData("[]")]
    [InlineData("1")]
    [InlineData("null")]
    [InlineData("{\"dialect\":\"postgresql\"}")]
    [InlineData("{\"__proto__\":{\"formatVersion\":1}}")]
    public void WithoutAnOwnFormatVersion_IsNotAModel(string text) => Assert.Equal(DocumentReason.NotAModel, Check(text).Reason);

    [Theory]
    [InlineData("true")]
    [InlineData("2")]
    [InlineData("\"1\"")]
    [InlineData("0.5")]
    public void OtherFormatVersions_AreUnsupported(string value) =>
        Assert.Equal(DocumentReason.UnsupportedFormatVersion, Check($"{{\"formatVersion\":{value}}}").Reason);

    [Fact]
    public void FormatVersionOnePointZero_IsVersionOne()
    {
        Assert.True(Check(Minimal.Replace("\"formatVersion\":1", "\"formatVersion\":1.0", StringComparison.Ordinal)).Ok);
    }

    [Fact]
    public void ARepeatedKey_LastOneWins()
    {
        var text = Minimal.Replace("\"dialect\":\"postgresql\"", "\"dialect\":\"mysql\",\"dialect\":\"postgresql\"", StringComparison.Ordinal);
        Assert.True(Check(text).Ok);
        var wrong = Minimal.Replace("\"dialect\":\"postgresql\"", "\"dialect\":\"postgresql\",\"dialect\":\"mysql\"", StringComparison.Ordinal);
        Assert.Equal(DocumentReason.SchemaViolation, Check(wrong).Reason);
    }

    [Fact]
    public void DangerousKeys_AreDroppedAtEveryDepth()
    {
        var text = Minimal.Replace("\"schema\":{", "\"__proto__\":{\"a\":1},\"schema\":{\"constructor\":1,\"prototype\":2,", StringComparison.Ordinal);
        Assert.True(Check(text).Ok);
    }

    [Fact]
    public void HugeNumbers_FailTheStructureCheck()
    {
        var text = Minimal.Replace("\"zoomPercent\":100", "\"zoomPercent\":1e400", StringComparison.Ordinal);
        Assert.Equal(DocumentReason.SchemaViolation, Check(text).Reason);
    }

    [Fact]
    public void ASchemaViolation_HasAJsonPointer()
    {
        var result = Check(Minimal.Replace("\"dialect\":\"postgresql\"", "\"dialect\":\"oracle\"", StringComparison.Ordinal));
        Assert.Equal(DocumentReason.SchemaViolation, result.Reason);
        Assert.StartsWith("/", result.Path, StringComparison.Ordinal);
    }

    [Fact]
    public void EverySchemaPattern_HasTheSupportedShape()
    {
        var patterns = DocumentChecker.SourcePatterns();
        Assert.NotEmpty(patterns);
        Assert.All(patterns, p =>
        {
            Assert.StartsWith("^", p, StringComparison.Ordinal);
            Assert.EndsWith("$", p, StringComparison.Ordinal);
        });
    }
}
