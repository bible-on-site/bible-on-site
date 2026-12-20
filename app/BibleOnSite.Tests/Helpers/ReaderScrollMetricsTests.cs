using BibleOnSite.Helpers;
using FluentAssertions;
using Microsoft.Maui.Controls;

namespace BibleOnSite.Tests.Helpers;

public class ReaderScrollMetricsTests
{
    [Fact]
    public void IsContentEndVisible_WithoutANativeSurface_ReturnsUnknown() =>
        ReaderScrollMetrics.IsContentEndVisible(new CollectionView()).Should().BeNull(
            "an unrealized or unmeasured list must not fabricate short-content completion");

    [Fact]
    public void RowBlockAndLayoutMeasurements_WithoutNativeSurfaces_ReturnUnknown()
    {
        var list = new CollectionView();

        ReaderScrollMetrics.IsContentEndVisibleForRow(new Border()).Should().BeNull();
        ReaderScrollMetrics.ElementPassedFractionAtViewportTop(list, new Label()).Should().BeNull(
            "an unrealized commentary block contributes no fabricated interpolation");
        ReaderScrollMetrics.ObserveContentEndLayout(list, _ => { }).Should().BeNull(
            "there is no platform layout stream to observe before the handler exists");
    }

    [Theory]
    [InlineData(0, 800, 300, 0, true)] // short, non-scrollable content
    [InlineData(500, 300, 800, 0, true)] // scrolled to the bottom edge
    [InlineData(499, 300, 800, 0, false)]
    [InlineData(250, 800, 900, 150, true)] // bottom insets belong to the end edge
    [InlineData(249, 800, 900, 150, false)]
    public void IsEndVisible_ComparesTheScrollEndWithTheViewport(
        double offset, double viewport, double content, double inset, bool expected) =>
        ReaderScrollMetrics.IsEndVisible(offset, viewport, content, inset).Should().Be(expected);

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
}
