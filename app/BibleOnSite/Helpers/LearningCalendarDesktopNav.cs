using System.Windows.Input;

namespace BibleOnSite.Helpers;

internal static class LearningCalendarDesktopNav
{
    public static bool TryNavigateUnit(int direction, ICommand next, ICommand previous)
    {
        var command = direction switch
        {
            > 0 => next,
            < 0 => previous,
            _ => null
        };

        if (command?.CanExecute(null) != true)
        {
            return false;
        }

        command.Execute(null);
        return true;
    }
}
