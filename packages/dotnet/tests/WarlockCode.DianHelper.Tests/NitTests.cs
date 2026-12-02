using System.Text.Json;
using WarlockCode.DianHelper.Nit;
using Xunit;

namespace WarlockCode.DianHelper.Tests;

public class NitTests
{
    public static IEnumerable<object[]> NitCases()
    {
        using var cases = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "nit-cases.json")));
        foreach (var entry in cases.RootElement.EnumerateArray())
            yield return new object[] { entry.GetRawText() };
    }

    [Theory]
    [MemberData(nameof(NitCases))]
    public void ValidatesSharedContract(string json)
    {
        using var document = JsonDocument.Parse(json);
        var entry = document.RootElement;
        var dv = entry.GetProperty("dv");
        var expected = entry.GetProperty("expectedDv");
        var result = NitHelper.ValidateNit(entry.GetProperty("nit").GetString()!,
            dv.ValueKind == JsonValueKind.Null ? null : dv.GetInt32());
        Assert.Equal(entry.GetProperty("valid").GetBoolean(), result.IsValid);
        Assert.Equal(expected.ValueKind == JsonValueKind.Null ? null : expected.GetInt32(), result.ExpectedDv);
        Assert.Equal(entry.GetProperty("clean").GetString(), result.CleanNit);
        Assert.Equal(entry.GetProperty("error").GetString(), result.ErrorCode);
    }

    [Fact]
    public void PreservesLeadingZeros() =>
        Assert.Equal("000.123-8", NitHelper.NormalizeNit("000123", NitFormat.ThousandsFormatted));
}
