using Microsoft.Maui.Controls;

namespace BibleOnSite.Helpers;

/// <summary>
/// What the shared Windows desktop input layer (keyboard shortcuts and
/// mouse back-button in Platforms/Windows/DesktopWindowChrome) needs from
/// the currently displayed page. Implemented by the reader pages (#2766).
/// </summary>
public interface IWindowsDesktopSurface
{
    /// <summary>
    /// Dismisses the page's topmost transient surface (picker, fan menu,
    /// fullscreen, options menu, search, pasuk selection). Returns true
    /// when something was actually dismissed, false when the key press
    /// should continue up the chain (in-app navigation).
    /// </summary>
    bool DismissTopmostSurface();

    /// <summary>
    /// Moves keyboard focus to the page's sensible entry point after
    /// arriving at the page. Returns true when the page owns the focus
    /// hand-off (for example an open search surface); false lets the window
    /// chrome use its navigation row as the keyboard entry point (#3923).
    /// </summary>
    bool FocusInitialElement();
}

/// <summary>
/// Optional extension for pages that own a desktop search surface, invoked
/// for Ctrl+F (#2766).
/// </summary>
public interface IWindowsSearchSurface
{
    /// <summary>Opens (or re-focuses) the page's search surface.</summary>
    Task OpenDesktopSearchAsync();
}

/// <summary>
/// Simple inline desktop filter behavior shared by catalogue pages: Ctrl+F
/// focuses the input when the page exposes it, while Esc in the focused input
/// clears a non-empty query first and otherwise leaves the field — never
/// navigation (#2766).
/// </summary>
internal static class DesktopSearchInput
{
    /// <summary>Focuses <paramref name="input"/> when the current page state exposes it.</summary>
    internal static Task OpenAsync(InputView input, bool isAvailable)
    {
        if (isAvailable)
        {
            input.Focus();
        }
        return Task.CompletedTask;
    }

    /// <summary>Applies the desktop two-step Escape behavior to a focused filter input.</summary>
    internal static bool Dismiss(InputView input)
    {
        if (!input.IsFocused)
        {
            return false;
        }
        if (input.Text is { Length: > 0 })
        {
            input.Text = string.Empty;
        }
        else
        {
            input.Unfocus();
        }
        return true;
    }

    /// <summary>Whether the filter already owns the page's initial focus hand-off.</summary>
    internal static bool HasInitialFocus(InputView input) => input.IsFocused;
}

/// <summary>
/// Optional extension for reader pages with the in-app fullscreen reading
/// presentation, toggled by F11 (#2766). Esc/Back still exit it through
/// <see cref="IWindowsDesktopSurface.DismissTopmostSurface"/>.
/// </summary>
public interface IWindowsFullscreenSurface
{
    /// <summary>Enters or leaves the reader's fullscreen presentation.</summary>
    void ToggleDesktopFullscreen();
}

/// <summary>
/// Optional extension for reader pages that can step one reading unit
/// (perek / parasha unit / masora unit) from the keyboard (#2766). PgUp/PgDn
/// and unclaimed Left/Right arrows ride this surface; a control that owns
/// focus still handles those keys itself, so the accelerator only reaches
/// here when they are free.
/// </summary>
public interface IWindowsUnitNavSurface
{
    /// <summary>
    /// Steps one unit in <paramref name="direction"/> (-1 previous, +1 next).
    /// Returns false — leaving the key unhandled — while a transient surface
    /// (picker, fan, search, selection, fullscreen chrome) owns input or the
    /// edge of the corpus is reached.
    /// </summary>
    bool TryNavigateUnit(int direction);
}

/// <summary>What the Back key/accelerator/mouse-back should do.</summary>
public enum DesktopBackRoute
{
    /// <summary>The press was fully consumed inside the current page.</summary>
    Consume,
    /// <summary>Close the open shell flyout instead of navigating.</summary>
    CloseFlyout,
    /// <summary>Navigate back within the app.</summary>
    NavigateBack,
}

/// <summary>
/// Pure decision logic for the shared Windows keyboard layer, kept
/// platform-free so the precedence order is unit-testable (#2766).
/// Precedence for both Esc and Back: open flyout → page's topmost surface
/// → (Back only) in-app navigation → consume (never exit the app from a
/// key press; the exit confirmation lives behind the real title-bar Back
/// and window close buttons).
/// </summary>
public static class DesktopInputPlan
{
    /// <summary>
    /// Decides where a Back press (Alt+Left or the mouse X1 button) goes.
    /// </summary>
    /// <param name="flyoutOpen">The shell flyout is currently presented.</param>
    /// <param name="surfaceDismissed">The current page dismissed a
    /// surface via <see cref="IWindowsDesktopSurface.DismissTopmostSurface"/>.</param>
    /// <param name="hasInAppHistory">The Shell navigation stack holds more
    /// than the root page.</param>
    public static DesktopBackRoute EvaluateBack(bool flyoutOpen, bool surfaceDismissed, bool hasInAppHistory)
        => flyoutOpen
            ? DesktopBackRoute.CloseFlyout
            : surfaceDismissed
                ? DesktopBackRoute.Consume
                : hasInAppHistory ? DesktopBackRoute.NavigateBack : DesktopBackRoute.Consume;

    /// <summary>
    /// Whether the visible Windows title-bar Back has real work. At a root
    /// page it stays disabled — except while the transient navigation overlay
    /// is open, when the same Back pipeline peels that overlay first (#3923).
    /// </summary>
    public static bool IsBackActionAvailable(bool flyoutOpen, bool hasInAppHistory) =>
        flyoutOpen || hasInAppHistory;

    /// <summary>
    /// Decides where an Escape press goes. Escape never navigates and
    /// never exits: it only peels the topmost transient layer.
    /// </summary>
    /// <returns>True when the press was handled (flyout closed or a page
    /// surface dismissed); false to leave the key unhandled.</returns>
    public static bool EvaluateEscape(bool flyoutOpen, bool surfaceDismissed)
        => flyoutOpen || surfaceDismissed;
}

/// <summary>
/// Pure gating for keyboard unit stepping shared by the readers (#2766):
/// a transient surface that owns Back also owns unit stepping, and a
/// command that cannot run (corpus edge) leaves the key unhandled.
/// </summary>
public static class DesktopUnitNavigation
{
    /// <summary>
    /// Maps a horizontal arrow to the Hebrew reading flow: the next unit
    /// lies leftwards (+1) and the previous unit rightwards (-1). This is
    /// the same directional meaning as the reader fan's next/previous
    /// document arrows and the calendar's next/previous chevrons.
    /// </summary>
    public static int DirectionForHorizontalArrow(bool isLeftArrow) => isLeftArrow ? 1 : -1;

    /// <summary>
    /// Executes <paramref name="next"/> for a positive direction or
    /// <paramref name="previous"/> otherwise. Returns false when
    /// <paramref name="backOwner"/> is any surface other than
    /// <see cref="ReaderBackSurface.None"/> — stepping never rips a
    /// reading unit out from under a picker, menu, search or selection —
    /// or when the chosen command cannot run, so the key press stays
    /// unhandled.
    /// </summary>
    public static bool TryStep(ReaderBackSurface backOwner,
        System.Windows.Input.ICommand? next, System.Windows.Input.ICommand? previous, int direction)
    {
        var command = direction > 0 ? next : previous;
        if (!CanStep(backOwner, command))
        {
            return false;
        }

        command!.Execute(null);
        return true;
    }

    internal static bool CanStep(ReaderBackSurface backOwner, System.Windows.Input.ICommand? command) =>
        backOwner == ReaderBackSurface.None && command?.CanExecute(null) == true;
}

/// <summary>
/// Accumulates physical mouse-wheel deltas into deliberate reader-unit steps
/// (#2766). High-resolution wheels report several small deltas per detent, so
/// one unit changes only after a full <c>WHEEL_DELTA</c> (120) accumulated in
/// one direction. While the scrollable pane under the pointer can still move
/// in that direction — or the pointer rests on fixed reader chrome outside
/// every pane — the wheel belongs to ordinary surface input and the
/// accumulator resets; only overflow at a reading pane's edge becomes
/// previous/next-unit navigation. Horizontal wheel input and modified wheel
/// chords are never repurposed.
/// </summary>
public sealed class DesktopWheelUnitAccumulator
{
    /// <summary>The platform-defined wheel delta for one detent.</summary>
    public static int NotchDelta => 120;

    private int _pendingDelta;

    /// <summary>
    /// Feeds one vertical wheel event. Returns -1 for previous (wheel away
    /// from the user) or +1 for next (wheel towards the user) once a full
    /// detent accumulates; otherwise null. Input that does not overflow a
    /// reading edge — a pane that can still scroll, or fixed reader chrome
    /// outside every pane — horizontal wheel, modifier chord or direction
    /// change starts a new accumulation.
    /// </summary>
    public int? Feed(int wheelDelta, bool isHorizontal, bool hasModifier, bool inputOverflowsEdge)
    {
        if (wheelDelta == 0)
        {
            return null;
        }
        if (isHorizontal || hasModifier || !inputOverflowsEdge)
        {
            Reset();
            return null;
        }
        if (Math.Sign(wheelDelta) != Math.Sign(_pendingDelta))
        {
            _pendingDelta = 0;
        }

        _pendingDelta += wheelDelta;
        var magnitude = Math.Abs(_pendingDelta);
        if (magnitude < NotchDelta)
        {
            return null;
        }

        var direction = _pendingDelta < 0 ? 1 : -1;
        // Keep the partial rotation past the consumed detent. A single event
        // larger than one detent still steps once: executing several async
        // reader navigations from one input message would collapse them into
        // an unpredictable jump rather than deliberate paging.
        _pendingDelta = Math.Sign(_pendingDelta) * (magnitude % NotchDelta);
        return direction;
    }

    /// <summary>Drops every partial detent (for example after native scrolling owned the wheel).</summary>
    public void Reset() => _pendingDelta = 0;
}
