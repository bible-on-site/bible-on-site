using BibleOnSite.Helpers;
using Microsoft.Maui;
using Microsoft.Maui.Controls;
using Microsoft.Maui.Graphics;
using Moq;

namespace BibleOnSite.Tests.Helpers;

/// <summary>
/// Managed-only paths of <see cref="ReaderScrollTop"/>: resolving the realized
/// scroll surface of the carousel's current unit, issuing the animated
/// scroll-to-start, and the reduced-motion preference seam (#2624).
/// </summary>
public class ReaderScrollTopTests
{
    [Fact]
    public void ExplicitTopLevelList_ScrollsWithoutAUnitBindingContext()
    {
        var list = Realize(new CollectionView { BindingContext = new object(), ItemsSource = new[] { "first", "last" } });
        ScrollToRequestEventArgs? request = null;
        list.ScrollToRequested += (_, args) => request = args;

        ReaderScrollTop.ScrollListToStart(list).Should().BeTrue();

        request.Should().NotBeNull();
        request!.Index.Should().Be(0);
        request.ScrollToPosition.Should().Be(ScrollToPosition.Start);
    }

    [Fact]
    public void ExplicitTopLevelList_EmptyOrUnrealizedListDoesNotIssueAScroll()
    {
        var list = new CollectionView { ItemsSource = new[] { "first" } };
        ReaderScrollTop.ScrollListToStart(list).Should().BeFalse();
        Realize(list);
        list.IsVisible = false;
        ReaderScrollTop.ScrollListToStart(list).Should().BeFalse();
        list.IsVisible = true;
        list.ItemsSource = Array.Empty<string>();
        ReaderScrollTop.ScrollListToStart(list).Should().BeFalse();
    }

    [Fact]
    public void ScrollToItem_ScrollsTheListToTheItem()
    {
        var item = new object();
        var list = Realize(new CollectionView
        {
            ItemsSource = new List<object> { new(), item }
        });
        ScrollToRequestEventArgs? request = null;
        list.ScrollToRequested += (_, e) => request = e;

        ReaderScrollTop.ScrollToItem(list, item).Should().BeTrue();

        request.Should().NotBeNull();
        request!.Item.Should().Be(item);
        request.ScrollToPosition.Should().Be(ScrollToPosition.MakeVisible,
            "the spoken row only needs to come into view (#3728)");
    }

    [Fact]
    public void ScrollToItem_NullOrUnrealizedSurface_IsAHarmlessNoOp()
    {
        ReaderScrollTop.ScrollToItem(null, new object()).Should().BeFalse();

        var list = new CollectionView { ItemsSource = new[] { "first" } };
        ReaderScrollTop.ScrollToItem(list, "first").Should().BeFalse();

        Realize(list);
        ReaderScrollTop.ScrollToItem(list, null).Should().BeFalse();

        list.IsVisible = false;
        ReaderScrollTop.ScrollToItem(list, "first").Should().BeFalse();
    }

    private static readonly object CurrentUnit = new();
    private static readonly object NeighborUnit = new();

    /// <summary>
    /// Attaches a mocked handler and allocates a size so the surface satisfies
    /// the realized-laid-out checks — the same conditions a live carousel item
    /// view meets once the platform realizes and arranges it.
    /// </summary>
    private static T Realize<T>(T element) where T : VisualElement
    {
        element.Handler = new Mock<IViewHandler>().Object;
        element.Arrange(new Rect(0, 0, 320, 640));
        return element;
    }

    /// <summary>
    /// Builds the visual sub-tree of one realized carousel item: the item root
    /// binds the unit, and the pasukim list plus the תיקון קוראים surface
    /// inherit that BindingContext — matching the reader item templates.
    /// </summary>
    private static Grid RealizedItem(object unit, bool tikkun, out CollectionView list, out ScrollView tikkunView)
    {
        var item = new Grid { BindingContext = unit };
        list = Realize(new CollectionView
        {
            BindingContext = unit,
            IsVisible = !tikkun,
            ItemsSource = new List<object> { new(), new() }
        });
        tikkunView = Realize(new ScrollView
        {
            BindingContext = unit,
            IsVisible = tikkun
        });
        item.AddLogicalChild(list);
        item.AddLogicalChild(tikkunView);
        return item;
    }

    [Fact]
    public void ScrollCurrentUnitToStart_ScrollsTheCurrentUnitsListToItsFirstRow()
    {
        var root = new Grid();
        root.AddLogicalChild(RealizedItem(CurrentUnit, tikkun: false, out var list, out _));
        ScrollToRequestEventArgs? request = null;
        list.ScrollToRequested += (_, e) => request = e;

        ReaderScrollTop.ScrollCurrentUnitToStart(root, CurrentUnit).Should().BeTrue();

        request.Should().NotBeNull();
        request!.Index.Should().Be(0, "the first row lands at the top beneath the unit header");
        request.ScrollToPosition.Should().Be(ScrollToPosition.Start);
        request.IsAnimated.Should().BeTrue("reselecting the tab animates rather than jumping");
    }

    [Fact]
    public void ScrollCurrentUnitToStart_DoesNotUseTheFirstVerseWhenTheListHasAHeader()
    {
        var root = new Grid();
        root.AddLogicalChild(RealizedItem(CurrentUnit, tikkun: false, out var list, out _));
        list.Header = new Label { Text = "Chapter heading" };
        var requests = 0;
        list.ScrollToRequested += (_, _) => requests++;

        ReaderScrollTop.ScrollCurrentUnitToStart(root, CurrentUnit).Should().BeFalse(
            "there is no native viewport in the managed test");

        requests.Should().Be(0, "the header sits above item zero");
    }

    [Fact]
    public void ScrollCurrentUnitToStart_ScrollsTheTikkunSurfaceWhenItIsVisible()
    {
        var root = new Grid();
        root.AddLogicalChild(RealizedItem(CurrentUnit, tikkun: true, out var list, out var tikkunView));
        var listRequests = 0;
        list.ScrollToRequested += (_, _) => listRequests++;
        ScrollToRequestedEventArgs? request = null;
        tikkunView.ScrollToRequested += (_, e) => request = e;

        ReaderScrollTop.ScrollCurrentUnitToStart(root, CurrentUnit).Should().BeTrue();

        request.Should().NotBeNull();
        request!.ScrollX.Should().Be(0);
        request.ScrollY.Should().Be(0);
        request.ShouldAnimate.Should().BeTrue();
        listRequests.Should().Be(0, "the hidden pasukim list must not be scrolled while תיקון קוראים shows");
    }

    [Fact]
    public void ScrollCurrentUnitToStart_DoesNotScrollANeighboursRealizedList()
    {
        var root = new Grid();
        // Only the neighbour's item is realized — a swipe recycled the current
        // unit's view away, so there is nothing safe to scroll.
        root.AddLogicalChild(RealizedItem(NeighborUnit, tikkun: false, out var neighbor, out _));
        var scrolled = 0;
        neighbor.ScrollToRequested += (_, _) => scrolled++;

        ReaderScrollTop.ScrollCurrentUnitToStart(root, CurrentUnit).Should().BeFalse();
        scrolled.Should().Be(0);
    }

    [Fact]
    public void ScrollCurrentUnitToStart_SkipsUnrealizedSurfaces()
    {
        var root = new Grid();
        // Bound to the current unit but never realized: no handler, no size.
        root.AddLogicalChild(new CollectionView
        {
            BindingContext = CurrentUnit,
            ItemsSource = new List<object> { new() }
        });

        ReaderScrollTop.ScrollCurrentUnitToStart(root, CurrentUnit).Should().BeFalse();
    }

    [Fact]
    public void ScrollCurrentUnitToStart_NullUnit_IsAHarmlessNoOp()
    {
        var root = new Grid();
        root.AddLogicalChild(RealizedItem(CurrentUnit, tikkun: false, out _, out _));

        ReaderScrollTop.ScrollCurrentUnitToStart(root, null).Should().BeFalse();
    }

    [Fact]
    public void ScrollCurrentUnitToStart_RepeatedTapsReissueTheSameScroll()
    {
        var root = new Grid();
        root.AddLogicalChild(RealizedItem(CurrentUnit, tikkun: false, out var list, out _));
        var requests = 0;
        list.ScrollToRequested += (_, _) => requests++;

        ReaderScrollTop.ScrollCurrentUnitToStart(root, CurrentUnit);
        ReaderScrollTop.ScrollCurrentUnitToStart(root, CurrentUnit).Should().BeTrue();

        requests.Should().Be(2, "tapping again at the top is a harmless repeat of the same scroll");
    }

    [Fact]
    public void ScrollCurrentUnitToStart_WithoutAnimationPreference_JumpsInstantly()
    {
        var restore = ReaderScrollTop.AnimateScroll;
        ReaderScrollTop.AnimateScroll = () => false;
        try
        {
            var root = new Grid();
            root.AddLogicalChild(RealizedItem(CurrentUnit, tikkun: false, out var list, out _));
            ScrollToRequestEventArgs? request = null;
            list.ScrollToRequested += (_, e) => request = e;

            ReaderScrollTop.ScrollCurrentUnitToStart(root, CurrentUnit).Should().BeTrue();
            request.Should().NotBeNull();
            request!.IsAnimated.Should().BeFalse("the platform reduced-motion preference suppresses the animation");
        }
        finally
        {
            ReaderScrollTop.AnimateScroll = restore;
        }
    }

    [Fact]
    public async Task ConfirmScrollLandedAsync_AtRest_ReturnsWithoutReissuing()
    {
        var tikkunView = Realize(new ScrollView { BindingContext = CurrentUnit, IsVisible = true });
        var requests = 0;
        tikkunView.ScrollToRequested += (_, _) => requests++;

        await ReaderScrollTop.ConfirmScrollLandedAsync(tikkunView, CurrentUnit, animate: true);

        requests.Should().Be(0, "a surface already at its start needs no retry");
    }

    [Fact]
    public async Task ConfirmScrollLandedAsync_UnrealizedSurface_ReturnsImmediately()
    {
        var restore = ReaderScrollTop.IsAtStart;
        ReaderScrollTop.IsAtStart = _ => false;
        try
        {
            // No handler and no layout: the confirm loop treats the view as
            // gone and stops rather than reissuing onto a recycled surface.
            var tikkunView = new ScrollView { BindingContext = CurrentUnit, IsVisible = true };

            await ReaderScrollTop.ConfirmScrollLandedAsync(tikkunView, CurrentUnit, animate: true);
        }
        finally
        {
            ReaderScrollTop.IsAtStart = restore;
        }
    }

    [Fact]
    public async Task ConfirmScrollLandedAsync_StillScrolled_ReissuesUntilTheWindowEnds()
    {
        var restoreStart = ReaderScrollTop.IsAtStart;
        var restoreDispatch = ReaderScrollTop.DispatchReissue;
        ReaderScrollTop.IsAtStart = _ => false;
        ReaderScrollTop.DispatchReissue = (_, action) => action();
        try
        {
            var tikkunView = Realize(new ScrollView { BindingContext = CurrentUnit, IsVisible = true });
            var requests = 0;
            tikkunView.ScrollToRequested += (_, _) => requests++;

            await ReaderScrollTop.ConfirmScrollLandedAsync(tikkunView, CurrentUnit, animate: true);

            requests.Should().BeGreaterThan(0,
                "a platform scroller that reclaims the position gets the jump reissued");
        }
        finally
        {
            ReaderScrollTop.IsAtStart = restoreStart;
            ReaderScrollTop.DispatchReissue = restoreDispatch;
        }
    }

    [Fact]
    public void ReissueIfOwned_ReboundSurface_DoesNotScroll()
    {
        var tikkunView = Realize(new ScrollView { BindingContext = NeighborUnit, IsVisible = true });
        var requests = 0;
        tikkunView.ScrollToRequested += (_, _) => requests++;

        ReaderScrollTop.ReissueIfOwned(tikkunView, CurrentUnit, animate: true);

        requests.Should().Be(0, "a view recycled onto a neighbour unit must not be scrolled");
    }

#if DEBUG
    [Fact]
    public void NoteScrollOffset_ProbeMirrorsTheOffsetIntoTheDescription()
    {
        var element = new Label();

        ReaderScrollTop.NoteScrollOffset(element, 1038.4);
        SemanticProperties.GetDescription(element).Should().Be("tsy:1038");

        ReaderScrollTop.NoteScrollOffset(element, new ScrolledEventArgs(0, 0.4));
        SemanticProperties.GetDescription(element).Should().Be("tsy:0");

        ReaderScrollTop.NoteScrollOffset(element, 0.4);
        SemanticProperties.GetDescription(element).Should().Be("tsy:0",
            "an unchanged offset does not churn accessibility");
    }

    [Fact]
    public void NoteScrollOffset_NonElementSender_IsHarmless()
    {
        var act = () => ReaderScrollTop.NoteScrollOffset(new object(), 1.0);
        act.Should().NotThrow();
    }
#endif
}
