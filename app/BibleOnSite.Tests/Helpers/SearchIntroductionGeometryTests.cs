using BibleOnSite.Helpers;

namespace BibleOnSite.Tests.Helpers;

public class SearchIntroductionGeometryTests
{
    private const double NavigationWidth = 360;
    private const double TitleMargin = 8;
    private const double ToolbarWidth = 360;

    [Fact]
    public void FirstFrame_UsesTheCenterSlotWithoutTheFormerOvershoot()
    {
        const double edgeChrome = 96;
        var centerSlot = NavigationWidth - edgeChrome - TitleMargin;

        var frame = SearchIntroductionGeometry.Compute(
            NavigationWidth, edgeChrome, TitleMargin, ToolbarWidth, progress: 0);

        frame.Should().NotBeNull();
        frame!.WidthRequest.Should().Be(centerSlot,
            "the prompt starts inside the title slot rather than at the old 106% width");
        frame.Opacity.Should().Be(0, "the introduction still fades in from transparent");
    }

    [Theory]
    [InlineData(0)]
    [InlineData(0.18)]
    [InlineData(0.6)]
    [InlineData(0.8)]
    [InlineData(1)]
    public void TransitionFrames_NeverExceedTheLiveCenterSlot(double progress)
    {
        const double edgeChrome = 134;
        var centerSlot = NavigationWidth - edgeChrome - TitleMargin;

        var frame = SearchIntroductionGeometry.Compute(
            NavigationWidth, edgeChrome, TitleMargin, ToolbarWidth, progress);

        frame.Should().NotBeNull();
        frame!.WidthRequest.Should().BeGreaterThan(0);
        frame.WidthRequest.Should().BeLessThanOrEqualTo(centerSlot,
            "every animation frame must leave the Back capsule and trailing chrome uncovered");
    }

    [Fact]
    public void WiderBackChrome_UsesTheNarrowerSlotOnTheNextMeasurement()
    {
        const double hiddenBackChrome = 92;
        const double shownBackChrome = 134;
        const double progress = 0.8;
        var narrowerSlot = NavigationWidth - shownBackChrome - TitleMargin;

        var beforePreferenceApply = SearchIntroductionGeometry.Compute(
            NavigationWidth, hiddenBackChrome, TitleMargin, ToolbarWidth, progress);
        var afterPreferenceApply = SearchIntroductionGeometry.Compute(
            NavigationWidth, shownBackChrome, TitleMargin, ToolbarWidth, progress);

        beforePreferenceApply.Should().NotBeNull();
        afterPreferenceApply.Should().NotBeNull();
        afterPreferenceApply!.WidthRequest.Should().BeLessThan(beforePreferenceApply!.WidthRequest,
            "showing the Back capsule consumes center-slot width");
        afterPreferenceApply.WidthRequest.Should().BeLessThanOrEqualTo(narrowerSlot,
            "the frame after the preference change is measured against the live capsule, not the stale first frame");
    }

    [Theory]
    [InlineData(0, 96, 360)]
    [InlineData(-1, 96, 360)]
    [InlineData(360, 96, 0)]
    [InlineData(360, 96, -1)]
    [InlineData(100, 96, 360)]
    [InlineData(360, 360, 360)]
    public void UnmeasurableOrExhaustedSlots_HideThePrompt(
        double navigationWidth, double edgeChrome, double toolbarWidth)
    {
        var frame = SearchIntroductionGeometry.Compute(
            navigationWidth, edgeChrome, TitleMargin, toolbarWidth, progress: 0.5);

        frame.Should().BeNull(
            "a frame that cannot fit the center slot must stay transparent instead of covering chrome");
    }

    [Fact]
    public void AnimationContract_FadesInThenContractsAway()
    {
        var revealed = SearchIntroductionGeometry.Compute(
            NavigationWidth, 96, TitleMargin, ToolbarWidth, progress: 0.18);
        var finished = SearchIntroductionGeometry.Compute(
            NavigationWidth, 96, TitleMargin, ToolbarWidth, progress: 1);

        revealed.Should().NotBeNull();
        revealed!.Opacity.Should().Be(1);
        revealed.Scale.Should().Be(1);
        revealed.TextOpacity.Should().Be(1);

        finished.Should().NotBeNull();
        finished!.Opacity.Should().Be(0);
        finished.TextOpacity.Should().Be(0);
        finished.TextScale.Should().Be(0.8);
    }
}
