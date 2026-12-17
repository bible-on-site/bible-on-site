using Android.Text;
using Android.Widget;

namespace BibleOnSite.Handlers;

internal static class ReadingJustification
{
    internal static void Apply(TextView view, bool justify, double spacing)
    {
        if (!OperatingSystem.IsAndroidVersionAtLeast(26))
        {
            return;
        }

        // Starting with Android 14 maintenance releases, TextLine's
        // inter-word justification zeroes letter spacing *after* line
        // breaking. Keep the requested spacing and natural RTL alignment
        // on affected versions. At zero the usual justification is safe.
        var useInterWord = justify && (spacing <= 0 || !OperatingSystem.IsAndroidVersionAtLeast(34));
        var mode = useInterWord ? JustificationMode.InterWord : JustificationMode.None;
        // TextView.setJustificationMode discards the current layout even
        // when given the same mode. A font update alone needs no setter.
        if (view.JustificationMode == mode)
        {
            return;
        }
        view.JustificationMode = mode;
    }
}
