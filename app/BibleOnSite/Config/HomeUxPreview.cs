namespace BibleOnSite.Config;

/// <summary>Build-time selection of the home screen and its reader navigation.</summary>
public static class HomeUxPreview
{
#if BIBLEONSITE_UNIT_TESTS
    // Compiled only in the host test harness; native builds have no runtime override.
    internal static bool? TestEnabled { get; set; }
#endif
    public static bool Enabled =>
#if BIBLEONSITE_UNIT_TESTS
        TestEnabled ??
#endif
#if HOME_NAVIGATION
        true;
#else
        false;
#endif
}
