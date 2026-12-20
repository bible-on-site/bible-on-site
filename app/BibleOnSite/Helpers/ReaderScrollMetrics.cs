namespace BibleOnSite.Helpers;

/// <summary>
/// Small platform measurements for virtualized reader lists. End-edge answers
/// come from the platform scroller itself; commentary-block shares are measured
/// directly through realized native views, so scroll handling never re-counts
/// or re-lays-out the reading content (issue #2607).
/// </summary>
public static class ReaderScrollMetrics
{
    /// <summary>
    /// True when the list's content end is inside the viewport (including a
    /// non-scrollable list); false when more downward scrolling remains; null
    /// while the native surface has not measured enough to answer honestly.
    /// </summary>
    public static bool? IsContentEndVisible(CollectionView list)
    {
        if (!list.IsVisible || list.Handler is null || list.Height <= 0)
        {
            return null;
        }

#if ANDROID
        if (list.Handler.PlatformView is AndroidX.RecyclerView.Widget.RecyclerView recycler)
        {
            return IsContentEndVisible(recycler);
        }
#elif IOS || MACCATALYST
        if (SearchMatchLanding.GetNativeReaderCollection(list) is { } collection)
        {
            return IsContentEndVisible(collection);
        }
#elif WINDOWS
        if (list.Handler.PlatformView is Microsoft.UI.Xaml.DependencyObject nativeList &&
            ReaderCarousel.FindNativeDescendant<Microsoft.UI.Xaml.Controls.ScrollViewer>(nativeList) is { } scrollViewer)
        {
            return IsContentEndVisible(scrollViewer);
        }
#endif
        return null;
    }

    /// <summary>
    /// Measures the owning native scroller of a realized row by walking only
    /// the row's parent chain. Templated MAUI rows do not reliably expose the
    /// logical CollectionView as a parent inside virtualized native containers,
    /// so looking for a managed list here can silently never fire on device.
    /// </summary>
    public static bool? IsContentEndVisibleForRow(VisualElement row)
    {
        if (!row.IsVisible || row.Handler?.PlatformView is null)
        {
            return null;
        }

#if ANDROID
        if (row.Handler.PlatformView is Android.Views.View nativeRow)
        {
            Android.Views.View? current = nativeRow;
            while (current is not null)
            {
                if (current is AndroidX.RecyclerView.Widget.RecyclerView recycler)
                {
                    return IsContentEndVisible(recycler);
                }
                current = current.Parent as Android.Views.View;
            }
        }
#elif IOS || MACCATALYST
        if (row.Handler.PlatformView is UIKit.UIView nativeRow)
        {
            UIKit.UIView? current = nativeRow;
            while (current is not null)
            {
                if (current is UIKit.UICollectionView collection)
                {
                    return IsContentEndVisible(collection);
                }
                current = current.Superview;
            }
        }
#elif WINDOWS
        if (row.Handler.PlatformView is Microsoft.UI.Xaml.DependencyObject nativeRow)
        {
            Microsoft.UI.Xaml.DependencyObject? current = nativeRow;
            while (current is not null)
            {
                if (current is Microsoft.UI.Xaml.Controls.ScrollViewer scrollViewer)
                {
                    return IsContentEndVisible(scrollViewer);
                }
                current = Microsoft.UI.Xaml.Media.VisualTreeHelper.GetParent(current);
            }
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
                if (ReferenceEquals(current, scrollViewer))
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
    /// Observes the platform scroller's real layout/content-size passes and
    /// reports every non-null end-edge measurement. Managed row events can be
    /// raised before the virtualizing native container has consumed the row's
    /// new size; these native notifications are the first deterministic point
    /// after that layout has actually happened. The callback still measures
    /// only the scroller edge, never the row collection.
    /// </summary>
    public static IDisposable? ObserveContentEndLayout(CollectionView list, Action<bool> contentEndVisible)
    {
        if (!list.IsVisible || list.Handler is null)
        {
            return null;
        }

#if ANDROID || IOS || MACCATALYST || WINDOWS
        void Publish()
        {
            if (IsContentEndVisible(list) is { } measured)
            {
                contentEndVisible(measured);
            }
        }
#endif

#if ANDROID
        if (list.Handler.PlatformView is AndroidX.RecyclerView.Widget.RecyclerView recycler &&
            recycler.ViewTreeObserver is { IsAlive: true })
        {
            var listener = new GlobalLayoutListener(Publish);
            recycler.ViewTreeObserver.AddOnGlobalLayoutListener(listener);
            Publish();
            return new CallbackDisposable(() =>
            {
                if (recycler.ViewTreeObserver is { IsAlive: true } observer)
                {
                    observer.RemoveOnGlobalLayoutListener(listener);
                }
                listener.Dispose();
            });
        }
#elif IOS || MACCATALYST
        if (SearchMatchLanding.GetNativeReaderCollection(list) is { } collection)
        {
            var observer = collection.AddObserver("contentSize",
                Foundation.NSKeyValueObservingOptions.New, _ => Publish());
            Publish();
            return observer;
        }
#elif WINDOWS
        if (list.Handler.PlatformView is Microsoft.UI.Xaml.DependencyObject nativeList &&
            ReaderCarousel.FindNativeDescendant<Microsoft.UI.Xaml.Controls.ScrollViewer>(nativeList) is { } scrollViewer)
        {
            EventHandler<object> handler = (_, _) => Publish();
            scrollViewer.LayoutUpdated += handler;
            Publish();
            return new CallbackDisposable(() => scrollViewer.LayoutUpdated -= handler);
        }
#endif
        return null;
    }

#if ANDROID
    private static bool? IsContentEndVisible(AndroidX.RecyclerView.Widget.RecyclerView recycler)
    {
        var itemCount = recycler.GetAdapter()?.ItemCount ?? 0;
        return itemCount == 0 || recycler.ChildCount == 0
            ? null
            : !recycler.CanScrollVertically(1);
    }
#endif

#if IOS || MACCATALYST
    private static bool? IsContentEndVisible(UIKit.UICollectionView collection)
    {
        if (collection.Bounds.Height <= 0 || collection.ContentSize.Height <= 0)
        {
            return null;
        }
        return IsEndVisible(
            (double)collection.ContentOffset.Y,
            (double)collection.Bounds.Height,
            (double)collection.ContentSize.Height,
            (double)collection.AdjustedContentInset.Bottom);
    }
#endif

#if WINDOWS
    private static bool? IsContentEndVisible(Microsoft.UI.Xaml.Controls.ScrollViewer scrollViewer) =>
        scrollViewer.ExtentHeight <= 0 || scrollViewer.ViewportHeight <= 0
            ? null
            : IsEndVisible(scrollViewer.VerticalOffset, scrollViewer.ViewportHeight, scrollViewer.ExtentHeight);
#endif

    internal static double? PassedFraction(double viewportTop, double itemTop, double itemHeight) =>
        itemHeight <= 0 ? null : Math.Clamp((viewportTop - itemTop) / itemHeight, 0, 1);

    internal static bool IsEndVisible(double scrollOffset, double viewportHeight,
        double contentHeight, double bottomInset = 0) =>
        scrollOffset + viewportHeight >= contentHeight + bottomInset - 0.5;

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
