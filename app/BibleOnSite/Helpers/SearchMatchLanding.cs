using BibleOnSite.Controls;
using BibleOnSite.Models;

namespace BibleOnSite.Helpers;

/// <summary>
/// Platform-measured search-match landing primitives shared by the על הפרק
/// and פרשה על הפרק readers: a perush hit scrolls its note's match line just
/// below the toolbar (with its perush-name header kept in view), while a
/// pasuk hit pins its row at the top. Every method re-verifies against the
/// native list because a recycled or re-laid-out cell can silently undo an
/// earlier scroll (#2078, #2205).
/// </summary>
public static class SearchMatchLanding
{
    /// <summary>
    /// Target gap between the readable viewport's top edge and the landed match line.
    /// Large enough to keep the pasuk text and the perush-name header visible
    /// when the match sits near the note's start; deeper matches still land
    /// just below the toolbar. Tighter values let an early scroll push the
    /// name header offscreen before the visibility check settles (#2205).
    /// </summary>
    public static int MatchTopMargin { get; } = 96;

    /// <summary>
    /// Scrolls the pasuk row to the top of the list until the platform reports
    /// it actually arrived there. Returns the verification verdict: true only
    /// once the row is confirmed anchored (or, on platforms without a native
    /// position check, after enough scrolls were issued to trust the jump).
    /// </summary>
    public static (bool Landed, int PasukScrolls) LandOnPasukRow(CollectionView list, object item, int pasukScrolls)
    {
        // Scroll to the display item, not the logical Pasuk: the list's
        // ItemsSource holds display rows (שניים מקרא can duplicate
        // each pasuk), so a Pasuk target matched no row and the jump silently
        // failed.
        var anchored = IsItemAnchoredAtTop(list, item);
        pasukScrolls = AnchorPasukRow(list, item, pasukScrolls, anchored);
        // Platforms without a native position check accept the jump after a
        // few scroll issues instead of confirming the offset.
        return (anchored ?? pasukScrolls >= 4, pasukScrolls);
    }

    public static int AnchorPasukRow(CollectionView list, object item, int pasukScrolls) =>
        AnchorPasukRow(list, item, pasukScrolls, null);

    public static int AnchorPasukRow(CollectionView list, object item, int pasukScrolls, bool? anchored)
    {
        if (anchored != true && pasukScrolls < 60)
        {
            list.ScrollTo(item, position: ScrollToPosition.Start, animate: false);
            pasukScrolls++;
        }
        return pasukScrolls;
    }

    /// <summary>Positions the start of a verse below a toolbar that overlays the list.</summary>
    public static (bool Landed, int PasukScrolls) LandOnPasukRowBelowToolbar(
        CollectionView list, object item, VisualElement toolbar, VisualElement? dock, int pasukScrolls)
    {
        var canIssueScroll = pasukScrolls < 60;
#if ANDROID || IOS || MACCATALYST
        var alignment = TryAlignPasukBelowToolbar(list, item, toolbar, dock, canIssueScroll);
        if (alignment.HasValue)
        {
            return (alignment.Value, !alignment.Value && canIssueScroll ? pasukScrolls + 1 : pasukScrolls);
        }
#endif
        if (canIssueScroll)
        {
            // Realize the target row without pinning it under the overlay.
            list.ScrollTo(item, position: ScrollToPosition.Center, animate: false);
            pasukScrolls++;
        }
#if ANDROID || IOS || MACCATALYST
        // On measured platforms wait for the actual position, including after
        // a recycler relayout or a chapter heading becoming visible.
        return (false, pasukScrolls);
#else
        return (pasukScrolls >= 4, pasukScrolls);
#endif
    }

    // When the list cannot scroll any farther toward its end, keep the
    // currently visible row rather than asking for an impossible alignment.
    internal static double PasukAlignmentDelta(double rowTop, double targetTop, double viewportBottom,
        bool canScrollDown)
    {
        var delta = rowTop - targetTop;
        return Math.Abs(delta) <= 1 || (delta > 0 && rowTop < viewportBottom && !canScrollDown) ? 0 : delta;
    }

    internal static double ReadableViewportTop(double listTop, double toolbarBottom) =>
        Math.Max(listTop, toolbarBottom);

    internal static double ReadableViewportBottom(double listBottom, double dockTop, double dockClearance = 0) =>
        dockTop < listBottom ? dockTop - dockClearance : listBottom;

    internal static bool NameAndMatchFitInViewport(double gap, double top, double bottom, double margin) =>
        gap <= bottom - top - margin;

    internal static bool MatchIsReadable(
        double matchTop, double matchBottom, double top, double bottom, double alignmentTolerance) =>
        matchTop >= top && matchTop <= bottom &&
        (matchBottom <= bottom ||
            (matchBottom - matchTop > bottom - top && matchTop <= top + alignmentTolerance));

    internal static double MatchTargetTop(double matchHeight, double top, double bottom, double margin,
        double alignmentTolerance) =>
        Math.Clamp(bottom - matchHeight - alignmentTolerance, top, top + margin);

#if ANDROID || IOS || MACCATALYST
    private static bool? TryAlignPasukBelowToolbar(CollectionView list, object item, VisualElement toolbar,
        VisualElement? dock, bool canIssueScroll)
    {
#if ANDROID
        // The adapter index can include the collection header. Match the
        // realized row by its binding instead.
        var row = list.GetVisualTreeDescendants().OfType<ReaderCellBorder>()
            .FirstOrDefault(cell => ReferenceEquals(cell.BindingContext, item));

        if (row?.Handler?.PlatformView is not Android.Views.View rowView || rowView.Height <= 0 ||
            toolbar.Handler?.PlatformView is not Android.Views.View { Height: > 0 } ||
            list.Handler?.PlatformView is not AndroidX.RecyclerView.Widget.RecyclerView recycler)
        {
            return null;
        }

        var rowLocation = new int[2];
        var listLocation = new int[2];
        rowView.GetLocationOnScreen(rowLocation);
        recycler.GetLocationOnScreen(listLocation);
        var delta = PasukAlignmentDelta(rowLocation[1], AndroidViewportTop(listLocation[1], toolbar),
            AndroidViewportBottom(listLocation[1] + recycler.Height, dock), recycler.CanScrollVertically(1));
        if (delta != 0 && canIssueScroll && !recycler.IsComputingLayout)
        {
            recycler.ScrollBy(0, (int)Math.Round(delta));
        }
#else
        if (toolbar.Handler?.PlatformView is not UIKit.UIView barView || barView.Bounds.Height <= 0 ||
            GetNativeReaderCollection(list) is not { Window: not null } collection || collection.Bounds.Height <= 0)
        {
            return false;
        }

        // These lists are flat. MAUI's Apple collection header is a
        // supplementary view, so the item index maps directly to section zero.
        var index = IndexOfItem(list, item);
        if (index < 0 || collection.NumberOfSections() == 0 || index >= collection.NumberOfItemsInSection(0))
        {
            return false;
        }

        using var path = Foundation.NSIndexPath.FromItemSection(index, 0);
        if (collection.IndexPathsForVisibleItems?.Any(visible => visible.Section == 0 && visible.Item == index) != true ||
            collection.CellForItem(path) is not { } nativeCell)
        {
            if (canIssueScroll)
            {
#if MACCATALYST
                // MAUI records the scroll so it can restore the target after a window resize.
                list.ScrollTo(index, position: ScrollToPosition.Center, animate: false);
#else
                collection.ScrollToItem(path, UIKit.UICollectionViewScrollPosition.CenteredVertically, false);
#endif
            }
            return false;
        }

        // MAUI can keep a row in its managed tree while UIKit recycles it.
        // Measure only a row still hosted by the visible cell for this index.
        var rowView = list.GetVisualTreeDescendants().OfType<ReaderCellBorder>()
            .Where(row => ReferenceEquals(row.BindingContext, item))
            .Select(row => row.Handler?.PlatformView as UIKit.UIView)
            .FirstOrDefault(view => view is not null && view.Bounds.Height > 0 && view.IsDescendantOfView(nativeCell));
        if (rowView is null)
        {
            return false;
        }

        var offset = collection.ContentOffset.Y;
        var insets = collection.AdjustedContentInset;
        var min = -insets.Top;
        var max = Math.Max(min, collection.ContentSize.Height - collection.Bounds.Height + insets.Bottom);
        var rowTop = rowView.ConvertPointToView(new CoreGraphics.CGPoint(0, 0), collection).Y;
        var delta = PasukAlignmentDelta(rowTop, AppleViewportTop(offset + insets.Top, collection, toolbar),
            AppleViewportBottom(offset + collection.Bounds.Height - insets.Bottom, collection, dock), offset < max - 1);
        if (delta != 0 && canIssueScroll)
        {
            collection.SetContentOffset(new CoreGraphics.CGPoint(
                collection.ContentOffset.X, Math.Clamp(offset + delta, min, max)), false);
        }
#endif
        return delta == 0;
    }
#endif

#if ANDROID
    private static double AndroidViewportTop(int listTop, VisualElement? toolbar)
    {
        if (toolbar is not { IsVisible: true, Handler.PlatformView: Android.Views.View { Height: > 0 } barView })
        {
            return listTop;
        }
        var barLocation = new int[2];
        barView.GetLocationOnScreen(barLocation);
        return ReadableViewportTop(listTop, barLocation[1] + barView.Height);
    }

    private static double AndroidViewportBottom(int listBottom, VisualElement? dock, double dockClearance = 0)
    {
        if (dock is not { IsVisible: true, Handler.PlatformView: Android.Views.View { Height: > 0 } dockView })
        {
            return listBottom;
        }
        var dockLocation = new int[2];
        dockView.GetLocationOnScreen(dockLocation);
        return ReadableViewportBottom(listBottom, dockLocation[1], dockClearance);
    }
#elif IOS || MACCATALYST
    private static double AppleViewportTop(double listTop, UIKit.UICollectionView collection, VisualElement? toolbar)
    {
        if (toolbar is not { IsVisible: true, Handler.PlatformView: UIKit.UIView barView } || barView.Bounds.Height <= 0)
        {
            return listTop;
        }
        var barBottom = barView.ConvertPointToView(new CoreGraphics.CGPoint(0, barView.Bounds.Height), collection).Y;
        return ReadableViewportTop(listTop, barBottom);
    }

    private static double AppleViewportBottom(double listBottom, UIKit.UICollectionView collection, VisualElement? dock,
        double dockClearance = 0)
    {
        if (dock is not { IsVisible: true, Handler.PlatformView: UIKit.UIView dockView } || dockView.Bounds.Height <= 0)
        {
            return listBottom;
        }
        var dockTop = dockView.ConvertPointToView(new CoreGraphics.CGPoint(0, 0), collection).Y;
        return ReadableViewportBottom(listBottom, dockTop, dockClearance);
    }
#endif

    /// <summary>Verdict of a perush match-scroll frame.</summary>
    public enum PerushLanding
    {
        /// <summary>The note row is not realized yet — keep anchoring the pasuk row.</summary>
        NotReady,
        /// <summary>A match scroll is in play but the line is not verified visible yet.</summary>
        Engaged,
        /// <summary>The match line sits inside the viewport (or is trusted to).</summary>
        Landed,
    }

    /// <summary>
    /// Finds the realized <see cref="HtmlView"/> bound to the matched note
    /// display, sets its normalized match span, and scrolls the pasuk list so
    /// the match lands just below the toolbar — re-issuing the scroll on every
    /// call until the match line verifies inside the viewport, because a
    /// recycled/re-laid-out cell can silently undo an earlier scroll.
    /// </summary>
    public static PerushLanding TryLandOnPerushMatch(CollectionView list, PerushNoteDisplay display, SearchMatchSpan span) =>
        TryLandOnPerushMatch(list, display, span, null, null);

    /// <summary>Verifies and scrolls a commentary result in the unobstructed area of the list.</summary>
    public static PerushLanding TryLandOnPerushMatch(
        CollectionView list, PerushNoteDisplay display, SearchMatchSpan span, VisualElement? toolbar, VisualElement? dock)
    {
        var htmlView = list.GetVisualTreeDescendants().OfType<HtmlView>()
            .FirstOrDefault(view => ReferenceEquals(view.BindingContext, display));
        if (htmlView == null)
        {
            return PerushLanding.NotReady; // Note views for this pasuk are not realized yet.
        }
        if (!htmlView.HasSearchMatch)
        {
            htmlView.SearchMatchStart = span.Start;
            htmlView.SearchMatchLength = span.Length;
        }
        var visible = MatchVisibilityProbe(list, htmlView, toolbar, dock);
        // The landing is only complete when the perush-name header shares the
        // viewport with the match — visibility of the match line alone can
        // leave the header scrolled offscreen (#2205).
        var nameLabel = FindPerushNameLabel(list, display);
        var nameVisible = nameLabel == null ? null : ElementVisibilityProbe(list, nameLabel, toolbar, dock);
        if (visible == true && nameVisible != false)
        {
            return PerushLanding.Landed;
        }
        // The match is in view but its perush-name header is offscreen. When
        // both can share the viewport, scroll the header in and re-verify.
        // When they cannot (a very long pasuk), the match-only landing is the
        // final state — re-pinning the match every frame would never settle.
        // A null fit means the label's platform view is still attaching — stay
        // engaged one more frame instead of accepting a headerless landing.
        if (visible == true && nameVisible == false)
        {
            var fits = NameFitProbe(list, htmlView, nameLabel!, toolbar, dock);
            if (fits == true)
            {
                NameScroller(list, nameLabel!, toolbar);
            }
            // Fit the header in and re-verify next frame; an unmeasurable fit
            // (platform view still attaching) also stays engaged. Only a
            // proven non-fit accepts the match-only landing.
            return fits == false ? PerushLanding.Landed : PerushLanding.Engaged;
        }
        if (!ListScroller(list, htmlView, toolbar, dock))
        {
            // The scroll primitives are not ready (no layout yet). When the
            // platform cannot verify visibility we still report Engaged so
            // the pasuk-row anchoring does not fight the pending scroll.
            return visible == null ? PerushLanding.Engaged : PerushLanding.NotReady;
        }
        // Verified platforms re-check visibility next frame; unverifiable
        // platforms trust the issued scroll.
        return visible == null ? PerushLanding.Landed : PerushLanding.Engaged;
    }

    // Platform measurement and scroll seams. Off-device builds always measure
    // null, so tests substitute these to drive the verified-visibility verdict
    // paths; production keeps the platform implementations.
    internal static Func<CollectionView, HtmlView, VisualElement?, VisualElement?, bool?> MatchVisibilityProbe { get; set; } = IsMatchLineVisible;
    internal static Func<CollectionView, VisualElement, VisualElement?, VisualElement?, bool?> ElementVisibilityProbe { get; set; } = IsElementVisible;
    internal static Func<CollectionView, HtmlView, Label, VisualElement?, VisualElement?, bool?> NameFitProbe { get; set; } = NameAndMatchFit;
    internal static Func<CollectionView, Label, VisualElement?, bool> NameScroller { get; set; } = ScrollNameToMargin;
    internal static Func<CollectionView, HtmlView, VisualElement?, VisualElement?, bool> ListScroller { get; set; } = ScrollListToMatch;

    /// <summary>
    /// Finds the <see cref="Label"/> carrying the perush name bound to the same
    /// note display as the matched <see cref="HtmlView"/> — both realize
    /// together inside one cell of the notes template.
    /// </summary>
    private static Label? FindPerushNameLabel(CollectionView list, PerushNoteDisplay display)
    {
        return list.GetVisualTreeDescendants().OfType<Label>()
            .FirstOrDefault(label =>
                label.AutomationId == "InlinePerushName" &&
                ReferenceEquals(label.BindingContext, display));
    }

    /// <summary>
    /// True when the element's center is inside the list viewport; false when
    /// it is not; null when the platform cannot measure it. Center-based to
    /// match what e2e visibility checks accept.
    /// </summary>
    private static bool? IsElementVisible(
        CollectionView list, VisualElement element, VisualElement? toolbar, VisualElement? dock)
    {
#if ANDROID
        if (element.Handler?.PlatformView is not Android.Views.View view ||
            list.Handler?.PlatformView is not AndroidX.RecyclerView.Widget.RecyclerView recycler)
        {
            return false;
        }
        var viewPos = new int[2];
        var listPos = new int[2];
        view.GetLocationOnScreen(viewPos);
        recycler.GetLocationOnScreen(listPos);
        var centerY = viewPos[1] + view.Height / 2;
        return centerY >= AndroidViewportTop(listPos[1], toolbar)
            && centerY <= AndroidViewportBottom(listPos[1] + recycler.Height, dock, 1);
#elif IOS || MACCATALYST
        if (element.Handler?.PlatformView is not UIKit.UIView view ||
            GetNativeReaderCollection(list) is not { } collection)
        {
            return false;
        }
        var point = view.ConvertPointToView(
            new CoreGraphics.CGPoint(0, view.Bounds.Height / 2), collection);
        var top = collection.ContentOffset.Y;
        var bottom = AppleViewportBottom(top + collection.Bounds.Height - collection.AdjustedContentInset.Top, collection, dock, 1);
        return point.Y >= AppleViewportTop(top, collection, toolbar) && point.Y <= bottom;
#else
        _ = list; // No measurement without the platform views.
        _ = element;
        _ = toolbar;
        _ = dock;
        return null;
#endif
    }

    /// <summary>
    /// Whether the perush-name header and the match line can share the viewport
    /// once the header lands <see cref="MatchTopMargin"/> below the readable viewport's top;
    /// null when either side cannot be measured on this platform.
    /// </summary>
    private static bool? NameAndMatchFit(
        CollectionView list, HtmlView htmlView, Label nameLabel, VisualElement? toolbar, VisualElement? dock)
    {
#if ANDROID
        if (htmlView.Handler?.PlatformView is not Android.Views.View noteView ||
            nameLabel.Handler?.PlatformView is not Android.Views.View labelView ||
            list.Handler?.PlatformView is not AndroidX.RecyclerView.Widget.RecyclerView recycler)
        {
            return null;
        }
        var notePos = new int[2];
        var labelPos = new int[2];
        var listPos = new int[2];
        noteView.GetLocationOnScreen(notePos);
        labelView.GetLocationOnScreen(labelPos);
        recycler.GetLocationOnScreen(listPos);
        var density = noteView.Resources?.DisplayMetrics?.Density ?? 1f;
        var top = AndroidViewportTop(listPos[1], toolbar);
        var listBottom = listPos[1] + recycler.Height;
        var bottom = AndroidViewportBottom(listBottom, dock, density);
        if (GetMatchBounds(htmlView, bottom < listBottom) is not { } match)
        {
            return null;
        }
        var gap = notePos[1] + match.Bottom * density - labelPos[1];
        return NameAndMatchFitInViewport(gap, top, bottom, MatchTopMargin * density);
#elif IOS || MACCATALYST
        if (htmlView.Handler?.PlatformView is not UIKit.UIView noteView ||
            nameLabel.Handler?.PlatformView is not UIKit.UIView labelView ||
            GetNativeReaderCollection(list) is not { } collection)
        {
            return null;
        }
        var top = collection.ContentOffset.Y;
        var listBottom = top + collection.Bounds.Height - collection.AdjustedContentInset.Top;
        var bottom = AppleViewportBottom(listBottom, collection, dock, 1);
        if (GetMatchBounds(htmlView, bottom < listBottom) is not { } match)
        {
            return null;
        }
        var matchEndY = noteView.ConvertPointToView(new CoreGraphics.CGPoint(0, match.Bottom), collection).Y;
        var nameY = labelView.ConvertPointToView(new CoreGraphics.CGPoint(0, 0), collection).Y;
        return NameAndMatchFitInViewport(matchEndY - nameY, AppleViewportTop(top, collection, toolbar), bottom, MatchTopMargin);
#else
        _ = list;
        _ = htmlView;
        _ = nameLabel;
        _ = toolbar;
        _ = dock;
        return null;
#endif
    }

    /// <summary>
    /// Scrolls the list so the perush-name header lands
    /// <see cref="MatchTopMargin"/> below the readable viewport's top, exposing the header
    /// while keeping the match inside the viewport.
    /// </summary>
    private static bool ScrollNameToMargin(CollectionView list, Label nameLabel, VisualElement? toolbar)
    {
#if ANDROID
        if (nameLabel.Handler?.PlatformView is not Android.Views.View labelView ||
            list.Handler?.PlatformView is not AndroidX.RecyclerView.Widget.RecyclerView recycler)
        {
            return false;
        }
        var labelPos = new int[2];
        var listPos = new int[2];
        labelView.GetLocationOnScreen(labelPos);
        recycler.GetLocationOnScreen(listPos);
        var density = labelView.Resources?.DisplayMetrics?.Density ?? 1f;
        recycler.ScrollBy(0, (int)(labelPos[1] - AndroidViewportTop(listPos[1], toolbar) - MatchTopMargin * density));
        return true;
#elif IOS || MACCATALYST
        if (nameLabel.Handler?.PlatformView is not UIKit.UIView labelView ||
            GetNativeReaderCollection(list) is not { } collection)
        {
            return false;
        }
        var point = labelView.ConvertPointToView(new CoreGraphics.CGPoint(0, 0), collection);
        var top = collection.ContentOffset.Y;
        var target = point.Y - MatchTopMargin - (AppleViewportTop(top, collection, toolbar) - top);
        var min = -collection.AdjustedContentInset.Top;
        var max = Math.Max(min, collection.ContentSize.Height - collection.Bounds.Height + collection.AdjustedContentInset.Bottom);
        collection.SetContentOffset(
            new CoreGraphics.CGPoint(collection.ContentOffset.X, Math.Clamp(target, min, max)), false);
        return true;
#else
        _ = list;
        _ = nameLabel;
        _ = toolbar;
        return true;
#endif
    }

    /// <summary>
    /// True when the row bound to <paramref name="item"/> is the first visible
    /// row of the list; false when it is not; null when the platform has no
    /// native position check and the verdict cannot be verified.
    /// </summary>
    private static bool? IsItemAnchoredAtTop(CollectionView list, object item)
    {
#if ANDROID
        if (list.Handler?.PlatformView is AndroidX.RecyclerView.Widget.RecyclerView recycler &&
            recycler.GetLayoutManager() is AndroidX.RecyclerView.Widget.LinearLayoutManager layout)
        {
            var index = IndexOfItem(list, item);
            return index >= 0 && layout.FindFirstVisibleItemPosition() == index;
        }
        return false;
#elif IOS || MACCATALYST
        if (GetNativeReaderCollection(list) is { } collection)
        {
            var index = IndexOfItem(list, item);
            var paths = collection.IndexPathsForVisibleItems;
            return index >= 0 && paths is { Length: > 0 } && paths.Min(path => (int)path.Item) == index;
        }
        return false;
#else
        _ = list; // No native position check on this platform.
        _ = item;
        return null;
#endif
    }

    /// <summary>
    /// True when the match line of the note view is inside the list viewport;
    /// false when it is not; null when the platform cannot measure it.
    /// </summary>
    private static bool? IsMatchLineVisible(
        CollectionView list, HtmlView htmlView, VisualElement? toolbar, VisualElement? dock)
    {
#if ANDROID
        if (htmlView.Handler?.PlatformView is not Android.Views.View noteView ||
            list.Handler?.PlatformView is not AndroidX.RecyclerView.Widget.RecyclerView recycler)
        {
            return false;
        }
        var viewPos = new int[2];
        var listPos = new int[2];
        noteView.GetLocationOnScreen(viewPos);
        recycler.GetLocationOnScreen(listPos);
        var density = noteView.Resources?.DisplayMetrics?.Density ?? 1f;
        var listBottom = listPos[1] + recycler.Height;
        var bottom = AndroidViewportBottom(listBottom, dock);
        if (GetMatchBounds(htmlView, bottom < listBottom) is not { } match)
        {
            return false;
        }
        return MatchIsReadable(viewPos[1] + match.Top * density, viewPos[1] + match.Bottom * density,
            AndroidViewportTop(listPos[1], toolbar), bottom - density, density);
#elif IOS || MACCATALYST
        if (htmlView.Handler?.PlatformView is not UIKit.UIView noteView ||
            GetNativeReaderCollection(list) is not { } collection)
        {
            return false;
        }
        var top = collection.ContentOffset.Y;
        var listBottom = top + collection.Bounds.Height - collection.AdjustedContentInset.Top;
        var bottom = AppleViewportBottom(listBottom, collection, dock, 1);
        if (GetMatchBounds(htmlView, bottom < listBottom) is not { } match)
        {
            return false;
        }
        var matchStartY = noteView.ConvertPointToView(new CoreGraphics.CGPoint(0, match.Top), collection).Y;
        var matchEndY = noteView.ConvertPointToView(new CoreGraphics.CGPoint(0, match.Bottom), collection).Y;
        return MatchIsReadable(matchStartY, matchEndY, AppleViewportTop(top, collection, toolbar), bottom, 1);
#else
        _ = list; // No measurement without the platform views.
        _ = htmlView;
        _ = toolbar;
        _ = dock;
        return null;
#endif
    }

#if ANDROID || IOS || MACCATALYST
    private static (double Top, double Bottom)? GetMatchBounds(HtmlView htmlView, bool dockOverlaps) =>
        dockOverlaps ? htmlView.GetSearchMatchBounds() :
            htmlView.GetSearchMatchTop() is { } start ? (start, start) : null;
#endif

#if IOS || MACCATALYST
    // Optimized MAUI handlers expose the controller's UIView. Accept both a
    // collection root and a collection nested inside that native view.
    public static UIKit.UICollectionView? GetNativeReaderCollection(CollectionView? list) =>
        list?.Handler?.PlatformView switch
        {
            UIKit.UICollectionView collection => collection,
            UIKit.UIView view => FindDescendantCollectionView(view),
            _ => null
        };

    private static UIKit.UICollectionView? FindDescendantCollectionView(UIKit.UIView view)
    {
        foreach (var child in view.Subviews)
        {
            if (child is UIKit.UICollectionView collection)
            {
                return collection;
            }
            if (FindDescendantCollectionView(child) is { } nested)
            {
                return nested;
            }
        }
        return null;
    }
#endif

    public static int IndexOfItem(CollectionView list, object item)
    {
        var index = 0;
        foreach (var entry in list.ItemsSource?.Cast<object>() ?? [])
        {
            if (ReferenceEquals(entry, item))
            {
                return index;
            }
            index++;
        }
        return -1;
    }

    private static bool ScrollListToMatch(CollectionView list, HtmlView htmlView, VisualElement? toolbar, VisualElement? dock)
    {
#if ANDROID
        if (htmlView.Handler?.PlatformView is not Android.Views.View noteView ||
            list.Handler?.PlatformView is not AndroidX.RecyclerView.Widget.RecyclerView recycler)
        {
            return false;
        }
        var viewPos = new int[2];
        var listPos = new int[2];
        noteView.GetLocationOnScreen(viewPos);
        recycler.GetLocationOnScreen(listPos);
        var density = noteView.Resources?.DisplayMetrics?.Density ?? 1f;
        var top = AndroidViewportTop(listPos[1], toolbar);
        var listBottom = listPos[1] + recycler.Height;
        var bottom = AndroidViewportBottom(listBottom, dock, density);
        var dockOverlaps = bottom < listBottom;
        if (GetMatchBounds(htmlView, dockOverlaps) is not { } match)
        {
            return false;
        }
        var margin = MatchTopMargin * density;
        var targetTop = dockOverlaps
            ? MatchTargetTop((match.Bottom - match.Top) * density, top, bottom, margin, density)
            : top + margin;
        var delta = viewPos[1] + match.Top * density - targetTop;
        recycler.ScrollBy(0, dockOverlaps ? (int)Math.Floor(delta) : (int)delta);
        return true;
#elif IOS || MACCATALYST
        if (htmlView.Handler?.PlatformView is not UIKit.UIView noteView ||
            GetNativeReaderCollection(list) is not { } collection)
        {
            return false;
        }
        var top = collection.ContentOffset.Y;
        var readableTop = AppleViewportTop(top, collection, toolbar);
        var listBottom = top + collection.Bounds.Height - collection.AdjustedContentInset.Top;
        var bottom = AppleViewportBottom(listBottom, collection, dock, 1);
        var dockOverlaps = bottom < listBottom;
        if (GetMatchBounds(htmlView, dockOverlaps) is not { } match)
        {
            return false;
        }
        // Scroll-view coordinates are content space, so the converted point is
        // already a content offset.
        var matchStartY = noteView.ConvertPointToView(new CoreGraphics.CGPoint(0, match.Top), collection).Y;
        var targetTop = dockOverlaps
            ? MatchTargetTop(match.Bottom - match.Top, readableTop, bottom, MatchTopMargin, 1)
            : readableTop + MatchTopMargin;
        var target = matchStartY - targetTop + top;
        var min = -collection.AdjustedContentInset.Top;
        var max = Math.Max(min, collection.ContentSize.Height - collection.Bounds.Height + collection.AdjustedContentInset.Bottom);
        collection.SetContentOffset(
            new CoreGraphics.CGPoint(collection.ContentOffset.X, Math.Clamp(target, min, max)), false);
        return true;
#else
        // No per-line measurement on this platform: the pasuk-row scroll is the landing.
        _ = list;
        _ = htmlView;
        _ = toolbar;
        _ = dock;
        return true;
#endif
    }
}
