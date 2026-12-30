using BibleOnSite.Controls;
#if ANDROID
using BibleOnSite.Behaviors;
#endif

namespace BibleOnSite.Helpers;

/// <summary>
/// The named controls a reader page hands to <see cref="ReaderCarousel"/>.
/// Every reader hosts the same CarouselView + loading overlay + fan, so the
/// surfaces are identical — only the division plugs in
/// <see cref="ReaderCarouselActions"/> differ.
/// </summary>
public sealed class ReaderCarouselSurfaces
{
    /// <summary>The reader's unit carousel (perek / parasha / masora).</summary>
    public required CarouselView Carousel { get; init; }

    /// <summary>The load/error overlay — swipe tracking stays off while it shows.</summary>
    public required VisualElement LoadingOverlay { get; init; }

    /// <summary>The navigation fan — its open state suppresses swipes.</summary>
    public required ReaderFanMenu FanMenu { get; init; }

    /// <summary>
    /// Surfaces a swipe must never start on (bottom bar, perushim sheet,
    /// exit-fullscreen button) — a touch down there belongs to the overlay.
    /// </summary>
    public required IReadOnlyList<VisualElement> SwipeExcluded { get; init; }

    /// <summary>
    /// Extra surfaces excluded while arming a long-press (the fan toggle and
    /// the selection bar on readers that have one). Consulted only when the
    /// division supplies <see cref="ReaderCarouselActions.ArmUnreceivedPress"/>.
    /// </summary>
    public IReadOnlyList<VisualElement> PressExcluded { get; init; } = [];
}

/// <summary>
/// The division-specific plugs <see cref="ReaderCarousel"/> needs: logical
/// position/count, the load flag and which extras suppress swipe tracking.
/// The plumbing they feed is shared; the policy is not.
/// </summary>
public sealed class ReaderCarouselActions
{
    /// <summary>The logical carousel position — the resnap target.</summary>
    public required Func<int> CurrentPosition { get; init; }

    /// <summary>The carousel's item count — the swipe-settle clamp.</summary>
    public required Func<int> ItemCount { get; init; }

    /// <summary>
    /// A load is in flight — a resize during it defers the resnap to
    /// <see cref="ReaderCarousel.ConsumePendingResnap"/>.
    /// </summary>
    public required Func<bool> IsLoading { get; init; }

    /// <summary>
    /// Division extras that suppress swipe tracking — the articles view, a
    /// focused pasuk or an open chapter search where they exist. Masora has
    /// no such extras; a null plug still leaves the overlay/fan checks live.
    /// </summary>
    public Func<bool>? IsSwipeSuppressed { get; init; }

    /// <summary>
    /// Arms the row long-press on a raw touch-down (the
    /// <c>LongPressBehavior.BeginUnreceivedPress</c> call each division's
    /// pasuk rows need). Null on masora, whose rows carry no press arming —
    /// the dispatched event then stays unsubscribed entirely.
    /// </summary>
    public Action<float, float>? ArmUnreceivedPress { get; init; }

    /// <summary>Physical drag start/end, for controls that remain visible throughout the gesture.</summary>
    public Action<bool>? ReadingDragChanged { get; init; }
}

/// <summary>
/// Owns the carousel interaction plumbing shared by the perek, parasha and
/// masora readers (#2573):
///
/// - The programmatic-scroll guard (<see cref="IsInitializing"/>) that keeps
///   spurious <c>CurrentItemChanged</c> events and touch tracking quiet while
///   the reader repositions the carousel itself.
/// - The rotation/resize resnap: a measured width change invalidates the
///   native item sizing and re-snaps to the logical position, and a resize
///   mid-load is replayed once the load finishes. Masora carried neither the
///   resnap nor the deferred replay before this consolidation.
/// - Android swipe settling (#2469): a native-cancelled or interrupted swipe
///   could strand the carousel mid-offset, so raw touch events feed
///   <see cref="SwipeNavigationTracker"/> and the release snaps the result.
///   Masora's carousel had the same vulnerability and no settle — attaching
///   the same tracker closes that parity gap.
///
/// Pages keep the policy (unit types, articles/search/selection extras);
/// this coordinator owns the mechanics.
/// </summary>
public sealed class ReaderCarousel
{
    private const double ResnapEpsilon = 0.5;

    private readonly ReaderCarouselSurfaces _ui;
    private readonly ReaderCarouselActions _actions;
    private double _carouselWidth;
    private bool _pendingResnap;
#if WINDOWS
    private Microsoft.UI.Xaml.Controls.ListViewBase? _windowsResizeList;
#endif

    // Guard: ignore CurrentItemChanged events fired by the CarouselView while
    // the reader itself assigns collections or scrolls — the ViewModel already
    // holds the unit it navigated to. Settable because an initial load holds
    // the guard across an await boundary.
    public bool IsInitializing { get; set; }

    public ReaderCarousel(ReaderCarouselSurfaces surfaces, ReaderCarouselActions actions)
    {
        _ui = surfaces;
        _actions = actions;
        _ui.Carousel.SizeChanged += OnCarouselSizeChanged;
#if WINDOWS
        // The property-element OnPlatform override in reader XAML falls back
        // to the touch hint on Windows. Exactly one reader page fills a
        // Windows viewport; the hint belongs only to touch carousels.
        _ui.Carousel.PeekAreaInsets = new Thickness(0);
        // Only ReaderPointerNavigation should step units for a Windows drag.
        _ui.Carousel.IsSwipeEnabled = false;
        // Reader navigation already requests explicit instant jumps. Keep
        // MAUI's property-change synchronization instant as well: its animated
        // far jump first guesses an offset before the virtualized target exists,
        // and during a startup resize that in-flight guess can continue past the
        // exact jump into a recycled wrong perek (#3969).
        _ui.Carousel.IsScrollAnimated = false;
        _ui.Carousel.Loaded += (_, _) =>
        {
            HookWindowsResizeList();
            TryResnapAfterLoad();
        };
        _ui.Carousel.HandlerChanged += (_, _) =>
        {
            HookWindowsResizeList();
            TryResnapAfterLoad();
        };
#endif
    }

    /// <summary>
    /// Jumps the carousel to a programmatically requested index — instantly, so
    /// a navigation never animates through every intermediate position (which
    /// would cascade CurrentItemChanged). The guard holds across the scroll so
    /// its echo events stay ignored.
    /// </summary>
    public void ScrollToUnit(int index)
    {
        var wasInitializing = IsInitializing;
        IsInitializing = true;
        try
        {
#if WINDOWS
            if (TryScrollToUnitNative(index))
            {
                return;
            }
#endif
            // Center cannot degenerate into MakeVisible's no-op when one edge
            // of the adjacent unit already peeks into the viewport on Windows.
            // A full-width unit lands centered either way.
            _ui.Carousel.ScrollTo(index, position: ScrollToPosition.Center, animate: false);
        }
        finally
        {
            IsInitializing = wasInitializing;
        }
    }

#if WINDOWS
    /// <summary>
    /// WinUI can treat the adjacent full-width RTL item as visible at a
    /// subpixel edge, so MAUI's managed Center request may wait forever for a
    /// scroll completion that never arrives. Complete the native jump before
    /// the carousel's snap-to-current pass, then publish the logical position:
    /// publishing it earlier lets that pass restore the previous unit, while
    /// after alignment the Position echo is already a no-op.
    /// </summary>
    private bool TryScrollToUnitNative(int index)
    {
        if (_ui.Carousel.Handler?.PlatformView is not Microsoft.UI.Xaml.Controls.ListViewBase list ||
            index < 0 || index >= list.Items.Count ||
            list.Items[index] is not Microsoft.Maui.Controls.Platform.ItemTemplateContext entry ||
            FindNativeDescendant<Microsoft.UI.Xaml.Controls.ScrollViewer>(list) is null)
        {
            return false;
        }

        list.ScrollIntoView(entry, Microsoft.UI.Xaml.Controls.ScrollIntoViewAlignment.Leading);
        // ScrollIntoView only starts the virtualized jump. Finishing the pending
        // layout synchronously makes the target realized and aligned before the
        // native carousel handler computes the item it wants to snap back to.
        list.UpdateLayout();
        _ui.Carousel.Position = index;
        return true;
    }
#endif

    /// <summary>
    /// Plays the resnap a mid-load resize queued. Call once the loading path
    /// finishes — the page's <c>finally</c> on its initial load.
    /// </summary>
    public void ConsumePendingResnap()
    {
        if (_pendingResnap)
        {
            _pendingResnap = false;
            _ui.Carousel.Dispatcher.Dispatch(ResnapCarousel);
        }
    }

    /// <summary>
    /// Re-snaps the CarouselView when its measured width changes (rotation,
    /// fold, window resize). The native carousel keeps the pre-rotation item
    /// size, so several items stay visible side by side until the user swipes;
    /// invalidating the native layout and re-snapping to the current position
    /// restores a single full-width item immediately.
    /// </summary>
    // Internal rather than private: the handler body is a thin delegate but
    // coverage still counts it — tests drive it like NoteCarouselWidth.
    internal void OnCarouselSizeChanged(object? sender, EventArgs e) =>
        NoteCarouselWidth(_ui.Carousel.Width);

    // Width bookkeeping is split from the event so tests can feed a measured
    // value — Element.Width stays -1 on a headless element.
    internal void NoteCarouselWidth(double width)
    {
        if (width <= 0)
        {
            return;
        }
        if (Math.Abs(width - _carouselWidth) < ResnapEpsilon)
        {
            return;
        }
        var isFirstMeasure = _carouselWidth <= 0;
        _carouselWidth = width;
        if (isFirstMeasure || IsInitializing)
        {
            return;
        }
        if (_actions.IsLoading())
        {
            // Rotation during the initial load: retry the re-snap once the
            // load completes instead of leaving stale item widths behind.
            _pendingResnap = true;
            return;
        }

        _ui.Carousel.Dispatcher.Dispatch(ResnapCarousel);
    }

    /// <summary>
    /// Windows: a carousel whose platform tree materialized during a Shell
    /// push can keep its ItemsStackPanel realizing items at a stale offset —
    /// Position already reads correctly, so a managed ScrollTo is a no-op and
    /// the visible slot stays blank. A native ScrollIntoView re-anchors the
    /// panel on the current item once the platform tree settles (#3265).
    /// </summary>
    public void ResnapAfterLoad() => ResnapAfterLoad(allowNativeRealization: false);

    public void ResnapAfterLoad(bool allowNativeRealization)
    {
#if WINDOWS
        _nativeRealizationAllowed = allowNativeRealization;
        _postLoadResnapPending = true;
        TryResnapAfterLoad();
#endif
    }

    public void ReaderNavigatedTo()
    {
#if WINDOWS
        _readerNavigated = true;
        TryResnapAfterLoad();
#endif
    }

    public void ReaderNavigatedFrom()
    {
#if WINDOWS
        _readerNavigated = false;
        _postLoadResnapPending = false;
        DetachResnapLayout();
        UnhookWindowsResizeList();
#endif
    }

#if WINDOWS
    private bool _postLoadResnapPending;
    private bool _readerNavigated;
    private Microsoft.UI.Xaml.Controls.ListViewBase? _resnapList;
    private Microsoft.UI.Xaml.Controls.ScrollViewer? _watchedScrollViewer;
    private bool _nativeRealizationAllowed;
    private object? _resnapRealizationEntry;
    private bool _resnapEvaluationQueued;

    private void HookWindowsResizeList()
    {
        if (_ui.Carousel.Handler?.PlatformView is not Microsoft.UI.Xaml.Controls.ListViewBase list ||
            ReferenceEquals(_windowsResizeList, list))
        {
            return;
        }

        UnhookWindowsResizeList();
        _windowsResizeList = list;
        if (list.ActualWidth > 0)
        {
            // The hook commonly lands after the first native measure. Seed that
            // width so the next real resize is a change rather than being
            // swallowed as the first measurement.
            _carouselWidth = list.ActualWidth;
        }
        list.SizeChanged += OnWindowsListSizeChanged;
    }

    private void UnhookWindowsResizeList()
    {
        if (_windowsResizeList is { } list)
        {
            list.SizeChanged -= OnWindowsListSizeChanged;
            _windowsResizeList = null;
        }
        UnwatchWindowsScroll();
    }

    private void OnWindowsListSizeChanged(object sender, Microsoft.UI.Xaml.SizeChangedEventArgs e)
    {
        NoteCarouselWidth(e.NewSize.Width);
    }

    private void DetachResnapLayout()
    {
        if (_resnapList is { } list)
        {
            list.LayoutUpdated -= OnResnapLayout;
            _resnapList = null;
        }
        _resnapRealizationEntry = null;
    }

    private void OnResnapLayout(object? sender, object e) => QueueResnapEvaluation();

    private void QueueResnapEvaluation()
    {
        if (_resnapEvaluationQueued || _resnapList is not { } list)
        {
            return;
        }

        // LayoutUpdated is raised while WinUI is still completing the layout
        // pass. ScrollIntoView/ScrollTo mutate that same layout and can fail
        // fast with AG_E_LAYOUT_CYCLE when invoked synchronously here (#4118).
        // Coalesce the notification storm into one evaluation after the pass.
        _resnapEvaluationQueued = true;
        if (!list.DispatcherQueue.TryEnqueue(() =>
        {
            _resnapEvaluationQueued = false;
            if (ReferenceEquals(_resnapList, list))
            {
                TryResnapAfterLoad();
            }
        }))
        {
            _resnapEvaluationQueued = false;
        }
    }

    private void TryResnapAfterLoad()
    {
        if (!_postLoadResnapPending || !_readerNavigated ||
            _ui.Carousel.Handler?.PlatformView is not Microsoft.UI.Xaml.Controls.ListViewBase list)
        {
            return;
        }
        if (!ReferenceEquals(_resnapList, list))
        {
            DetachResnapLayout();
            _resnapList = list;
            list.LayoutUpdated += OnResnapLayout;
        }

        var position = _ui.Carousel.Position;
        object? itemAtPosition = position >= 0 && position < list.Items.Count ? list.Items[position] : null;
        // CurrentItem is deliberately not consulted here: MAUI never propagates
        // Position into it for programmatic scrolls on Windows — its
        // InitialPositionSet stays false when the first native measure precedes
        // the item source, and the codebase already treats CurrentItem as
        // unreliable after a programmatic ScrollTo. Position is the logical
        // truth this reader publishes itself, so the item at Position is the
        // correct anchoring target. Gating on the stale CurrentItem instead
        // disabled every correction beyond the initial unit: the panel's
        // virtualized slot estimates keep shifting through the realization
        // storm while the scroll offset stays behind on the neighbour (#2766).
        if (!list.IsLoaded || list.ActualWidth <= 0 || list.ActualHeight <= 0 ||
            list.ItemsPanelRoot is null || position < 0 || position >= list.Items.Count ||
            itemAtPosition is not Microsoft.Maui.Controls.Platform.ItemTemplateContext entry)
        {
            return;
        }

        // The native list contains ItemTemplateContext, not the managed model.
        // Resolve after navigation, attach and layout, so this is the current
        // projection even when a newer reader load superseded the first one.
        if (list.ContainerFromItem(entry) is not Microsoft.UI.Xaml.FrameworkElement container)
        {
            // Virtualization can leave the verified target unrealized after a
            // fresh search jump; one native realization request creates its
            // container, then the measure/alignment gates below own the final
            // anchoring. Initial-load and resize paths deliberately never make
            // this request: forcing ScrollIntoView there re-anchors a panel
            // WinUI would otherwise restore correctly. Once the target has
            // materialized, search mode is over too — a later resize must use
            // the ordinary alignment recovery only.
            if (!_nativeRealizationAllowed || Equals(_resnapRealizationEntry, entry.Item))
            {
                return;
            }

            if (entry.Item is not { } realizationItem)
            {
                return;
            }

            _resnapRealizationEntry = realizationItem;
            var realizationPosition = position;
            // ScrollIntoView re-enters the same layout pass when called from
            // LayoutUpdated and can take down the WinUI process. Queue the one
            // realization request for immediately after that pass, then re-resolve
            // the logical target: virtualization and navigation can invalidate
            // the originally captured projection before the callback runs.
            list.DispatcherQueue.TryEnqueue(() =>
            {
                if (!_postLoadResnapPending || !_readerNavigated ||
                    !ReferenceEquals(_resnapList, list) ||
                    !Equals(_resnapRealizationEntry, realizationItem) ||
                    _ui.Carousel.Position != realizationPosition ||
                    realizationPosition >= list.Items.Count ||
                    list.Items[realizationPosition] is not Microsoft.Maui.Controls.Platform.ItemTemplateContext currentEntry ||
                    !Equals(currentEntry.Item, realizationItem))
                {
                    return;
                }

                list.ScrollIntoView(currentEntry, Microsoft.UI.Xaml.Controls.ScrollIntoViewAlignment.Default);
            });
            return;
        }

        _nativeRealizationAllowed = false;

        // Measure gate: InvalidateItemSize retargets only realized containers,
        // and the retarget itself is dispatched asynchronously. Anchoring while
        // the current container still carries the pre-resize width re-centers a
        // stale rectangle, so wait for the layout pass that applies the new width.
        var targetWidth = WindowsCarouselContainerWidth(list);
        if (targetWidth <= 0 || Math.Abs(container.ActualWidth - targetWidth) > 1)
        {
            return;
        }

        // Alignment gate: once the current item already sits centered, touching
        // the scroll viewer at all can only harm — WinUI's own anchoring often
        // keeps the position correct across a resize and no re-snap is needed.
        // The watcher cache doubles as the scroll-viewer lookup: the continuous
        // invariant enforcement evaluates on every layout pass, so re-walking
        // the visual tree each time is wasted work.
        if ((_watchedScrollViewer ?? FindNativeDescendant<Microsoft.UI.Xaml.Controls.ScrollViewer>(list)) is not { } scrollViewer)
        {
            return;
        }
        WatchWindowsScroll(scrollViewer);
        // The layout slot and HorizontalOffset share the panel's logical (RTL)
        // axis. A container's visual transform lags behind a just-requested
        // offset, so scrolling relative to it can undo the jump.
        var slot = Microsoft.UI.Xaml.Controls.Primitives.LayoutInformation.GetLayoutSlot(container);
        var target = slot.X - ((scrollViewer.ViewportWidth - container.ActualWidth) / 2);
        if (Math.Abs(scrollViewer.HorizontalOffset - target) <= 1)
        {
            // Aligned — but deliberately stay subscribed. The panel keeps
            // re-estimating unrealized slot positions while virtualization
            // realizes containers at their measured width, and a jump that is
            // aligned at this instant can drift out of alignment hundreds of
            // milliseconds later without firing any ViewChanged: the pure
            // extent shift produces none. Users cannot pan this carousel on
            // Windows, so continuous enforcement never fights input — it is
            // exactly the logical/physical invariant the reader depends on.
            return;
        }

        // Stay subscribed: if a later virtualization pass re-misaligns the
        // item, the next LayoutUpdated re-centers it until the gate passes.
        scrollViewer.ChangeView(target, null, null, disableAnimation: true);
    }

    private void WatchWindowsScroll(Microsoft.UI.Xaml.Controls.ScrollViewer scrollViewer)
    {
        if (ReferenceEquals(_watchedScrollViewer, scrollViewer))
        {
            return;
        }

        UnwatchWindowsScroll();
        _watchedScrollViewer = scrollViewer;
        scrollViewer.ViewChanged += OnWindowsViewChanged;
    }

    private void UnwatchWindowsScroll()
    {
        if (_watchedScrollViewer is { } scrollViewer)
        {
            scrollViewer.ViewChanged -= OnWindowsViewChanged;
            _watchedScrollViewer = null;
        }
    }

    // MAUI completes its own CurrentItem scroll asynchronously and can move the
    // viewport after the alignment gate has passed. Users cannot pan this
    // carousel on Windows, so every settled view must rest on the current item.
    private void OnWindowsViewChanged(object? sender, Microsoft.UI.Xaml.Controls.ScrollViewerViewChangedEventArgs e)
    {
        if (e.IsIntermediate || !_readerNavigated)
        {
            return;
        }

        _postLoadResnapPending = true;
        _windowsResizeList?.DispatcherQueue.TryEnqueue(TryResnapAfterLoad);
    }

    /// <summary>
    /// Outer width a fully measured carousel container must have: the list
    /// viewport minus the peek insets. ItemSpacing lives inside this width as
    /// container padding, so it is not subtracted for the outer ListViewItem.
    /// </summary>
    private double WindowsCarouselContainerWidth(Microsoft.UI.Xaml.Controls.ListViewBase list)
    {
        var peek = _ui.Carousel.PeekAreaInsets;
        return list.ActualWidth - peek.Left - peek.Right;
    }

    internal static T? FindNativeDescendant<T>(Microsoft.UI.Xaml.DependencyObject root)
        where T : Microsoft.UI.Xaml.DependencyObject
    {
        for (var i = 0; i < Microsoft.UI.Xaml.Media.VisualTreeHelper.GetChildrenCount(root); i++)
        {
            var child = Microsoft.UI.Xaml.Media.VisualTreeHelper.GetChild(root, i);
            if (child is T match)
            {
                return match;
            }
            if (FindNativeDescendant<T>(child) is { } nested)
            {
                return nested;
            }
        }
        return null;
    }
#endif

    /// <summary>
    /// Re-snaps the carousel to the current position after its width changed,
    /// restoring a single full-width item.
    /// </summary>
    private void ResnapCarousel()
    {
#if WINDOWS
        // Item resizing and ScrollTo both need the resized native layout. The
        // layout-updated re-anchor retries until the ListView's current item is
        // realized at its new width, instead of trusting this first synchronous pass.
        _postLoadResnapPending = true;
        TryResnapAfterLoad();
#endif
#if IOS
        var collectionView = _ui.Carousel.Handler?.PlatformView switch
        {
            UIKit.UICollectionView cv => cv,
            UIKit.UIView view => FindDescendantCollectionView(view),
            _ => null,
        };
        collectionView?.CollectionViewLayout.InvalidateLayout();
#elif ANDROID
        if (_ui.Carousel.Handler?.PlatformView is AndroidX.RecyclerView.Widget.RecyclerView recyclerView)
        {
            recyclerView.Post(recyclerView.RequestLayout);
        }
#endif
        _ui.Carousel.InvalidateMeasure();
#if !WINDOWS
        IsInitializing = true;
        try
        {
            _ui.Carousel.ScrollTo(_actions.CurrentPosition(), position: ScrollToPosition.Center, animate: false);
        }
        finally
        {
            IsInitializing = false;
        }
#endif
        // On Windows the center scroll must wait for the resized native layout.
        // TryResnapAfterLoad fires it once the current container is measured at
        // the new width, and repeats until the alignment check passes (#3923).
    }

#if IOS || MACCATALYST
    private static UIKit.UICollectionView? FindDescendantCollectionView(UIKit.UIView view)
    {
        foreach (var subview in view.Subviews)
        {
            if (subview is UIKit.UICollectionView collectionView)
            {
                return collectionView;
            }
            var found = FindDescendantCollectionView(subview);
            if (found != null)
            {
                return found;
            }
        }
        return null;
    }
#endif

    /// <summary>
    /// The index of <paramref name="unitId"/> inside the carousel collection,
    /// or -1 when missing — the same scan every unit-divided reader ran inline.
    /// </summary>
    public static int IndexOf<T>(IReadOnlyList<T> items, Func<T, int> idOf, int unitId)
    {
        for (var i = 0; i < items.Count; i++)
        {
            if (idOf(items[i]) == unitId)
            {
                return i;
            }
        }
        return -1;
    }

#if ANDROID
    private readonly SwipeNavigationTracker _swipe = new();
    private bool _readingDrag;
#endif

    /// <summary>
    /// The reader's appearing slot — attaches the raw-touch swipe settle on
    /// Android. Call once from the page's OnAppearing; a no-op elsewhere.
    /// </summary>
    public void Appearing()
    {
#if WINDOWS
        // The startup ShellContent swap never raises NavigatedTo on Windows,
        // while OnAppearing does run. Treat either lifecycle signal as reader
        // activation; otherwise the deferred native re-anchor never arms for
        // the first reader (#3923).
        _readerNavigated = true;
        HookWindowsResizeList();
        TryResnapAfterLoad();
#endif
#if ANDROID
        MainActivity.TouchStarted += OnTouchStarted;
        if (_actions.ArmUnreceivedPress != null)
        {
            MainActivity.SubscribeTouchDispatched(OnTouchDispatched);
        }
        MainActivity.TouchMoved += OnTouchMoved;
        MainActivity.TouchReleased += OnTouchReleased;
#endif
    }

    /// <summary>
    /// The reader's disappearing slot — releases the raw-touch plumbing and
    /// cancels any swipe/long-press left pending. Call once from the page's
    /// OnDisappearing; a no-op elsewhere.
    /// </summary>
    public void Disappearing()
    {
#if WINDOWS
        _readerNavigated = false;
        _postLoadResnapPending = false;
        DetachResnapLayout();
        UnhookWindowsResizeList();
#endif
#if ANDROID
        MainActivity.TouchStarted -= OnTouchStarted;
        if (_actions.ArmUnreceivedPress != null)
        {
            MainActivity.UnsubscribeTouchDispatched(OnTouchDispatched);
        }
        MainActivity.TouchMoved -= OnTouchMoved;
        MainActivity.TouchReleased -= OnTouchReleased;
        _swipe.Cancel();
        _readingDrag = false;
        LongPressBehavior.CancelAllPending();
#endif
    }

#if ANDROID
    private bool SwipeBlocked =>
        IsInitializing || _ui.LoadingOverlay.IsVisible || _ui.FanMenu.IsOpen ||
        (_actions.IsSwipeSuppressed?.Invoke() ?? false);

    private void OnTouchStarted(object? sender, TouchPosition position)
    {
        if (_readingDrag) { _actions.ReadingDragChanged?.Invoke(false); }
        _readingDrag = false;
        _swipe.Cancel();
        if (SwipeBlocked || !ContainsTouch(_ui.Carousel, position) || Excluded(_ui.SwipeExcluded, position) ||
            BibleOnSite.PerekIllustrationGallerySwipe.HitTest(position.X, position.Y) != null)
        {
            return;
        }
        _swipe.Begin(position, _ui.Carousel.Position);
    }

    private void OnTouchDispatched(object? sender, TouchPosition position)
    {
        if (SwipeBlocked || !ContainsTouch(_ui.Carousel, position) ||
            Excluded(_ui.SwipeExcluded, position) || Excluded(_ui.PressExcluded, position))
        {
            return;
        }

        _actions.ArmUnreceivedPress?.Invoke(position.X, position.Y);
    }

    private static bool Excluded(IReadOnlyList<VisualElement> surfaces, TouchPosition position) =>
        surfaces.Any(surface => ContainsTouch(surface, position));

    private static bool ContainsTouch(VisualElement element, TouchPosition position)
    {
        if (!element.IsVisible || element.Handler?.PlatformView is not Android.Views.View view)
        {
            return false;
        }

        if (!view.IsShown)
        {
            return false;
        }

        var location = new int[2];
        view.GetLocationOnScreen(location);
        return position.X >= location[0] && position.X < location[0] + view.Width &&
            position.Y >= location[1] && position.Y < location[1] + view.Height;
    }

    private void OnTouchMoved(object? sender, TouchPosition position)
    {
        var slop = _ui.Carousel.Handler?.PlatformView is Android.Views.View view
            ? Android.Views.ViewConfiguration.Get(view.Context!)?.ScaledTouchSlop ?? 12
            : 12;
        _swipe.Move(position, slop);
        if (!_readingDrag && _swipe.IsDragging)
        {
            _readingDrag = true;
            _actions.ReadingDragChanged?.Invoke(true);
        }
    }

    // Releases and native cancels/interruptions both arrive here: a cancel
    // mid-swipe can strand the carousel mid-offset just like a release, so
    // it settles the same way (#2469).
    private void OnTouchReleased(object? sender, TouchPosition position)
    {
        if (_readingDrag) { _actions.ReadingDragChanged?.Invoke(false); }
        _readingDrag = false;
        SettleSwipe(_swipe.Last ?? position);
    }

    private void SettleSwipe(TouchPosition position)
    {
        if (_ui.Carousel.Handler?.PlatformView is not Android.Views.View view)
        {
            return;
        }

        var configuration = Android.Views.ViewConfiguration.Get(view.Context!);
        var target = _swipe.End(position, view.Width, configuration?.ScaledTouchSlop ?? 12,
            configuration?.ScaledMinimumFlingVelocity ?? 50,
            view.LayoutDirection == Android.Views.LayoutDirection.Rtl, _actions.ItemCount());
        if (target is int index)
        {
            // Run after native dispatch, so an intercepted Up/Cancel cannot stop
            // the final snap. ScrollTo also resets MAUI's current snap target.
            _ui.Carousel.ScrollTo(index, position: ScrollToPosition.Center, animate: true);
        }
    }
#endif
}
