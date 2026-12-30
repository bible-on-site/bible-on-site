using BibleOnSite.Helpers;

namespace BibleOnSite.Tests.Helpers;

/// <summary>
/// Windows column-width contract (#2766): the caps keep text lines
/// readable on wide monitors while nested bars stay inside the column.
/// These constants are referenced from XAML via x:Static.
/// </summary>
public class DesktopLayoutTests
{
    [Fact]
    public void Caps_ArePositiveAndOrdered()
    {
        DesktopLayout.ReaderColumnMaxWidth.Should().BeGreaterThan(600);
        DesktopLayout.ReaderColumnMaxWidth.Should().BeLessThanOrEqualTo(DesktopLayout.ContentColumnMaxWidth);
        DesktopLayout.ReaderBarMaxWidth.Should().BeGreaterThan(0);
        DesktopLayout.ReaderSheetMaxWidth.Should().BeGreaterThan(0);
    }

    [Fact]
    public void ReaderBar_FitsInsideReaderColumn()
    {
        // The floating action bar centers under the text column, so it must
        // never be wider than the column itself.
        DesktopLayout.ReaderBarMaxWidth.Should().BeLessThanOrEqualTo(DesktopLayout.ReaderColumnMaxWidth);
        DesktopLayout.ReaderSheetMaxWidth.Should().BeLessThanOrEqualTo(DesktopLayout.ReaderColumnMaxWidth);
    }

    [Fact]
    public void NavPaneBreakpoint_LeavesUsableContentBesideThePane()
    {
        // The flyout is 300 dips wide; locking it must still leave a
        // comfortable content column — below the reader cap and far above
        // the window minimum.
        (DesktopLayout.NavPaneBreakpoint - 300).Should().BeGreaterThanOrEqualTo(600);
        DesktopLayout.NavPaneBreakpoint.Should().BeLessThanOrEqualTo(DesktopLayout.ReaderColumnMaxWidth + 300,
            "the pane must appear before content can reach its maximum width");
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(double.NaN)]
    [InlineData(double.PositiveInfinity)]
    [InlineData(900)]
    [InlineData(1075.9)]
    public void SpreadPlan_BelowComfortableWidth_StaysSinglePane(double width)
    {
        DesktopSpreadPlan.ForWidth(width).IsActive.Should().BeFalse();
    }

    [Fact]
    public void SpreadPlan_AtBreakpoint_KeepsMinimumReaderAndCompanionPanes()
    {
        var plan = DesktopSpreadPlan.ForWidth(DesktopLayout.ReaderSpreadMinWidth);

        plan.IsActive.Should().BeTrue();
        plan.ReaderWidth.Should().BeApproximately(DesktopLayout.ReaderViewportMinWidth, 0.001);
        plan.CompanionWidth.Should().BeApproximately(DesktopLayout.ReaderCompanionMinWidth, 0.001);
        (plan.ReaderWidth + plan.CompanionWidth + plan.Gap).Should().BeApproximately(DesktopLayout.ReaderSpreadMinWidth, 0.001);
    }

    [Fact]
    public void SpreadPlan_WideWindow_CapsCompanionAndLeavesRoomForScripture()
    {
        var plan = DesktopSpreadPlan.ForWidth(1920);

        plan.IsActive.Should().BeTrue();
        plan.CompanionWidth.Should().Be(DesktopLayout.ReaderCompanionMaxWidth);
        plan.ReaderWidth.Should().BeGreaterThan(DesktopLayout.ReaderViewportMinWidth);
        (plan.ReaderWidth + plan.CompanionWidth + plan.Gap).Should().BeApproximately(1920, 0.001);
    }

    [Theory]
    [InlineData(720, 1.0, false)]
    [InlineData(960, 1.25, false)]
    [InlineData(1200, 1.0, true)]
    [InlineData(1200, 1.25, false)]
    [InlineData(1340, 1.25, false)]
    [InlineData(1341, 1.25, true)]
    [InlineData(1475, 1.5, false)]
    [InlineData(1476, 1.5, true)]
    [InlineData(1605, 1.5, true)]
    [InlineData(1606, 1.5, true)]
    [InlineData(1655, 2.0, false)]
    [InlineData(1656, 2.0, true)]
    [InlineData(1920, 1.0, true)]
    [InlineData(1920, 1.25, true)]
    [InlineData(1920, 1.5, true)]
    public void SpreadPlan_ReservesComfortableWidthsAtEachTextScale(double width, double scale, bool active)
    {
        var plan = DesktopSpreadPlan.ForWidth(width, scale);

        if (!active)
        {
            plan.Should().Be(DesktopSpreadPlan.None);
            return;
        }

        plan.IsActive.Should().BeTrue();
        plan.Gap.Should().Be(DesktopLayout.ReaderSpreadGap);
        plan.ReaderWidth.Should().BeGreaterThanOrEqualTo(
            Math.Min(DesktopLayout.ReaderColumnMaxWidth, DesktopLayout.ReaderViewportMinWidth * scale));
        plan.CompanionWidth.Should().BeInRange(
            DesktopLayout.ReaderCompanionMinWidth * scale, DesktopLayout.ReaderCompanionMaxWidth * scale);
        (plan.ReaderWidth + plan.CompanionWidth + plan.Gap).Should().BeApproximately(width, 0.001);
    }

    [Fact]
    public void SpreadPlan_At150PercentBreakpoint_CapsReaderMinimumButScalesCompanion()
    {
        var plan = DesktopSpreadPlan.ForWidth(1476, 1.5);

        plan.IsActive.Should().BeTrue();
        plan.ReaderWidth.Should().Be(920).And.Be(DesktopLayout.ReaderColumnMaxWidth);
        plan.CompanionWidth.Should().Be(540).And.Be(DesktopLayout.ReaderCompanionMinWidth * 1.5);
    }

    [Theory]
    [InlineData(double.NaN)]
    [InlineData(double.NegativeInfinity)]
    [InlineData(double.PositiveInfinity)]
    [InlineData(-1)]
    [InlineData(0)]
    [InlineData(0.75)]
    [InlineData(1.0)]
    public void SpreadPlan_InvalidOrSmallTextScale_UsesDefaultWidths(double scale)
    {
        DesktopSpreadPlan.ForWidth(1200, scale).Should().Be(DesktopSpreadPlan.ForWidth(1200));
    }
}
