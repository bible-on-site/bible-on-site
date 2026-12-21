using BibleOnSite.Helpers;
using FluentAssertions;

namespace BibleOnSite.Tests.Helpers;

public class PerekIllustrationSwipeGestureTests
{
    [Fact]
    public void RightToLeftHorizontalSwipeAdvancesInHebrewReadingOrder()
    {
        var swipe = new PerekIllustrationSwipeGesture();
        swipe.Begin(850, 600, 10);

        swipe.Move(820, 600);

        swipe.IsHorizontal.Should().BeTrue();
        swipe.End(180, 30).Should().Be(1);
    }

    [Fact]
    public void LeftToRightHorizontalSwipeReturnsInHebrewReadingOrder()
    {
        var swipe = new PerekIllustrationSwipeGesture();
        swipe.Begin(500, 600, 10);

        swipe.Move(530, 604);

        swipe.IsHorizontal.Should().BeTrue();
        swipe.End(950, 30).Should().Be(-1);
    }

    [Fact]
    public void VerticalGesturesAreNotConsumedAsGallerySwipes()
    {
        var swipe = new PerekIllustrationSwipeGesture();
        swipe.Begin(500, 800, 10);

        swipe.Move(500, 770);
        swipe.Move(500, 420);

        swipe.IsHorizontal.Should().BeFalse();
        swipe.End(500, 30).Should().BeNull();
    }

    [Fact]
    public void TheFirstDominantAxisLocksTheGesture()
    {
        var swipe = new PerekIllustrationSwipeGesture();
        swipe.Begin(500, 600, 10);

        swipe.Move(500, 620);
        swipe.Move(900, 620);

        swipe.IsHorizontal.Should().BeFalse();
        swipe.End(900, 30).Should().BeNull();
    }

    [Fact]
    public void VerticalJitterInsideTheTouchSlopDoesNotStealAHorizontalSwipe()
    {
        var swipe = new PerekIllustrationSwipeGesture();
        swipe.Begin(500, 600, 20);

        swipe.Move(500, 612);
        swipe.Move(520, 612);

        swipe.IsHorizontal.Should().BeTrue();
        swipe.End(220, 30).Should().Be(1);
    }

    [Fact]
    public void HorizontalMovementBelowTheStepThresholdDoesNotChangeImages()
    {
        var swipe = new PerekIllustrationSwipeGesture();
        swipe.Begin(500, 600, 4);

        swipe.Move(520, 600);

        swipe.End(520, 30).Should().BeNull();
    }

    [Fact]
    public void CancelClearsTheAxisDecision()
    {
        var swipe = new PerekIllustrationSwipeGesture();
        swipe.Begin(500, 600, 4);
        swipe.Move(520, 600);

        swipe.Cancel();

        swipe.IsHorizontal.Should().BeFalse();
    }
    [Fact]
    public void UndecidedMovesAreConsumedOnlyUntilTheVerticalAxisWins()
    {
        var swipe = new PerekIllustrationSwipeGesture();
        swipe.Begin(500, 600, 10);

        swipe.ShouldConsumeMove.Should().BeTrue();
        swipe.Move(500, 620);

        swipe.ShouldConsumeMove.Should().BeFalse();
    }

    [Fact]
    public void HorizontalMovesRemainConsumedAfterTheHorizontalAxisWins()
    {
        var swipe = new PerekIllustrationSwipeGesture();
        swipe.Begin(500, 600, 10);

        swipe.Move(520, 600);

        swipe.ShouldConsumeMove.Should().BeTrue();
    }

}
