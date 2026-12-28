namespace BibleOnSite.Helpers;

/// <summary>
/// Attaches a pan recognizer only while its owning surface really pans.
/// WinUI gesture routing still consults a recognizer whose handler later
/// declines the gesture, so inactive recognizers must leave the hit-test
/// chain rather than merely no-op (#4328).
/// </summary>
internal static class PanRecognizerAttachment
{
    internal static bool IsAttached(View owner, PanGestureRecognizer recognizer) =>
        owner.GestureRecognizers.Contains(recognizer);

    internal static void SetActive(View owner, PanGestureRecognizer recognizer, bool active)
    {
        if (active)
        {
            if (!IsAttached(owner, recognizer))
            {
                owner.GestureRecognizers.Insert(0, recognizer);
            }
            return;
        }

        owner.GestureRecognizers.Remove(recognizer);
    }
}
