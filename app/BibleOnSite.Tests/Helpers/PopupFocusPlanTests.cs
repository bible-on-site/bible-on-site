using BibleOnSite.Helpers;

namespace BibleOnSite.Tests.Helpers;

/// <summary>
/// Modal popup focus contract (#2766): capture once per open session, keep
/// entering only until focus arrives by any path, restore unless focus has
/// legitimately moved outside the closing popup.
/// </summary>
public class PopupFocusPlanTests
{
    [Fact]
    public void Capture_FirstOpenSession_IsTaken()
    {
        PopupFocusPlan.ShouldCaptureRestoreTarget(hasRestoreTarget: false).Should().BeTrue();
    }

    [Fact]
    public void Capture_ReShowWhileStillOpen_IsNotTakenAgain()
    {
        // The capture from the first Show is still live, and focus is inside
        // the popup by now — re-capturing would target a dying element.
        PopupFocusPlan.ShouldCaptureRestoreTarget(hasRestoreTarget: true).Should().BeFalse();
    }

    [Fact]
    public void FocusEntry_OpenWithoutFocusInside_KeepsTrying()
    {
        PopupFocusPlan.ShouldAttemptFocusEntry(popupVisible: true, focusWithinPopup: false).Should().BeTrue();
    }

    [Fact]
    public void FocusEntry_FocusAlreadyInside_Stops()
    {
        // Arrival by any path counts — a user Tab or click into the popup
        // must never be yanked back to the first element by the retry loop.
        PopupFocusPlan.ShouldAttemptFocusEntry(popupVisible: true, focusWithinPopup: true).Should().BeFalse();
    }

    [Fact]
    public void FocusEntry_PopupClosedMidRetry_Stops()
    {
        PopupFocusPlan.ShouldAttemptFocusEntry(popupVisible: false, focusWithinPopup: false).Should().BeFalse();
    }

    [Fact]
    public void Restore_FocusStillInsidePopup_IsRestored()
    {
        PopupFocusPlan.ShouldRestoreFocus(hasRestoreTarget: true, PopupFocusLocation.Inside).Should().BeTrue();
    }

    [Fact]
    public void Restore_FocusLost_IsRestored()
    {
        // Collapse races can already have dropped focus — the keyboard user
        // would otherwise land nowhere.
        PopupFocusPlan.ShouldRestoreFocus(hasRestoreTarget: true, PopupFocusLocation.Lost).Should().BeTrue();
    }

    [Fact]
    public void Restore_FocusOutsidePopup_IsLeftAlone()
    {
        // A surface legitimately owning focus (search over the picker, a
        // programmatic hand-off) is never yanked back to the trigger.
        PopupFocusPlan.ShouldRestoreFocus(hasRestoreTarget: true, PopupFocusLocation.Outside).Should().BeFalse();
    }

    [Fact]
    public void Restore_WithoutCapturedTarget_NeverHappens()
    {
        foreach (var location in new[] { PopupFocusLocation.Inside, PopupFocusLocation.Outside, PopupFocusLocation.Lost })
        {
            PopupFocusPlan.ShouldRestoreFocus(hasRestoreTarget: false, location).Should().BeFalse();
        }
    }
}
