using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using Microsoft.Maui.Controls;

namespace BibleOnSite.Tests.Helpers;

/// <summary>
/// Managed-only verdict paths of <see cref="SearchMatchLanding"/>: row
/// indexing, the scroll-issue counter, and the perush NotReady verdict.
/// Platform-measured paths stay platform-gated.
/// </summary>
public class SearchMatchLandingTests
{
    [Fact]
    public void IndexOfItem_MatchesByReference_InsideTheItemsSource()
    {
        var first = new object();
        var second = new object();
        var list = new CollectionView { ItemsSource = new List<object> { first, second } };

        SearchMatchLanding.IndexOfItem(list, second).Should().Be(1);
        SearchMatchLanding.IndexOfItem(list, new object()).Should().Be(-1);
    }

    [Fact]
    public void IndexOfItem_ReturnsMinusOne_WhenTheListHasNoSource()
    {
        // A list whose ItemsSource was never assigned resolves to an empty
        // scan rather than throwing.
        SearchMatchLanding.IndexOfItem(new CollectionView(), new object()).Should().Be(-1);
    }

    [Fact]
    public void AnchorPasukRow_IssuesAScrollUntilTheAttemptCap()
    {
        var item = new object();
        var list = new CollectionView { ItemsSource = new List<object> { item } };

        // Not anchored yet: one more scroll is issued each frame.
        SearchMatchLanding.AnchorPasukRow(list, item, 0).Should().Be(1);
        // Already verified anchored: no further scrolls.
        SearchMatchLanding.AnchorPasukRow(list, item, 0, true).Should().Be(0);
        // The cap stops the retry loop so a failed jump cannot spin forever.
        SearchMatchLanding.AnchorPasukRow(list, item, 60).Should().Be(60);
    }

    [Fact]
    public void LandOnPasukRow_TrustsTheJumpAfterEnoughScrollIssues()
    {
        var item = new object();
        var list = new CollectionView { ItemsSource = new List<object> { item } };

        // This platform has no native position check — the verdict rides the
        // issued-scroll count instead of confirming an offset.
        var early = SearchMatchLanding.LandOnPasukRow(list, item, 0);
        early.Landed.Should().BeFalse();
        early.PasukScrolls.Should().Be(1);

        var trusted = SearchMatchLanding.LandOnPasukRow(list, item, 3);
        trusted.Landed.Should().BeTrue();
        trusted.PasukScrolls.Should().Be(4);
    }

    [Theory]
    [InlineData(100, 174, 600, true, -74)]
    [InlineData(175, 174, 600, true, 0)]
    [InlineData(250, 174, 600, true, 76)]
    [InlineData(250, 174, 600, false, 0)]
    [InlineData(630, 174, 600, false, 456)]
    public void PasukAlignment_ExposesTheRowBelowTheToolbarAndRespectsTheEndOfTheList(
        double rowTop, double targetTop, double viewportBottom, bool canScrollDown, double expected)
    {
        SearchMatchLanding.PasukAlignmentDelta(rowTop, targetTop, viewportBottom, canScrollDown)
            .Should().Be(expected);
    }

    [Theory]
    [InlineData(20, 92, 92)]
    [InlineData(20, 20, 20)]
    [InlineData(20, 0, 20)]
    public void ReadableViewportTopStartsAfterTheToolbarOnlyWhenItOverlaps(
        double listTop, double toolbarBottom, double expected)
    {
        SearchMatchLanding.ReadableViewportTop(listTop, toolbarBottom).Should().Be(expected);
    }

    [Theory]
    [InlineData(0, false, 1)]
    [InlineData(3, true, 4)]
    [InlineData(60, true, 60)]
    public void PasukBelowToolbar_RealizesTheRowWithCenterFallback(
        int scrolls, bool landed, int expectedScrolls)
    {
        var item = new object();
        var list = new CollectionView { ItemsSource = new List<object> { item } };
        var result = SearchMatchLanding.LandOnPasukRowBelowToolbar(list, item, new Grid(), null, scrolls);
        result.Should().Be((landed, expectedScrolls));
    }

    [Fact]
    public void TryLandOnPerushMatch_ReportsNotReady_WhenNoNoteViewIsRealized()
    {
        var list = new CollectionView { ItemsSource = new List<object>() };
        var display = new PerushNoteDisplay { PerushId = 1, PerushName = "רשי" };

        SearchMatchLanding.TryLandOnPerushMatch(list, display, new SearchMatchSpan(0, 4), null, null)
            .Should().Be(SearchMatchLanding.PerushLanding.NotReady);
    }

    [Fact]
    public void TryLandOnPerushMatch_RealizedNoteView_TrustsTheIssuedScroll()
    {
        var list = new CollectionView { ItemsSource = new List<object>() };
        var display = new PerushNoteDisplay { PerushId = 1, PerushName = "רשי" };
        // The note's native cell is realized and bound to the display item,
        // but this platform cannot measure match-line visibility.
        var htmlView = new HtmlView { BindingContext = display };
        list.AddLogicalChild(htmlView);
        // The perush-name label realizes with the note row — on a platform
        // without measurement its visibility stays unverifiable (null).
        list.AddLogicalChild(new Label { AutomationId = "InlinePerushName", BindingContext = display });

        var verdict = SearchMatchLanding.TryLandOnPerushMatch(list, display, new SearchMatchSpan(3, 7), null, null);

        verdict.Should().Be(SearchMatchLanding.PerushLanding.Landed);
        htmlView.HasSearchMatch.Should().BeTrue();
        htmlView.SearchMatchStart.Should().Be(3);
        htmlView.SearchMatchLength.Should().Be(7);
    }

    [Fact]
    public void TryLandOnPerushMatch_RealizedNoteViewWithoutNameLabel_StillLands()
    {
        var list = new CollectionView { ItemsSource = new List<object>() };
        var display = new PerushNoteDisplay { PerushId = 1, PerushName = "רשי" };
        // The name label is still virtualized away while the note view is
        // realized — the header lookup yields null and the landing stays
        // on the issued-scroll trust path.
        var htmlView = new HtmlView { BindingContext = display };
        list.AddLogicalChild(htmlView);

        SearchMatchLanding.TryLandOnPerushMatch(list, display, new SearchMatchSpan(0, 2), null, null)
            .Should().Be(SearchMatchLanding.PerushLanding.Landed);
    }

    [Fact]
    public void TryLandOnPerushMatch_KeepsAnAlreadyAppliedMatchSpan()
    {
        var list = new CollectionView { ItemsSource = new List<object>() };
        var display = new PerushNoteDisplay { PerushId = 1, PerushName = "רשי" };
        // A span already set by a previous frame is not reassigned — the
        // setter would restart the platform highlight.
        var htmlView = new HtmlView { BindingContext = display, SearchMatchStart = 4, SearchMatchLength = 6 };
        list.AddLogicalChild(htmlView);

        SearchMatchLanding.TryLandOnPerushMatch(list, display, new SearchMatchSpan(0, 9), null, null)
            .Should().Be(SearchMatchLanding.PerushLanding.Landed);

        htmlView.SearchMatchStart.Should().Be(4);
        htmlView.SearchMatchLength.Should().Be(6);
    }

    [Fact]
    public void MatchTopMargin_KeepsThePerushNameHeaderBelowTheToolbar()
    {
        SearchMatchLanding.MatchTopMargin.Should().BeGreaterThan(0);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(null)]
    public void TryLandOnPerushMatch_MatchVisibleAndNameNotHidden_Lands(bool? nameVisible)
    {
        var display = new PerushNoteDisplay { PerushId = 1, PerushName = "רשי" };
        using var _ = RealizedNote(display, withNameLabel: true,
            matchVisible: true, nameVisible: nameVisible);

        SearchMatchLanding.TryLandOnPerushMatch(_list, display, new SearchMatchSpan(0, 2), null, null)
            .Should().Be(SearchMatchLanding.PerushLanding.Landed);
    }

    [Fact]
    public void TryLandOnPerushMatch_NameOffscreenButFits_ScrollsTheHeaderInAndStaysEngaged()
    {
        var display = new PerushNoteDisplay { PerushId = 1, PerushName = "רשי" };
        var scrolled = 0;
        using var _ = RealizedNote(display, withNameLabel: true,
            matchVisible: true, nameVisible: false,
            nameFit: true, onScrollName: (_, _) => { scrolled++; return true; });

        SearchMatchLanding.TryLandOnPerushMatch(_list, display, new SearchMatchSpan(0, 2), null, null)
            .Should().Be(SearchMatchLanding.PerushLanding.Engaged);
        scrolled.Should().Be(1);
    }

    [Theory]
    [InlineData(false, SearchMatchLanding.PerushLanding.Landed)]
    [InlineData(null, SearchMatchLanding.PerushLanding.Engaged)]
    public void TryLandOnPerushMatch_NameOffscreen_HeaderlessLandingDependsOnFit(
        bool? nameFit, SearchMatchLanding.PerushLanding expected)
    {
        var display = new PerushNoteDisplay { PerushId = 1, PerushName = "רשי" };
        var scrolled = 0;
        using var _ = RealizedNote(display, withNameLabel: true,
            matchVisible: true, nameVisible: false,
            nameFit: nameFit, onScrollName: (_, _) => { scrolled++; return true; });

        SearchMatchLanding.TryLandOnPerushMatch(_list, display, new SearchMatchSpan(0, 2), null, null)
            .Should().Be(expected);
        // No fit (long pasuk) accepts the match-only landing; an unmeasurable
        // fit re-verifies next frame — neither issues a header scroll.
        scrolled.Should().Be(0);
    }

    [Theory]
    [InlineData(false, SearchMatchLanding.PerushLanding.NotReady)]
    [InlineData(null, SearchMatchLanding.PerushLanding.Engaged)]
    public void TryLandOnPerushMatch_ScrollPrimitivesNotReady_VerdictFollowsMeasurability(
        bool? matchVisible, SearchMatchLanding.PerushLanding expected)
    {
        var display = new PerushNoteDisplay { PerushId = 1, PerushName = "רשי" };
        using var _ = RealizedNote(display, withNameLabel: false,
            matchVisible: matchVisible, scrollList: false);

        SearchMatchLanding.TryLandOnPerushMatch(_list, display, new SearchMatchSpan(0, 2), null, null)
            .Should().Be(expected);
    }

    [Fact]
    public void TryLandOnPerushMatch_MeasuredNotVisible_AfterAScroll_StaysEngaged()
    {
        var display = new PerushNoteDisplay { PerushId = 1, PerushName = "רשי" };
        using var _ = RealizedNote(display, withNameLabel: false,
            matchVisible: false);

        // A verified platform measured the line outside the viewport: the
        // issued scroll is not trusted — the next frame must re-check.
        SearchMatchLanding.TryLandOnPerushMatch(_list, display, new SearchMatchSpan(0, 2), null, null)
            .Should().Be(SearchMatchLanding.PerushLanding.Engaged);
    }

    [Fact]
    public void CommentaryLandingRechecksAnOccludedMatchAndHeadingWithTheSameToolbar()
    {
        var toolbar = new Grid();
        var display = new PerushNoteDisplay { PerushId = 1, PerushName = "רשי" };
        var span = new SearchMatchSpan(0, 2);
        using var restore = RealizedNote(display, withNameLabel: true);
        double match = 60;
        double heading = 40;

        static double Top(VisualElement? overlay) =>
            SearchMatchLanding.ReadableViewportTop(0, overlay is null ? 0 : 72);

        SearchMatchLanding.MatchVisibilityProbe = (_, _, overlay, _) => match >= Top(overlay);
        SearchMatchLanding.ElementVisibilityProbe = (_, _, overlay, _) => heading >= Top(overlay);
        SearchMatchLanding.ListScroller = (_, _, overlay, _) =>
        {
            overlay.Should().BeSameAs(toolbar);
            match = Top(overlay) + SearchMatchLanding.MatchTopMargin;
            return true;
        };
        SearchMatchLanding.NameFitProbe = (_, _, _, overlay, _) =>
        {
            overlay.Should().BeSameAs(toolbar);
            return true;
        };
        SearchMatchLanding.NameScroller = (_, _, overlay) =>
        {
            overlay.Should().BeSameAs(toolbar);
            heading = Top(overlay) + SearchMatchLanding.MatchTopMargin;
            match += heading - 40;
            return true;
        };

        // Parasha has no overlay, so it can keep the original alignment.
        SearchMatchLanding.TryLandOnPerushMatch(_list, display, span, null, null)
            .Should().Be(SearchMatchLanding.PerushLanding.Landed);

        SearchMatchLanding.TryLandOnPerushMatch(_list, display, span, toolbar, null)
            .Should().Be(SearchMatchLanding.PerushLanding.Engaged, "a covered match must first be brought into view");
        SearchMatchLanding.TryLandOnPerushMatch(_list, display, span, toolbar, null)
            .Should().Be(SearchMatchLanding.PerushLanding.Engaged, "the matching perush name also needs to be visible");
        SearchMatchLanding.TryLandOnPerushMatch(_list, display, span, toolbar, null)
            .Should().Be(SearchMatchLanding.PerushLanding.Landed);
    }

    [Fact]
    public void CommentaryKeepsReadableMatchWhenAddingItsNameWouldPutItBehindTheDock()
    {
        const double listBottom = 600;
        const double toolbarBottom = 72;
        const double dockHeight = 108;
        const double nameToMatchGap = 370;
        const double visibleMatch = 440;
        var toolbar = new Grid();
        var dock = new Border();
        var display = new PerushNoteDisplay { PerushId = 1, PerushName = "רשי" };
        var span = new SearchMatchSpan(0, 2);
        var nameScrolls = 0;
        using var restore = RealizedNote(display, withNameLabel: true,
            onScrollName: (_, _) => { nameScrolls++; return true; });

        static double Bottom(VisualElement? overlay, double dockClearance = 0) =>
            SearchMatchLanding.ReadableViewportBottom(
                listBottom, overlay is null ? listBottom : listBottom - dockHeight, dockClearance);

        // The match starts below the toolbar and the heading is already offscreen.
        SearchMatchLanding.MatchVisibilityProbe = (_, _, _, overlay) => visibleMatch <= Bottom(overlay, 1);
        SearchMatchLanding.ElementVisibilityProbe = (_, _, _, _) => false;
        SearchMatchLanding.NameFitProbe = (_, _, _, _, overlay) =>
            SearchMatchLanding.NameAndMatchFitInViewport(
                nameToMatchGap, toolbarBottom, Bottom(overlay, 1), SearchMatchLanding.MatchTopMargin);

        SearchMatchLanding.TryLandOnPerushMatch(_list, display, span, toolbar, null)
            .Should().Be(SearchMatchLanding.PerushLanding.Engaged);
        nameScrolls.Should().Be(1);

        SearchMatchLanding.TryLandOnPerushMatch(_list, display, span, toolbar, dock)
            .Should().Be(SearchMatchLanding.PerushLanding.Landed);
        nameScrolls.Should().Be(1);

        var targetTop = toolbarBottom + SearchMatchLanding.MatchTopMargin;
        var rowBehindDock = targetTop + nameToMatchGap;
        SearchMatchLanding.PasukAlignmentDelta(rowBehindDock, targetTop, Bottom(null), canScrollDown: false)
            .Should().Be(0);
        SearchMatchLanding.PasukAlignmentDelta(rowBehindDock, targetTop, Bottom(dock), canScrollDown: false)
            .Should().Be(nameToMatchGap);
    }

    [Theory]
    [InlineData(323, true)]
    [InlineData(324, false)]
    public void CommentaryNameFitsOnlyWhenTheMatchClearsTheDockEdge(double gap, bool fits)
    {
        var bottom = SearchMatchLanding.ReadableViewportBottom(600, 492, dockClearance: 1);
        SearchMatchLanding.NameAndMatchFitInViewport(gap, 72, bottom, SearchMatchLanding.MatchTopMargin)
            .Should().Be(fits);
    }

    [Fact]
    public void CommentaryLandingScrollsWhenTheLastMatchedLineIsBehindTheDock()
    {
        const double top = 72;
        const double bottom = 491;
        const double matchHeight = 48;
        var matchTop = 472d;
        var toolbar = new Grid();
        var dock = new Border();
        var display = new PerushNoteDisplay { PerushId = 1, PerushName = "רשי" };
        var span = new SearchMatchSpan(0, 30);
        using var restore = RealizedNote(display, withNameLabel: false);
        SearchMatchLanding.MatchVisibilityProbe = (_, _, _, overlay) =>
        {
            overlay.Should().BeSameAs(dock);
            return SearchMatchLanding.MatchIsReadable(matchTop, matchTop + matchHeight, top, bottom, 1);
        };
        SearchMatchLanding.ListScroller = (_, _, _, overlay) =>
        {
            overlay.Should().BeSameAs(dock);
            matchTop = SearchMatchLanding.MatchTargetTop(
                matchHeight, top, bottom, SearchMatchLanding.MatchTopMargin, 1);
            return true;
        };

        SearchMatchLanding.TryLandOnPerushMatch(_list, display, span, toolbar, dock)
            .Should().Be(SearchMatchLanding.PerushLanding.Engaged);
        SearchMatchLanding.TryLandOnPerushMatch(_list, display, span, toolbar, dock)
            .Should().Be(SearchMatchLanding.PerushLanding.Landed);
    }

    [Theory]
    [InlineData(40, 168)]
    [InlineData(365, 125)]
    [InlineData(460, 72)]
    public void CommentaryMatchUsesAvailableSpaceBeforeFallingBackToItsStart(double matchHeight, double expectedTop)
    {
        const double top = 72;
        const double bottom = 491;
        var target = SearchMatchLanding.MatchTargetTop(matchHeight, top, bottom, SearchMatchLanding.MatchTopMargin, 1);
        target.Should().Be(expectedTop);
        SearchMatchLanding.MatchIsReadable(target, target + matchHeight, top, bottom, 1).Should().BeTrue();
        SearchMatchLanding.MatchIsReadable(55, 55 + matchHeight, top, bottom, 1).Should().BeFalse();
        SearchMatchLanding.MatchIsReadable(515, 515 + matchHeight, top, bottom, 1).Should().BeFalse();
    }

    private readonly CollectionView _list = new() { ItemsSource = new List<object>() };

    private sealed class ProbeRestore(
        Func<CollectionView, HtmlView, VisualElement?, VisualElement?, bool?> match,
        Func<CollectionView, VisualElement, VisualElement?, VisualElement?, bool?> element,
        Func<CollectionView, HtmlView, Label, VisualElement?, VisualElement?, bool?> fit,
        Func<CollectionView, Label, VisualElement?, bool> scrollName,
        Func<CollectionView, HtmlView, VisualElement?, VisualElement?, bool> scrollList) : IDisposable
    {
        public void Dispose()
        {
            SearchMatchLanding.MatchVisibilityProbe = match;
            SearchMatchLanding.ElementVisibilityProbe = element;
            SearchMatchLanding.NameFitProbe = fit;
            SearchMatchLanding.NameScroller = scrollName;
            SearchMatchLanding.ListScroller = scrollList;
        }
    }

    private IDisposable RealizedNote(
        PerushNoteDisplay display, bool withNameLabel,
        bool? matchVisible = null, bool? nameVisible = null, bool? nameFit = null,
        Func<CollectionView, Label, bool>? onScrollName = null, bool scrollList = true)
    {
        _list.AddLogicalChild(new HtmlView { BindingContext = display });
        if (withNameLabel)
        {
            _list.AddLogicalChild(new Label { AutomationId = "InlinePerushName", BindingContext = display });
        }
        var restore = new ProbeRestore(
            SearchMatchLanding.MatchVisibilityProbe,
            SearchMatchLanding.ElementVisibilityProbe,
            SearchMatchLanding.NameFitProbe,
            SearchMatchLanding.NameScroller,
            SearchMatchLanding.ListScroller);
        SearchMatchLanding.MatchVisibilityProbe = (_, _, _, _) => matchVisible;
        SearchMatchLanding.ElementVisibilityProbe = (_, _, _, _) => nameVisible;
        SearchMatchLanding.NameFitProbe = (_, _, _, _, _) => nameFit;
        SearchMatchLanding.NameScroller = (list, label, _) => onScrollName?.Invoke(list, label) ?? true;
        SearchMatchLanding.ListScroller = (_, _, _, _) => scrollList;
        return restore;
    }
}
