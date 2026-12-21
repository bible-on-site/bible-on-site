using BibleOnSite.Helpers;
using FluentAssertions;
using Microsoft.Maui;
using Microsoft.Maui.Controls;

namespace BibleOnSite.Tests.Helpers;

public class ReaderScrollMetricsTests
{
    [Fact]
    public void ReadingEndMeasurement_WithoutANativeSurface_ReturnsUnknown() =>
        ReaderScrollMetrics.IsElementEndVisibleAtViewportBottom(
                new CollectionView(), new Border(), bottomOverlay: null)
            .Should().BeNull(
                "an unrealized or unmeasured row must not fabricate content-tail completion");

    [Fact]
    public void BlockAndLayoutMeasurements_WithoutNativeSurfaces_ReturnUnknown()
    {
        var list = new CollectionView();

        ReaderScrollMetrics.ElementPassedFractionAtViewportTop(list, new Label()).Should().BeNull(
            "an unrealized commentary block contributes no fabricated interpolation");
        ReaderScrollMetrics.ObserveContentEndLayout(list, () => null, _ => { }).Should().BeNull(
            "there is no platform layout stream to observe before the handler exists");
    }

    [Fact]
    public void ElementEndIsVisible_WithoutBottomChrome_CompletesWhenTheTextEndIsVisible()
    {
        var viewport = Rect(bottom: 800);
        var finalReadingRow = Rect(bottom: 700);

        ReaderScrollMetrics.ElementEndIsVisible(finalReadingRow, viewport, bottomOverlay: null)
            .Should().BeTrue(
                "fullscreen has no dock covering the viewport, so the reader must not scroll through blank footer padding before completion");
    }

    [Theory]
    [InlineData(720, false)]
    [InlineData(710, true)]
    public void ElementEndIsVisible_WithBottomChrome_UsesTheUnobstructedViewportBottom(
        double rowBottom, bool expected)
    {
        var viewport = Rect(bottom: 800);
        var dock = Rect(top: 710, bottom: 800);
        var finalReadingRow = Rect(bottom: rowBottom);

        ReaderScrollMetrics.ElementEndIsVisible(finalReadingRow, viewport, dock)
            .Should().Be(expected,
                "the blank footer exists so the final text can clear the dock; completion belongs at the dock edge, not at the physical extent end");
    }

    [Theory]
    [InlineData(700, 800, 100)] // the whole bottom strip is covered
    [InlineData(750, 850, 50)] // a partly offscreen/sliding dock covers only its visible strip
    [InlineData(100, 200, 0)] // chrome outside the bottom overlap does not reduce the reading viewport
    public void BottomOverlayOcclusion_MeasuresOnlyTheVisibleOverlap(
        double overlayTop, double overlayBottom, double expected)
    {
        var viewport = Rect(bottom: 800);
        var overlay = Rect(top: overlayTop, bottom: overlayBottom);

        ReaderScrollMetrics.BottomOverlayOcclusion(viewport, overlay).Should().Be(expected);
    }

    [Fact]
    public void BottomOverlayOcclusion_WithoutHorizontalOverlap_DoesNotReduceTheViewport()
    {
        var viewport = Rect(left: 0, right: 500, bottom: 800);
        var overlay = Rect(left: 600, right: 700, top: 700, bottom: 800);

        ReaderScrollMetrics.BottomOverlayOcclusion(viewport, overlay).Should().Be(0);
    }

    [Theory]
    [InlineData(true, 1, true)]
    [InlineData(true, 0, false)]
    [InlineData(false, 1, false)]
    public void OverlayMayCover_RequiresVisibleNontransparentChrome(
        bool isVisible, double opacity, bool expected)
    {
        var overlay = new Border { IsVisible = isVisible, Opacity = opacity };

        ReaderScrollMetrics.OverlayMayCover(overlay).Should().Be(expected);
    }

    [Fact]
    public void OverlayMayCover_NullChrome_DoesNotReduceTheViewport() =>
        ReaderScrollMetrics.OverlayMayCover(null).Should().BeFalse();

    [Theory]
    [InlineData(0, 100, 200, 0)] // block still below the viewport edge
    [InlineData(0, 0, 200, 0)] // block exactly at the edge
    [InlineData(0, -50, 200, 0.25)]
    [InlineData(0, -200, 200, 1)]
    [InlineData(0, -250, 200, 1)] // clamped at the block end
    public void PassedFraction_MeasuresTheElementAboveTheViewportEdge(
        double viewportTop, double itemTop, double itemHeight, double expected) =>
        ReaderScrollMetrics.PassedFraction(viewportTop, itemTop, itemHeight)
            .Should().BeApproximately(expected, 1e-9);

    [Fact]
    public void PassedFraction_ZeroHeightElement_IsUnknown() =>
        ReaderScrollMetrics.PassedFraction(viewportTop: 0, itemTop: -10, itemHeight: 0)
            .Should().BeNull("a virtualized element that has not measured cannot fabricate interpolation");

    [Fact]
    public void CallbackDisposable_Dispose_RunsTheTeardownExactlyOnce()
    {
        var teardowns = 0;
        var disposable = new ReaderScrollMetrics.CallbackDisposable(() => teardowns++);

        disposable.Dispose();
        disposable.Dispose();

        teardowns.Should().Be(1,
            "a recycled row can detach the same observer twice — the native unsubscribe must not repeat");
    }

    [Fact]
    public void NativeMeasurements_InvisibleListOrElement_ReturnUnknown()
    {
        var list = RealizedList();
        var element = RealizedElement();
        list.IsVisible = false;

        ReaderScrollMetrics.IsElementEndVisibleAtViewportBottom(list, element, bottomOverlay: null)
            .Should().BeNull("a hidden reader owns no visible content end");
        ReaderScrollMetrics.ElementPassedFractionAtViewportTop(list, element)
            .Should().BeNull("a hidden reader passes no commentary blocks");

        list.IsVisible = true;
        element.IsVisible = false;

        ReaderScrollMetrics.IsElementEndVisibleAtViewportBottom(list, element, bottomOverlay: null)
            .Should().BeNull("a collapsed or unrealized row is not the reading tail");
        ReaderScrollMetrics.ElementPassedFractionAtViewportTop(list, element)
            .Should().BeNull("an invisible block contributes no measured share");
    }

    [Fact]
    public void NativeMeasurements_HandlerWithoutPlatformView_ReturnUnknown()
    {
        var list = RealizedList();
        var element = RealizedElement();
        // A handler mid-connect has not materialized its native view yet.
        list.Handler = new Mock<IViewHandler>().Object;

        ReaderScrollMetrics.IsElementEndVisibleAtViewportBottom(list, element, bottomOverlay: null)
            .Should().BeNull("the scroller's native surface is not measured yet");
        ReaderScrollMetrics.ElementPassedFractionAtViewportTop(list, element)
            .Should().BeNull();

        list.Handler = RealizedHandler();
        element.Handler = new Mock<IViewHandler>().Object;

        ReaderScrollMetrics.IsElementEndVisibleAtViewportBottom(list, element, bottomOverlay: null)
            .Should().BeNull("a recycled row whose native view detached cannot mark completion");
        ReaderScrollMetrics.ElementPassedFractionAtViewportTop(list, element)
            .Should().BeNull("a recycled commentary block contributes no fabricated share");
    }

    [Fact]
    public void NativeMeasurements_OnlyTheListRealized_ReturnUnknown()
    {
        var list = RealizedList();
        var element = new Border();

        ReaderScrollMetrics.IsElementEndVisibleAtViewportBottom(list, element, bottomOverlay: null)
            .Should().BeNull("virtualization recycles row handlers independently of the scroller");
        ReaderScrollMetrics.ElementPassedFractionAtViewportTop(list, element)
            .Should().BeNull();
    }

    [Fact]
    public void NativeMeasurements_RealizedSurfacesWithoutAPlatformBuild_ReturnUnknown()
    {
        var list = RealizedList();
        var element = RealizedElement();

        // The unit-test host compiles no platform backend, so both surfaces
        // passing every guard still yields no native geometry — the honest
        // unknown rather than a fabricated measurement.
        ReaderScrollMetrics.IsElementEndVisibleAtViewportBottom(list, element, bottomOverlay: null)
            .Should().BeNull();
        ReaderScrollMetrics.ElementPassedFractionAtViewportTop(list, element)
            .Should().BeNull();
    }

    [Fact]
    public void ContentEndLayoutTarget_TracksOnlyRealizedNativeSurfaces()
    {
        ReaderScrollMetrics.ContentEndLayoutTarget(new CollectionView()).Should().BeNull(
            "a handlerless list owns no native layout stream to subscribe to");

        var list = RealizedList();

        // No platform backend exists in the unit-test host, so no native object
        // comes back — but the handler guard must not be the rejecting path.
        ReaderScrollMetrics.ContentEndLayoutTarget(list).Should().BeNull();
    }

    private static CollectionView RealizedList() => new() { Handler = RealizedHandler() };

    private static Border RealizedElement() => new() { Handler = RealizedHandler() };

    private static IViewHandler RealizedHandler()
    {
        // Any non-null object marks a materialized native view; the unit-test
        // host compiles no platform backends, so the guard logic is all that
        // consumes it.
        var handler = new Mock<IViewHandler>();
        handler.SetupGet(h => h.PlatformView).Returns(new object());
        return handler.Object;
    }

    private static ReaderScrollMetrics.NativeRect Rect(
        double left = 0, double top = 0, double right = 500, double bottom = 0) =>
        new(left, top, right, bottom);
}
