using BibleOnSite.Helpers;
using Microsoft.Maui.Controls;

namespace BibleOnSite.Tests.Helpers;

/// <summary>
/// PgUp/PgDn and Left/Right unit stepping shared by the four readers (#2766):
/// a transient surface that owns Back also owns unit stepping, and a command
/// that cannot run (corpus edge) leaves the key unhandled.
/// </summary>
public class DesktopUnitNavigationTests
{
    [Theory]
    [InlineData(true, 1)]
    [InlineData(false, -1)]
    public void DirectionForHorizontalArrow_RtlHebrewReadingFlow(bool isLeftArrow, int expected)
    {
        DesktopUnitNavigation.DirectionForHorizontalArrow(isLeftArrow).Should().Be(expected,
            "Hebrew reading advances leftwards: Left is the next unit and Right is the previous unit, "
            + "matching the reader fan arrows and the calendar chevrons");
    }

    [Fact]
    public void TryStep_SurfaceOwnsInput_NeverSteps()
    {
        var stepped = false;
        var next = new Command(() => stepped = true);

        foreach (var owner in Enum.GetValues<ReaderBackSurface>().Where(s => s != ReaderBackSurface.None))
        {
            DesktopUnitNavigation.TryStep(owner, next, next, 1).Should().BeFalse(
                $"{owner} owns input — PgDn must not navigate the unit out from under it");
        }

        stepped.Should().BeFalse();
    }

    [Fact]
    public void TryStep_ClearSurface_NextRunsOnPositiveDirection()
    {
        var nextRan = false;
        var previousRan = false;

        DesktopUnitNavigation.TryStep(ReaderBackSurface.None,
            new Command(() => nextRan = true), new Command(() => previousRan = true), 1)
            .Should().BeTrue();

        nextRan.Should().BeTrue();
        previousRan.Should().BeFalse();
    }

    [Fact]
    public void TryStep_ClearSurface_PreviousRunsOnNegativeDirection()
    {
        var nextRan = false;
        var previousRan = false;

        DesktopUnitNavigation.TryStep(ReaderBackSurface.None,
            new Command(() => nextRan = true), new Command(() => previousRan = true), -1)
            .Should().BeTrue();

        previousRan.Should().BeTrue();
        nextRan.Should().BeFalse();
    }

    [Fact]
    public void TryStep_CommandCannotRun_LeavesKeyUnhandled()
    {
        // At the corpus edge CanGoToNext/Previous is false — the press stays
        // unhandled so nothing pretends a step happened.
        var next = new Command(() => { }, () => false);

        DesktopUnitNavigation.TryStep(ReaderBackSurface.None, next, next, 1)
            .Should().BeFalse();
    }

    [Fact]
    public void TryStep_NullCommand_LeavesKeyUnhandled()
    {
        DesktopUnitNavigation.TryStep(ReaderBackSurface.None, null, null, 1)
            .Should().BeFalse();
    }
}

/// <summary>
/// Physical-wheel accumulation for reader-unit overflow (#2766): small
/// high-resolution deltas form one deliberate detent, while scrollable
/// content, fixed reader chrome, horizontal input and modifier chords keep
/// ownership of the wheel.
/// </summary>
public class DesktopWheelUnitAccumulatorTests
{
    [Fact]
    public void Feed_ZeroWheelDelta_NeverSteps()
    {
        new DesktopWheelUnitAccumulator()
            .Feed(0, isHorizontal: false, hasModifier: false, inputOverflowsEdge: true)
            .Should().BeNull();
    }

    [Fact]
    public void Feed_WheelDownReachesOneDetent_ReturnsNext()
    {
        var accumulator = new DesktopWheelUnitAccumulator();

        accumulator.Feed(-60, isHorizontal: false, hasModifier: false, inputOverflowsEdge: true)
            .Should().BeNull("a high-resolution wheel reports partial detents");
        accumulator.Feed(-60, isHorizontal: false, hasModifier: false, inputOverflowsEdge: true)
            .Should().Be(1, "wheel towards the user completes one next-unit detent");
    }

    [Fact]
    public void Feed_WheelUpReachesOneDetent_ReturnsPrevious()
    {
        var accumulator = new DesktopWheelUnitAccumulator();

        accumulator.Feed(DesktopWheelUnitAccumulator.NotchDelta,
                isHorizontal: false, hasModifier: false, inputOverflowsEdge: true)
            .Should().Be(-1, "wheel away from the user steps to the previous unit");
    }

    [Fact]
    public void Feed_NonOverflowInput_ResetsPartialAccumulation()
    {
        var accumulator = new DesktopWheelUnitAccumulator();

        accumulator.Feed(-60, isHorizontal: false, hasModifier: false, inputOverflowsEdge: true)
            .Should().BeNull();
        accumulator.Feed(-120, isHorizontal: false, hasModifier: false, inputOverflowsEdge: false)
            .Should().BeNull("input owned by ordinary scrolling or fixed chrome never accumulates");
        accumulator.Feed(-60, isHorizontal: false, hasModifier: false, inputOverflowsEdge: true)
            .Should().BeNull("the surface-owned gesture must not leave half a unit step behind");
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(false, true)]
    public void Feed_HorizontalOrModifiedWheel_NeverSteps(bool isHorizontal, bool hasModifier)
    {
        var accumulator = new DesktopWheelUnitAccumulator();

        accumulator.Feed(-DesktopWheelUnitAccumulator.NotchDelta,
                isHorizontal, hasModifier, inputOverflowsEdge: true)
            .Should().BeNull();
    }

    [Fact]
    public void Feed_DirectionChange_StartsANewAccumulation()
    {
        var accumulator = new DesktopWheelUnitAccumulator();

        accumulator.Feed(-60, isHorizontal: false, hasModifier: false, inputOverflowsEdge: true)
            .Should().BeNull();
        accumulator.Feed(60, isHorizontal: false, hasModifier: false, inputOverflowsEdge: true)
            .Should().BeNull();
        accumulator.Feed(60, isHorizontal: false, hasModifier: false, inputOverflowsEdge: true)
            .Should().Be(-1, "only the rotation after the reversal forms the detent");
    }

    [Fact]
    public void Feed_PartialRotationBeyondADetent_CarriesIntoTheNextStep()
    {
        var accumulator = new DesktopWheelUnitAccumulator();

        accumulator.Feed(-100, isHorizontal: false, hasModifier: false, inputOverflowsEdge: true)
            .Should().BeNull();
        accumulator.Feed(-100, isHorizontal: false, hasModifier: false, inputOverflowsEdge: true)
            .Should().Be(1);
        accumulator.Feed(-30, isHorizontal: false, hasModifier: false, inputOverflowsEdge: true)
            .Should().BeNull();
        accumulator.Feed(-10, isHorizontal: false, hasModifier: false, inputOverflowsEdge: true)
            .Should().Be(1, "the remainder from the first step plus the later rotation completes another detent");
    }
}
