using BibleOnSite.Helpers;

namespace BibleOnSite.Pages;

public partial class LearningCalendarPage : IWindowsUnitNavSurface
{
    bool IWindowsUnitNavSurface.TryNavigateUnit(int direction) =>
        LearningCalendarDesktopNav.TryNavigateUnit(direction, _viewModel.NextMonthCommand, _viewModel.PrevMonthCommand);
}
