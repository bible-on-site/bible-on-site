using System.Text.RegularExpressions;

namespace BibleOnSite.Helpers;

/// <summary>
/// Returns the currently visible reading unit to its start, including any
/// header that scrolls with the text. The host carousel is virtualized, so
/// the realized scroll surface is resolved by the current unit's identity.
/// Shared by the על הפרק, פרשה על הפרק and מסורה readers (#2573).
/// </summary>
public static class ReaderScrollTop
{
    /// <summary>
    /// Recitation follow scroll (#3728): brings the row carrying the spoken
    /// verse into view with the least motion needed —
    /// <see cref="ScrollToPosition.MakeVisible"/> is a no-op while the row is
    /// already on screen. Returns false when the surface is not realized yet
    /// (mid-swipe recycling, still loading) so the call stays a no-op instead
    /// of scrolling a stale list.
    /// </summary>
    public static bool ScrollToItem(CollectionView? list, object? item)
    {
        if (list is null || item is null || !list.IsVisible || list.Handler is null || list.Height <= 0)
        {
            return false;
        }
        list.ScrollTo(item, position: ScrollToPosition.MakeVisible, animate: AnimateScroll());
        return true;
    }

    /// <summary>Scrolls an explicitly owned top-level list, independent of its binding context.</summary>
    public static bool ScrollListToStart(CollectionView list)
    {
        if (!list.IsVisible || list.Handler is null || list.Height <= 0 ||
            list.ItemsSource?.Cast<object>().Any() != true)
        {
            return false;
        }
        list.ScrollTo(0, position: ScrollToPosition.Start, animate: AnimateScroll());
        return true;
    }

    /// <summary>
    /// Scrolls the vertical reading surface realized for
    /// <paramref name="currentUnit"/> inside <paramref name="root"/> back to its
    /// beginning. Returns true when the active surface was found and the scroll
    /// issued; false when no surface is realized for the unit (mid-swipe
    /// recycling, a still-loading item), in which case the tap is a no-op
    /// instead of scrolling a stale or off-screen list.
    /// </summary>
    public static bool ScrollCurrentUnitToStart(VisualElement root, object? currentUnit)
    {
        if (currentUnit is null)
        {
            return false;
        }
        var animate = AnimateScroll();
        foreach (var element in root.GetVisualTreeDescendants().OfType<VisualElement>())
        {
            // A realized item's scroll surfaces inherit the unit instance as
            // their BindingContext; a neighbour's surfaces keep pointing at its
            // own unit, and a recycled view rebound to a different unit stops
            // matching before it can be scrolled.
            if (!ReferenceEquals(element.BindingContext, currentUnit) ||
                !element.IsVisible || element.Handler is null || element.Height <= 0)
            {
                continue;
            }
            if (element is CollectionView list)
            {
                if (list.Header is not null)
                {
                    return ScrollCollectionToHeader(list);
                }
                list.ScrollTo(0, position: ScrollToPosition.Start, animate: animate);
                return true;
            }
            if (element is ScrollView scrollView)
            {
                _ = scrollView.ScrollToAsync(0, 0, animate);
                _ = ConfirmScrollLandedAsync(scrollView, currentUnit, animate);
                return true;
            }
        }
        return false;
    }

    private static bool ScrollCollectionToHeader(CollectionView list)
    {
        // MAUI's item index zero is the first verse. The platform's scroll
        // origin includes the header, reading time and dedications above it.
#if ANDROID
        if (list.Handler?.PlatformView is AndroidX.RecyclerView.Widget.RecyclerView recycler &&
            recycler.GetLayoutManager() is AndroidX.RecyclerView.Widget.LinearLayoutManager layout)
        {
            if (recycler.CanScrollVertically(-1))
            {
                recycler.StopScroll();
                layout.ScrollToPositionWithOffset(0, 0);
            }
            return true;
        }
#elif IOS || MACCATALYST
        if (SearchMatchLanding.GetNativeReaderCollection(list) is { } collection)
        {
#if IOS
            if (OperatingSystem.IsIOSVersionAtLeast(17, 4))
            {
                collection.StopScrollingAndZooming();
            }

            // An animated offset can be interrupted while the self-sizing
            // collection realizes its header. Land at the native origin now,
            // then honor any offset or inset correction made by that layout.
            collection.LayoutIfNeeded();
            SetAppleCollectionToTop(collection);
            collection.LayoutIfNeeded();
            if (Math.Abs(collection.ContentOffset.Y + collection.AdjustedContentInset.Top) > 0.5)
            {
                SetAppleCollectionToTop(collection);
            }
#else
            var top = -collection.AdjustedContentInset.Top;
            if (Math.Abs(collection.ContentOffset.Y - top) > 0.5)
            {
                collection.SetContentOffset(new CoreGraphics.CGPoint(collection.ContentOffset.X, top), AnimateScroll());
            }
#endif
            return true;
        }
#elif WINDOWS
        if (list.Handler?.PlatformView is Microsoft.UI.Xaml.DependencyObject nativeList &&
            ReaderCarousel.FindNativeDescendant<Microsoft.UI.Xaml.Controls.ScrollViewer>(nativeList) is { } scrollViewer)
        {
            return scrollViewer.VerticalOffset <= 0.5 ||
                scrollViewer.ChangeView(null, 0, null, disableAnimation: !AnimateScroll());
        }
#else
        _ = list;
#endif
        return false;
    }

#if IOS
    private static void SetAppleCollectionToTop(UIKit.UICollectionView collection) =>
        collection.SetContentOffset(
            new CoreGraphics.CGPoint(collection.ContentOffset.X, -collection.AdjustedContentInset.Top),
            animated: false);
#endif

    /// <summary>
    /// Re-issues the jump until the view reports its start, in a bounded
    /// window. On Android a still-running platform scroller (fling, edge
    /// bounce) can reclaim the position right after an instant scrollTo, so
    /// the request is verified against <see cref="ScrollView.ScrollY"/>
    /// instead of assumed to have landed.
    /// </summary>
    internal static async Task ConfirmScrollLandedAsync(ScrollView scrollView, object unit, bool animate)
    {
        const int maxAttempts = 10;
        for (var attempt = 0; attempt < maxAttempts; attempt++)
        {
            await Task.Delay(120);
            if (scrollView.Handler is null || IsAtStart(scrollView))
            {
                return;
            }
            DispatchReissue(scrollView, () => ReissueIfOwned(scrollView, unit, animate));
        }
    }

    /// <summary>
    /// A recycled view may have been rebound to a neighbour unit by now —
    /// reissue only while the surface still belongs to it.
    /// </summary>
    internal static void ReissueIfOwned(ScrollView scrollView, object unit, bool animate)
    {
        if (ReferenceEquals(scrollView.BindingContext, unit))
        {
            _ = scrollView.ScrollToAsync(0, 0, animate);
        }
    }

    /// <summary>
    /// Debug-only mobile-E2E probe (#2624): mirrors the live תיקון scroll
    /// offset into the view's accessibility description ("tsy:{dips}") so
    /// tests read the exact position deterministically — the custom-drawn
    /// content reports no scroll state through accessibility bounds, and pixel
    /// captures flap against scrollbar fades. A no-op in release builds.
    /// </summary>
    internal static void NoteScrollOffset(object? sender, ScrolledEventArgs e) =>
        NoteScrollOffset(sender, e.ScrollY);

    /// <summary>
    /// Reports an offset explicitly — used at load so the probe advertises
    /// "tsy:0" before the first scroll, letting tests tell a probe-equipped
    /// view at rest apart from a build without the probe.
    /// </summary>
    internal static void NoteScrollOffset(object? sender, double scrollY)
    {
#if DEBUG
        if (sender is BindableObject element)
        {
            var current = SemanticProperties.GetDescription(element);
            var render = RenderProbeRegex.Match(current ?? string.Empty);
            var scroll = $"tsy:{(int)Math.Round(scrollY)}";
            var probe = render.Success ? $"{scroll};{render.Value}" : scroll;
            if (current != probe)
            {
                SemanticProperties.SetDescription(element, probe);
            }
        }
#endif
    }

    /// <summary>
    /// Debug-only mobile-E2E probe (#3265): a תיקון canvas pass publishes the
    /// latest repaint version and the mark visibility it paints beside the
    /// scroll offset as "tsy:{dips};trv:{version};tmh:{0|1}". The version
    /// changes when a repaint is requested, but only reaches accessibility
    /// after the canvas ran, so a new value proves the repaint without
    /// multi-second element screenshots. A no-op in release builds.
    /// </summary>
    internal static void NoteTikkunRenderPass(ScrollView scrollView, int repaintVersion, bool marksHidden)
    {
#if DEBUG
        var current = SemanticProperties.GetDescription(scrollView);
        var scroll = ScrollProbeRegex.Match(current ?? string.Empty);
        var render = $"trv:{repaintVersion};tmh:{(marksHidden ? 1 : 0)}";
        var probe = scroll.Success ? $"{scroll.Value};{render}" : render;
        if (current != probe)
        {
            SemanticProperties.SetDescription(scrollView, probe);
        }
#endif
    }

#if DEBUG
    private static readonly Regex ScrollProbeRegex = new(@"tsy:\d+", RegexOptions.Compiled);
    private static readonly Regex RenderProbeRegex = new(@"trv:\d+;tmh:[01]", RegexOptions.Compiled);
#endif

    // Seam so tests can assert the preference reaches the scroll request; the
    // platform implementations keep the reduced-motion/system-animation flags.
    internal static Func<bool> AnimateScroll { get; set; } = PlatformPrefersAnimatedScroll;

    // Seam like AnimateScroll: ScrollY is platform-reported, so unit tests
    // cannot drive the confirm loop's retry branch through a real view.
    internal static Func<ScrollView, bool> IsAtStart { get; set; } =
        scrollView => scrollView.ScrollY <= 0.5;

    // Seam like AnimateScroll: Dispatcher.GetForCurrentThread is thread-local,
    // so a test awaiting the confirm loop cannot observe a real dispatch.
    internal static Action<ScrollView, Action> DispatchReissue { get; set; } =
        (scrollView, action) => scrollView.Dispatcher.Dispatch(action);

    private static bool PlatformPrefersAnimatedScroll() => MotionPreferences.PlatformPrefersMotion();
}
