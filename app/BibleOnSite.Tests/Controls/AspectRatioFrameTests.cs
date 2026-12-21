using BibleOnSite.Controls;
using FluentAssertions;
using Microsoft.Maui.Graphics;

namespace BibleOnSite.Tests.Controls;

public class AspectRatioFrameTests
{
    [Fact]
    public void MeasureReservesHeightFromTheImageMetadataRatio()
    {
        var frame = new TestableAspectRatioFrame { AspectRatio = 2 };

        frame.MeasureForTest(400, double.PositiveInfinity).Should().Be(new Size(400, 200));
    }

    [Fact]
    public void InvalidMeasurementsFallBackToTheGridMeasurement()
    {
        var frame = new TestableAspectRatioFrame { AspectRatio = 0 };

        frame.Invoking(value => value.MeasureForTest(400, double.PositiveInfinity)).Should().NotThrow();
    }

    private sealed class TestableAspectRatioFrame : AspectRatioFrame
    {
        public Size MeasureForTest(double widthConstraint, double heightConstraint) =>
            MeasureOverride(widthConstraint, heightConstraint);
    }
}
