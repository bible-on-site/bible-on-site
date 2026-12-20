using BibleOnSite.Helpers;

namespace BibleOnSite.Tests.Helpers;

[Collection("Process environment")]
public class ReaderChromeIdleStateTests
{
    [Theory]
    [InlineData(null, false)]
    [InlineData("0", false)]
    [InlineData("1", true)]
    public void PinnedEnvironmentKeepsControlsVisiblePastTheIdleCooldown(string? pin, bool staysVisible)
    {
        var variable = ReaderChromeIdleState.AutomationPinEnvironmentVariable;
        var previous = Environment.GetEnvironmentVariable(variable);
        Environment.SetEnvironmentVariable(variable, pin);
        try
        {
            var state = new ReaderChromeIdleState();
            state.NoteScroll(1000);
            state.Tick(1000 + ReaderChromeIdleState.CooldownMilliseconds, false).Should().Be(staysVisible);
        }
        finally
        {
            Environment.SetEnvironmentVariable(variable, previous);
        }
    }

    [Fact]
    public void InitialEntryStaysVisibleUntilTheFirstDrag()
    {
        var state = new ReaderChromeIdleState();
        state.Tick(100_000, false).Should().BeTrue();
        state.DragEnded(100_001);
        state.Tick(200_000, false).Should().BeTrue();
        state.HasInteracted.Should().BeFalse();
    }

    [Fact]
    public void LongDragsKeepBothBarsVisibleAndStartTheCooldownAtRelease()
    {
        var state = new ReaderChromeIdleState();
        state.DragStarted(100);
        state.Tick(10_000, false).Should().BeTrue();
        state.IsDragging.Should().BeTrue();
        state.DragEnded(10_000);
        state.Tick(10_000 + ReaderChromeIdleState.CooldownMilliseconds - 1, false).Should().BeTrue();
        state.Tick(10_000 + ReaderChromeIdleState.CooldownMilliseconds, false).Should().BeFalse();
    }

    [Fact]
    public void AnyNewDragImmediatelyRevealsHiddenBars()
    {
        var state = new ReaderChromeIdleState();
        state.DragStarted(0);
        state.DragEnded(100);
        state.Tick(3000, false).Should().BeFalse();
        state.DragStarted(4000);
        state.IsVisible.Should().BeTrue();
        state.Tick(9000, false).Should().BeTrue();
    }

    [Fact]
    public void OpenToolsSelectionAndPlaybackHoldVisibilityAndRenewTheCooldown()
    {
        var state = new ReaderChromeIdleState();
        state.NoteScroll(0);
        state.Tick(3000, false).Should().BeFalse();
        state.Tick(5000, true).Should().BeTrue();
        state.Tick(6000, true).Should().BeTrue();
        state.Tick(6001, false).Should().BeTrue();
        state.Tick(6000 + ReaderChromeIdleState.CooldownMilliseconds, false).Should().BeFalse();
    }

    [Fact]
    public void ScrollActivityRenewsTheIdleDeadlineWithoutDependingOnDirection()
    {
        var state = new ReaderChromeIdleState();
        state.NoteScroll(0);
        state.NoteScroll(1500);
        state.Tick(2000, false).Should().BeTrue();
        state.Tick(1500 + ReaderChromeIdleState.CooldownMilliseconds, false).Should().BeFalse();
    }

    [Theory]
    [InlineData(-20, -20, 500, true, false)] // Start with a native top inset
    [InlineData(-45, -20, 500, true, false)] // Overscrolling at the start
    [InlineData(200, -20, 500, false, false)]
    [InlineData(499.75, -20, 500, false, true)] // Fractional native offset at the end
    [InlineData(525, -20, 500, false, true)] // Overscrolling at the end
    [InlineData(0, 0, -120, true, true)] // A short reading fits between both bars
    [InlineData(30, 0, 0, true, true)] // A short reading can still rubber-band
    public void OnlyBarsOverlappingReadingContentHideWhenIdle(
        double offset, double start, double end, bool toolbarVisible, bool dockVisible)
    {
        var state = new ReaderChromeIdleState();
        var edges = ReaderScrollEdges.FromOffsets(offset, start, end);
        state.DragStarted(0);
        state.GetVisibility(edges).Should().Be((true, true));

        state.DragEnded(100);
        state.Tick(100 + ReaderChromeIdleState.CooldownMilliseconds, false);
        state.GetVisibility(edges).Should().Be((toolbarVisible, dockVisible));

        state.Tick(3000, true);
        state.GetVisibility(edges).Should().Be((true, true));
    }

    [Theory]
    [InlineData(double.NaN, 0, 100)]
    [InlineData(0, double.NegativeInfinity, 100)]
    [InlineData(0, 0, double.PositiveInfinity)]
    public void AnUnmeasuredReaderKeepsBothBarsVisible(double offset, double start, double end)
    {
        var state = new ReaderChromeIdleState();
        state.NoteScroll(0);
        state.Tick(3000, false);

        var edges = ReaderScrollEdges.FromOffsets(offset, start, end);
        edges.Should().BeNull();
        state.GetVisibility(edges).Should().Be((true, true));
    }

    [Fact]
    public void ReturningToThePageResetsToTheInitialVisibleState()
    {
        var state = new ReaderChromeIdleState();
        state.DragStarted(0);
        state.DragEnded(10);
        state.Tick(5000, false);
        state.Reset();
        state.IsVisible.Should().BeTrue();
        state.IsDragging.Should().BeFalse();
        state.HasInteracted.Should().BeFalse();
        state.Tick(100_000, false).Should().BeTrue();
    }
}
