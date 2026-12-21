using BibleOnSite.Helpers;
using FluentAssertions;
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
    public void NativeSurfaceMeasurements_WhenEitherElementIsHidden_ReturnUnknown()
    {
        var hiddenList = new CollectionView { IsVisible = false };
        var visibleList = new CollectionView();
        var hiddenElement = new Border { IsVisible = false };

        ReaderScrollMetrics.IsElementEndVisibleAtViewportBottom(
                hiddenList, new Border(), bottomOverlay: null)
            .Should().BeNull();
        ReaderScrollMetrics.IsElementEndVisibleAtViewportBottom(
                visibleList, hiddenElement, bottomOverlay: null)
            .Should().BeNull();
        ReaderScrollMetrics.ElementPassedFractionAtViewportTop(hiddenList, new Label()).Should().BeNull();
        ReaderScrollMetrics.ElementPassedFractionAtViewportTop(visibleList, hiddenElement).Should().BeNull();
        ReaderScrollMetrics.ObserveContentEndLayout(hiddenList, () => null, _ => { }).Should().BeNull();
    }

    [Fact]
    public void NativeSurfaceMeasurements_WithAttachedNonplatformHandlers_ReturnUnknown()
    {
        var list = new CollectionView();
        var element = new Border();
        AttachObjectHandler(list);

        ReaderScrollMetrics.IsElementEndVisibleAtViewportBottom(list, element, bottomOverlay: null)
            .Should().BeNull(
                "the element still has no realized native view");
        ReaderScrollMetrics.ElementPassedFractionAtViewportTop(list, element).Should().BeNull();

        AttachObjectHandler(element);

        ReaderScrollMetrics.IsElementEndVisibleAtViewportBottom(list, element, bottomOverlay: null)
            .Should().BeNull(
                "a non-platform unit-test object is not a native scroller surface");
        ReaderScrollMetrics.ElementPassedFractionAtViewportTop(list, element).Should().BeNull();
        ReaderScrollMetrics.ObserveContentEndLayout(list, () => null, _ => { }).Should().BeNull();
    }

    private static void AttachObjectHandler(VisualElement element)
    {
        var handler = new Mock<IViewHandler>();
        handler.SetupGet(h => h.PlatformView).Returns(new object());
        element.Handler = handler.Object;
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

    private static ReaderScrollMetrics.NativeRect Rect(
        double left = 0, double top = 0, double right = 500, double bottom = 0) =>
        new(left, top, right, bottom);
}
