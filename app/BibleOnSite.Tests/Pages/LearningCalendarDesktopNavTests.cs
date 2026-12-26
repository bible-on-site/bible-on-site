using System.Windows.Input;
using BibleOnSite.Helpers;
using Moq;

namespace BibleOnSite.Tests.Pages;

public class LearningCalendarDesktopNavTests
{
    [Theory]
    [InlineData(1)]
    [InlineData(-1)]
    public void TryNavigateUnit_ExecutesOnlyTheSelectedCommand(int direction)
    {
        var selected = new Mock<ICommand>(MockBehavior.Strict);
        var other = new Mock<ICommand>(MockBehavior.Strict);
        selected.Setup(command => command.CanExecute(null)).Returns(true);
        selected.Setup(command => command.Execute(null));

        Assert.True(LearningCalendarDesktopNav.TryNavigateUnit(direction,
            direction > 0 ? selected.Object : other.Object,
            direction < 0 ? selected.Object : other.Object));
        selected.Verify(command => command.CanExecute(null), Times.Once);
        selected.Verify(command => command.Execute(null), Times.Once);
    }

    [Theory]
    [InlineData(1)]
    [InlineData(-1)]
    public void TryNavigateUnit_DoesNotStepPastABoundary(int direction)
    {
        var unavailable = new Mock<ICommand>(MockBehavior.Strict);
        var other = new Mock<ICommand>(MockBehavior.Strict);
        unavailable.Setup(command => command.CanExecute(null)).Returns(false);

        Assert.False(LearningCalendarDesktopNav.TryNavigateUnit(direction,
            direction > 0 ? unavailable.Object : other.Object,
            direction < 0 ? unavailable.Object : other.Object));
        unavailable.Verify(command => command.CanExecute(null), Times.Once);
    }

    [Fact]
    public void TryNavigateUnit_ZeroDoesNotCheckEitherCommand()
    {
        var command = new Mock<ICommand>(MockBehavior.Strict);

        Assert.False(LearningCalendarDesktopNav.TryNavigateUnit(0, command.Object, command.Object));
    }
}
