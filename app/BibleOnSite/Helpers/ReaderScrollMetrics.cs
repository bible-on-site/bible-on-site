namespace BibleOnSite.Helpers;

/// <summary>
/// Small platform measurements for virtualized reader lists. End answers use
/// the realized final reading row's native geometry relative to the viewport
/// unobstructed by bottom chrome, so blank footer padding never counts as
/// unread text; commentary-block shares are measured directly through realized
/// native views. Scroll handling never re-counts or re-lays-out the reading
/// content (issue #2607).
/// </summary>
public static class ReaderScrollMetrics
{
    /// <summary>
    /// True when the bottom edge of a realized reading element is visible
    /// inside the native scroller viewport, after subtracting the part covered
    /// by the reader's bottom chrome. False when that edge is still below the
    /// readable viewport; null while either native surface has not measured
    /// enough to answer honestly.
    /// </summary>
    public static bool? IsElementEndVisibleAtViewportBottom(
        CollectionView list, VisualElement element, VisualElement? bottomOverlay)
    {
        if (!list.IsVisible || !element.IsVisible ||
            list.Handler?.PlatformView is null || element.Handler?.PlatformView is null)
        {
            return null;
        }

#if ANDROID
        if (list.Handler.PlatformView is AndroidX.RecyclerView.Widget.RecyclerView recycler &&
            element.Handler.PlatformView is Android.Views.View nativeElement)
        {
            if (!IsDescendant(nativeElement, recycler) ||
                AndroidScreenRect(recycler) is not { } viewportRect ||
                AndroidScreenRect(nativeElement) is not { } elementRect)
            {
                return null;
            }

            var viewport = viewportRect with
            {
                Left = viewportRect.Left + recycler.PaddingLeft,
                Top = viewportRect.Top + recycler.PaddingTop,
                Right = viewportRect.Right - recycler.PaddingRight,
                Bottom = viewportRect.Bottom - recycler.PaddingBottom,
            };
            var overlay = AndroidOverlayRect(bottomOverlay);
            if (OverlayMayCover(bottomOverlay) && overlay is null)
            {
                return null;
            }
            return ElementEndIsVisible(elementRect, viewport, overlay);
        }
#elif IOS || MACCATALYST
        if (SearchMatchLanding.GetNativeReaderCollection(list) is { } collection &&
            element.Handler.PlatformView is UIKit.UIView nativeElement)
        {
            if (!nativeElement.IsDescendantOfView(collection) ||
                AppleWindowRect(collection) is not { } viewport ||
                AppleWindowRect(nativeElement) is not { } elementRect)
            {
                return null;
            }

            var overlay = AppleOverlayRect(bottomOverlay);
            if (OverlayMayCover(bottomOverlay) && overlay is null)
            {
                return null;
            }
            return ElementEndIsVisible(elementRect, viewport, overlay);
        }
#elif WINDOWS
        if (list.Handler.PlatformView is Microsoft.UI.Xaml.DependencyObject nativeList &&
            ReaderCarousel.FindNativeDescendant<Microsoft.UI.Xaml.Controls.ScrollViewer>(nativeList) is { } scrollViewer &&
            element.Handler.PlatformView is Microsoft.UI.Xaml.FrameworkElement nativeElement)
        {
            if (!IsDescendant(nativeElement, scrollViewer) ||
                WindowsScrollViewportRect(scrollViewer) is not { } viewport ||
                WindowsWindowRect(nativeElement) is not { } elementRect)
            {
                return null;
            }

            var overlay = WindowsOverlayRect(bottomOverlay);
            if (OverlayMayCover(bottomOverlay) && overlay is null)
            {
                return null;
            }
            return ElementEndIsVisible(elementRect, viewport, overlay);
        }
#endif
        return null;
    }

    /// <summary>
    /// Measures the share of one realized element already passed at the
    /// scroller viewport's top edge. The caller uses this only for counted
    /// commentary blocks inside the first visible row; virtualization and
    /// unattached/recycled views report null rather than a fabricated share.
    /// </summary>
    public static double? ElementPassedFractionAtViewportTop(CollectionView list, VisualElement element)
    {
        if (!list.IsVisible || !element.IsVisible ||
            list.Handler?.PlatformView is null || element.Handler?.PlatformView is null)
        {
            return null;
        }

#if ANDROID
        if (list.Handler.PlatformView is AndroidX.RecyclerView.Widget.RecyclerView recycler &&
            element.Handler.PlatformView is Android.Views.View nativeElement &&
            nativeElement.IsAttachedToWindow && nativeElement.IsShown && nativeElement.Height > 0)
        {
            var listLocation = new int[2];
            var elementLocation = new int[2];
            recycler.GetLocationOnScreen(listLocation);
            nativeElement.GetLocationOnScreen(elementLocation);
            return PassedFraction(listLocation[1] + recycler.PaddingTop,
                elementLocation[1], nativeElement.Height);
        }
#elif IOS || MACCATALYST
        if (SearchMatchLanding.GetNativeReaderCollection(list) is { } collection &&
            element.Handler.PlatformView is UIKit.UIView nativeElement &&
            nativeElement.Window is not null && nativeElement.Bounds.Height > 0)
        {
            var elementTop = nativeElement.ConvertPointToView(
                new CoreGraphics.CGPoint(0, 0), collection).Y;
            var viewportTop = collection.ContentOffset.Y + collection.AdjustedContentInset.Top;
            return PassedFraction((double)viewportTop, (double)elementTop, (double)nativeElement.Bounds.Height);
        }
#elif WINDOWS
        if (list.Handler.PlatformView is Microsoft.UI.Xaml.DependencyObject nativeList &&
            ReaderCarousel.FindNativeDescendant<Microsoft.UI.Xaml.Controls.ScrollViewer>(nativeList) is { } scrollViewer &&
            element.Handler.PlatformView is Microsoft.UI.Xaml.FrameworkElement nativeElement &&
            nativeElement.ActualHeight > 0)
        {
            Microsoft.UI.Xaml.DependencyObject? current = nativeElement;
            var hostedByScroller = false;
            while (current is not null)
            {
                if (current == scrollViewer)
                {
                    hostedByScroller = true;
                    break;
                }
                current = Microsoft.UI.Xaml.Media.VisualTreeHelper.GetParent(current);
            }
            if (hostedByScroller)
            {
                var top = nativeElement.TransformToVisual(scrollViewer)
                    .TransformPoint(new Windows.Foundation.Point(0, 0)).Y;
                return PassedFraction(0, top, nativeElement.ActualHeight);
            }
        }
#endif
        return null;
    }

    /// <summary>
    /// The exact native object whose replacement invalidates a content-end
    /// layout subscription. Managed CollectionView instances can survive
    /// handler and native-template recreation, so observer ownership must key
    /// on this object rather than on the managed list.
    /// </summary>
    internal static object? ContentEndLayoutTarget(CollectionView list)
    {
        if (list.Handler is null)
        {
            return null;
        }

#if ANDROID
        // The subscription belongs to the attached window's live tree observer,
        // not to the managed RecyclerView. Android exposes a floating observer
        // while detached, merges it into the window observer on attach, and can
        // hand out a different observer after a later detach/reattach. Resolve
        // only the live attached observer so the lease drops the old window
        // subscription instead of leaving it armed after recreation.
        return list.Handler.PlatformView is AndroidX.RecyclerView.Widget.RecyclerView recycler &&
            recycler.IsAttachedToWindow &&
            recycler.ViewTreeObserver is { IsAlive: true } observer
                ? observer
                : null;
#elif IOS || MACCATALYST
        return SearchMatchLanding.GetNativeReaderCollection(list);
#elif WINDOWS
        return list.Handler.PlatformView is Microsoft.UI.Xaml.DependencyObject nativeList
            ? ReaderCarousel.FindNativeDescendant<Microsoft.UI.Xaml.Controls.ScrollViewer>(nativeList)
            : null;
#else
        return null;
#endif
    }

    /// <summary>
    /// Observes the platform scroller's real layout/content-size passes. The
    /// caller owns the reading-end measurement so the same unobstructed-row
    /// rule is used by scroll events, row layout and chrome visibility
    /// changes; this helper only chooses the first deterministic native
    /// notification points after virtualization consumes those layouts.
    /// </summary>
    public static IDisposable? ObserveContentEndLayout(
        CollectionView list, Func<bool?> measureContentEndVisible, Action<bool> contentEndVisible)
    {
        if (list.Handler is null)
        {
            return null;
        }

#if ANDROID || IOS || MACCATALYST || WINDOWS
        void Publish()
        {
            if (measureContentEndVisible() is { } measured)
            {
                contentEndVisible(measured);
            }
        }
#endif

#if ANDROID
        // Never subscribe through the floating observer a detached view exposes:
        // Android merges its listeners into the real window observer on attach,
        // after which removal through the dead floating object is impossible.
        if (list.Handler.PlatformView is AndroidX.RecyclerView.Widget.RecyclerView recycler &&
            recycler.IsAttachedToWindow &&
            recycler.ViewTreeObserver is { IsAlive: true } layoutObserver)
        {
            var listener = new GlobalLayoutListener(Publish);
            layoutObserver.AddOnGlobalLayoutListener(listener);
            Publish();
            return new CallbackDisposable(() =>
            {
                // Detach from the observer that received the subscription, not
                // from whichever observer the recycler exposes later; attach /
                // detach can replace that object before this lease ends.
                if (layoutObserver.IsAlive)
                {
                    layoutObserver.RemoveOnGlobalLayoutListener(listener);
                }
                listener.Dispose();
            });
        }
#elif IOS || MACCATALYST
        if (ContentEndLayoutTarget(list) is UIKit.UICollectionView collection)
        {
            var observer = collection.AddObserver("contentSize",
                Foundation.NSKeyValueObservingOptions.New, _ => Publish());
            Publish();
            return observer;
        }
#elif WINDOWS
        if (ContentEndLayoutTarget(list) is Microsoft.UI.Xaml.Controls.ScrollViewer scrollViewer)
        {
            EventHandler<object> handler = (_, _) => Publish();
            scrollViewer.LayoutUpdated += handler;
            Publish();
            return new CallbackDisposable(() => scrollViewer.LayoutUpdated -= handler);
        }
#endif
        return null;
    }

    internal static bool ElementEndIsVisible(
        NativeRect element, NativeRect viewport, NativeRect? bottomOverlay)
    {
        var occlusion = bottomOverlay is { } overlay
            ? BottomOverlayOcclusion(viewport, overlay)
            : 0;
        return element.Bottom <= viewport.Bottom - occlusion + 0.5;
    }

    internal static double BottomOverlayOcclusion(NativeRect viewport, NativeRect overlay)
    {
        var horizontalOverlap = Math.Min(viewport.Right, overlay.Right) -
            Math.Max(viewport.Left, overlay.Left);
        if (horizontalOverlap <= 0)
        {
            return 0;
        }
        if (overlay.Bottom < viewport.Bottom)
        {
            return 0;
        }
        return Math.Max(0, viewport.Bottom - Math.Max(viewport.Top, overlay.Top));
    }

    internal static double? PassedFraction(double viewportTop, double itemTop, double itemHeight) =>
        itemHeight <= 0 ? null : Math.Clamp((viewportTop - itemTop) / itemHeight, 0, 1);

    internal readonly record struct NativeRect(double Left, double Top, double Right, double Bottom);

    internal static bool OverlayMayCover(VisualElement? overlay) =>
        overlay is { IsVisible: true, Opacity: > 0 };

#if ANDROID
    private static NativeRect? AndroidOverlayRect(VisualElement? overlay) =>
        OverlayMayCover(overlay) && overlay!.Handler?.PlatformView is Android.Views.View nativeOverlay
            ? AndroidScreenRect(nativeOverlay)
            : null;

    private static NativeRect? AndroidScreenRect(Android.Views.View view)
    {
        if (!view.IsAttachedToWindow || !view.IsShown || view.Width <= 0 || view.Height <= 0)
        {
            return null;
        }
        var location = new int[2];
        view.GetLocationOnScreen(location);
        return new NativeRect(location[0], location[1],
            location[0] + view.Width, location[1] + view.Height);
    }

    private static bool IsDescendant(Android.Views.View view, Android.Views.View ancestor)
    {
        for (Android.Views.View? current = view; current is not null;
            current = current.Parent as Android.Views.View)
        {
            if (current == ancestor)
            {
                return true;
            }
        }
        return false;
    }
#endif

#if IOS || MACCATALYST
    private static NativeRect? AppleOverlayRect(VisualElement? overlay) =>
        OverlayMayCover(overlay) && overlay!.Handler?.PlatformView is UIKit.UIView nativeOverlay
            ? AppleWindowRect(nativeOverlay)
            : null;

    private static NativeRect? AppleWindowRect(UIKit.UIView view)
    {
        if (view.Window is not { } window || view.Hidden || view.Alpha <= 0 ||
            view.Bounds.Width <= 0 || view.Bounds.Height <= 0)
        {
            return null;
        }
        // Bounds.Origin is the scrolling content offset on a UICollectionView;
        // converting the bounds rect itself accounts for that offset and
        // yields the viewport's window rectangle rather than content geometry.
        var rect = view.ConvertRectToView(view.Bounds, window);
        return new NativeRect((double)rect.X, (double)rect.Y,
            (double)(rect.X + rect.Width), (double)(rect.Y + rect.Height));
    }
#endif

#if WINDOWS
    private static NativeRect? WindowsOverlayRect(VisualElement? overlay) =>
        OverlayMayCover(overlay) && overlay!.Handler?.PlatformView is Microsoft.UI.Xaml.FrameworkElement nativeOverlay
            ? WindowsWindowRect(nativeOverlay)
            : null;

    private static NativeRect? WindowsScrollViewportRect(Microsoft.UI.Xaml.Controls.ScrollViewer scrollViewer)
    {
        if (!scrollViewer.IsLoaded || scrollViewer.ViewportWidth <= 0 || scrollViewer.ViewportHeight <= 0)
        {
            return null;
        }
        var transform = scrollViewer.TransformToVisual(null);
        return WindowsRect(transform, scrollViewer.ViewportWidth, scrollViewer.ViewportHeight);
    }

    private static NativeRect? WindowsWindowRect(Microsoft.UI.Xaml.FrameworkElement element)
    {
        if (!element.IsLoaded || element.ActualWidth <= 0 || element.ActualHeight <= 0)
        {
            return null;
        }
        return WindowsRect(element.TransformToVisual(null), element.ActualWidth, element.ActualHeight);
    }

    private static NativeRect WindowsRect(Microsoft.UI.Xaml.Media.GeneralTransform transform, double width, double height)
    {
        var topLeft = transform.TransformPoint(new Windows.Foundation.Point(0, 0));
        var bottomRight = transform.TransformPoint(new Windows.Foundation.Point(width, height));
        return new NativeRect(
            Math.Min(topLeft.X, bottomRight.X), Math.Min(topLeft.Y, bottomRight.Y),
            Math.Max(topLeft.X, bottomRight.X), Math.Max(topLeft.Y, bottomRight.Y));
    }

    private static bool IsDescendant(
        Microsoft.UI.Xaml.DependencyObject view, Microsoft.UI.Xaml.DependencyObject ancestor)
    {
        for (Microsoft.UI.Xaml.DependencyObject? current = view; current is not null;
            current = Microsoft.UI.Xaml.Media.VisualTreeHelper.GetParent(current))
        {
            if (current == ancestor)
            {
                return true;
            }
        }
        return false;
    }
#endif

#if ANDROID
    private sealed class GlobalLayoutListener(Action onGlobalLayout)
        : Java.Lang.Object, Android.Views.ViewTreeObserver.IOnGlobalLayoutListener
    {
        public void OnGlobalLayout() => onGlobalLayout();
    }
#endif

    internal sealed class CallbackDisposable(Action dispose) : IDisposable
    {
        private bool _disposed;

        public void Dispose()
        {
            if (_disposed)
            {
                return;
            }
            _disposed = true;
            dispose();
        }
    }
}
