namespace BibleOnSite.Helpers;

/// <summary>Where keyboard focus sits relative to an open modal surface.</summary>
public enum PopupFocusLocation
{
    /// <summary>Focus is on an element inside the popup's own tree.</summary>
    Inside,

    /// <summary>Focus is on a live element outside the popup.</summary>
    Outside,

    /// <summary>No element reports keyboard focus at all.</summary>
    Lost,
}

/// <summary>
/// Pure decision logic for the Windows modal-popup focus contract (#2766),
/// kept platform-free so the matrix is unit-testable. The platform driver
/// (Platforms/Windows/PopupFocusScope) supplies the live focus readings.
///
/// Contract: opening a modal popup captures the focused element as the
/// restore target exactly once per open session and moves focus into the
/// popup; closing restores it unless focus has legitimately moved on.
/// </summary>
public static class PopupFocusPlan
{
    /// <summary>
    /// Capture the current focus as the restore target only when the open
    /// session has none. A Show() that re-enters while the popup is already
    /// open must not re-capture: by then focus is inside the popup itself,
    /// and restoring to a dying element would be worse than useless.
    /// </summary>
    public static bool ShouldCaptureRestoreTarget(bool hasRestoreTarget) => !hasRestoreTarget;

    /// <summary>
    /// The focus-entry retry loop keeps trying while the popup is open and
    /// focus is still outside it — but stops the moment focus arrives by any
    /// path (user Tab/click or a successful attempt), so the loop never
    /// yanks focus back to the first element after the user has chosen one.
    /// </summary>
    public static bool ShouldAttemptFocusEntry(bool popupVisible, bool focusWithinPopup) =>
        popupVisible && !focusWithinPopup;

    /// <summary>
    /// Closing restores the captured target whenever focus is inside the
    /// closing popup or has been lost entirely — both would otherwise strand
    /// the keyboard user in collapsed or dead content. Focus that is already
    /// outside the popup legitimately belongs elsewhere (a search surface
    /// opened over the picker, a programmatic hand-off) and is never yanked.
    /// </summary>
    public static bool ShouldRestoreFocus(bool hasRestoreTarget, PopupFocusLocation location) =>
        hasRestoreTarget && location != PopupFocusLocation.Outside;
}
