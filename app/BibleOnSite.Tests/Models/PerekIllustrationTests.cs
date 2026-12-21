using BibleOnSite.Models;
using Microsoft.Maui.Controls;
using FluentAssertions;

namespace BibleOnSite.Tests.Models;

public class PerekIllustrationTests
{
    [Fact]
    public void DisplayVariant_SelectsTheLargestWebpDisplayVariant()
    {
        var image = CreateImage(variants:
        [
            new PerekIllustrationVariant("display", "avif", 1600, 900, "wide.avif", null),
            new PerekIllustrationVariant("display", "webp", 800, 450, "small.webp", null),
            new PerekIllustrationVariant("social", "webp", 1600, 900, "social.webp", null),
            new PerekIllustrationVariant("display", "webp", 1600, 900, "wide.webp", 1234)
        ]);

        image.DisplayS3Key.Should().Be("wide.webp");
        image.DisplayAspectRatio.Should().BeApproximately(16d / 9d, 0.001);
    }

    [Fact]
    public void CaptionFormattedText_RendersEmphasisAndPairsCreditWithTheImage()
    {
        var image = CreateImage(caption: "plain", captionMarkdown: "לפני **מודגש** אחרי", credit: "צלם");

        image.CaptionFormattedText.Spans.Select(span => span.Text).Should()
            .Equal("לפני ", "מודגש", " אחרי", " · צלם");
        image.CaptionFormattedText.Spans[1].FontAttributes.Should().Be(FontAttributes.Bold);
        image.CaptionFormattedText.Spans[3].FontAttributes.Should().Be(FontAttributes.None);
    }

    [Fact]
    public void AccessibilityDescription_FallsBackThroughTheEditorialTextFields()
    {
        CreateImage(altText: "טקסט חלופי").AccessibilityDescription.Should().Be("טקסט חלופי");
        CreateImage(altText: " ", description: "תיאור").AccessibilityDescription.Should().Be("תיאור");
        CreateImage(altText: " ", description: null, caption: "כיתוב").AccessibilityDescription.Should().Be("כיתוב");
    }

    [Fact]
    public void ImageState_MovesThroughLoadingSuccessAndFailureWithoutBlockingMetadata()
    {
        var image = CreateImage();
        image.HasImage.Should().BeFalse();
        image.IsImageLoading.Should().BeFalse();
        image.IsImageUnavailable.Should().BeFalse();

        image.BeginImageLoad();
        image.IsImageLoading.Should().BeTrue();

        image.FailImageLoad();
        image.IsImageLoading.Should().BeFalse();
        image.IsImageUnavailable.Should().BeTrue();
        image.HasImage.Should().BeFalse();

        image.BeginImageLoad();
        image.CompleteImageLoad(ImageSource.FromFile("illustration.webp"));
        image.HasImage.Should().BeTrue();
        image.IsImageLoading.Should().BeFalse();
        image.IsImageUnavailable.Should().BeFalse();
    }

    internal static PerekIllustration CreateImage(
        int id = 1,
        int perekId = 2,
        int sortOrder = 0,
        string altText = "איור",
        string caption = "כיתוב",
        string? captionMarkdown = null,
        string? description = null,
        string? credit = null,
        IReadOnlyList<PerekIllustrationVariant>? variants = null) =>
        new()
        {
            Id = id,
            PerekId = perekId,
            SortOrder = sortOrder,
            AltText = altText,
            Caption = caption,
            CaptionMarkdown = captionMarkdown,
            Description = description,
            Credit = credit,
            Variants = variants ??
            [
                new PerekIllustrationVariant("display", "webp", 800, 450, "images/test.webp", 10)
            ]
        };
}
