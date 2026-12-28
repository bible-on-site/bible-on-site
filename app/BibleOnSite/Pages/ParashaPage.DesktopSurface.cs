using BibleOnSite.Config;
using BibleOnSite.Helpers;

namespace BibleOnSite.Pages;

/// <summary>
/// Windows desktop surface contract for the shared keyboard layer in
/// Platforms/Windows/DesktopWindowChrome (#2766): Alt+Left/Esc peel this
/// page's transient surfaces through the existing reader Back chain, and
/// Ctrl+F opens the parasha search, and PgUp/PgDn plus unclaimed
/// Left/Right arrows step to the previous/next reading unit when no
/// transient surface owns input.
/// </summary>
#pragma warning disable S2333 // partial required: ParashaPage is split across 6 declaration parts.
public partial class ParashaPage : IWindowsDesktopSurface, IWindowsSearchSurface, IWindowsFullscreenSurface,
    IWindowsUnitNavSurface
#pragma warning restore S2333
{
	bool IWindowsDesktopSurface.DismissTopmostSurface() => TryHandleReaderBack();

	bool IWindowsDesktopSurface.FocusInitialElement()
	{
		if (!ChapterSearch.IsSearchOpen)
		{
			return HomeUxPreview.Enabled && Shell.Current?.CurrentPage == this
				&& NormalNavigationBar.NavigationFocusTarget.Focus();
		}
		if (!ChapterSearch.ContainsKeyboardFocus)
		{
			ChapterSearch.FocusInput();
		}
		return true;
	}

	Task IWindowsSearchSurface.OpenDesktopSearchAsync() =>
		ParashaUnitPickerPopup.IsVisible ? Task.CompletedTask : OpenReaderSearchAsync();

	void IWindowsFullscreenSurface.ToggleDesktopFullscreen()
	{
		if (!ChapterSearch.IsSearchOpen && !ParashaUnitPickerPopup.IsVisible)
		{
			_chrome.ToggleFullScreen();
		}
	}

	bool IWindowsUnitNavSurface.TryNavigateUnit(int direction) => DesktopUnitNavigation.TryStep(
		ResolveBackOwner(), _viewModel.LoadNextCommand, _viewModel.LoadPreviousCommand, direction);
}
