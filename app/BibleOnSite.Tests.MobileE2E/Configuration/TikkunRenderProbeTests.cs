using Xunit;

namespace BibleOnSite.Tests.MobileE2E.Configuration;

[Trait("Category", "Unit")]
public sealed class TikkunRenderProbeTests
{
    [Theory]
    [InlineData("trv:7;tmh:1", 7, true)]
    [InlineData("trv:12;tmh:0", 12, false)]
    [InlineData("prefix trv:3;tmh:1 suffix", 3, true)]
    public void ParseRenderProbe_ReadsTheVersionAndMarkVisibility(string raw, int version, bool marksHidden)
    {
        var probe = PerekReselectScrollTests.ParseRenderProbe(raw);

        Assert.True(probe.HasValue);
        Assert.Equal(version, probe.GetValueOrDefault().Version);
        Assert.Equal(marksHidden, probe.GetValueOrDefault().MarksHidden);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("tsy:1042")]
    [InlineData("trv:4")]
    [InlineData("trv:x;tmh:1")]
    public void ParseRenderProbe_RejectsMissingOrMalformedProbes(string? raw) =>
        Assert.Null(PerekReselectScrollTests.ParseRenderProbe(raw));
}
