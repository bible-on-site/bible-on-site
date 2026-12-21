using BibleOnSite.Controls;
using BibleOnSite.Models;
using BibleOnSite.Services;
using Microsoft.Maui.Controls;
using BibleOnSite.Tests.Models;
using FluentAssertions;

namespace BibleOnSite.Tests.Controls;

public class PerekIllustrationGalleryTests
{
    [Fact]
    public void ZeroIllustrations_ReserveNoSpace()
    {
        var gallery = CreateGallery(new FakeLoader());

        gallery.Illustrations = [];
        gallery.Illustrations = null;

        gallery.IsVisible.Should().BeFalse();
    }

    [Fact]
    public async Task OneIllustration_ShowsContentWithoutGalleryControls()
    {
        var loader = new FakeLoader();
        var gallery = CreateGallery(loader);
        var image = PerekIllustrationTests.CreateImage();

        await gallery.ApplyIllustrations([image]);

        gallery.IsVisible.Should().BeTrue();
        gallery.ImagesCarousel.ItemsSource.Cast<PerekIllustration>().Should().Equal(image);
        gallery.GalleryControls.IsVisible.Should().BeFalse();
        image.HasImage.Should().BeTrue();
    }

    [Fact]
    public async Task MultipleIllustrations_StartAtTheFirstEditorialPositionWithAccessibleControls()
    {
        var loader = new FakeLoader();
        var gallery = CreateGallery(loader);
        var images = Enumerable.Range(1, 3)
            .Select(id => PerekIllustrationTests.CreateImage(id: id, sortOrder: id))
            .ToList();

        await gallery.ApplyIllustrations(images);

        gallery.GalleryControls.IsVisible.Should().BeTrue();
        gallery.PositionIndicator.Text.Should().Be("1/3");
        SemanticProperties.GetDescription(gallery.PositionIndicator).Should().Be("איור 1 מתוך 3");
        gallery.PreviousImageButton.IsEnabled.Should().BeFalse();
        gallery.NextImageButton.IsEnabled.Should().BeTrue();
        loader.Calls.Should().Equal(1, 2, 3);
        images.Should().OnlyContain(image => image.HasImage);
    }

    [Fact]
    public async Task PositionIndicatorTracksPreviousNextBoundsInHebrewReadingOrder()
    {
        var gallery = CreateGallery(new FakeLoader());
        await gallery.ApplyIllustrations(Enumerable.Range(1, 2)
            .Select(id => PerekIllustrationTests.CreateImage(id: id))
            .ToList());

        gallery.UpdatePosition(1, 2);
        gallery.PositionIndicator.Text.Should().Be("2/2");
        gallery.PreviousImageButton.IsEnabled.Should().BeTrue();
        gallery.NextImageButton.IsEnabled.Should().BeFalse();

        gallery.UpdatePosition(0, 2);
        gallery.PositionIndicator.Text.Should().Be("1/2");
        gallery.PreviousImageButton.IsEnabled.Should().BeFalse();
        gallery.NextImageButton.IsEnabled.Should().BeTrue();
    }

    [Fact]
    public async Task AFailedAssetDoesNotBlockLaterIllustrations()
    {
        var loader = new FakeLoader { NullResults = { 1 } };
        var gallery = CreateGallery(loader);
        var first = PerekIllustrationTests.CreateImage(id: 1, sortOrder: 1);
        var second = PerekIllustrationTests.CreateImage(id: 2, sortOrder: 2);

        await gallery.ApplyIllustrations([first, second]);

        first.IsImageUnavailable.Should().BeTrue();
        first.IsImageLoading.Should().BeFalse();
        second.HasImage.Should().BeTrue();
    }

    [Fact]
    public async Task SwitchingPerakimResetsTheGalleryAndDropsStaleImageCompletion()
    {
        var blocker = new TaskCompletionSource<ImageSource?>(TaskCreationOptions.RunContinuationsAsynchronously);
        var loader = new FakeLoader { DelayedResult = blocker.Task };
        var gallery = CreateGallery(loader);
        var stale = PerekIllustrationTests.CreateImage(id: 1);
        var firstLoad = gallery.ApplyIllustrations([stale]);
        gallery.ImagesCarousel.Position = 0;

        var replacement = PerekIllustrationTests.CreateImage(id: 2);
        loader.DelayedResult = null;
        await gallery.ApplyIllustrations([replacement]);
        blocker.SetResult(null);
        await firstLoad;

        gallery.ImagesCarousel.Position.Should().Be(0);
        gallery.ImagesCarousel.ItemsSource.Cast<PerekIllustration>().Should().Equal(replacement);
        stale.HasImage.Should().BeFalse("a recycled page must not receive the previous perek's pixels");
        replacement.HasImage.Should().BeTrue();
    }

    [Fact]
    public async Task AlreadyLoadedIllustrationsAreNotDownloadedAgain()
    {
        var loader = new FakeLoader();
        var gallery = CreateGallery(loader);
        var image = PerekIllustrationTests.CreateImage();
        image.CompleteImageLoad(ImageSource.FromFile("already.webp"));

        await gallery.ApplyIllustrations([image]);

        loader.Calls.Should().BeEmpty();
        image.IsImageUnavailable.Should().BeFalse();
    }

    [Fact]
    public async Task LoaderExceptionsDegradeToTheSameNonBlockingUnavailableState()
    {
        var loader = new FakeLoader { ThrowFor = { 1 } };
        var gallery = CreateGallery(loader);
        var image = PerekIllustrationTests.CreateImage(id: 1);

        await gallery.ApplyIllustrations([image]);

        image.IsImageUnavailable.Should().BeTrue();
        image.IsImageLoading.Should().BeFalse();
    }

    [Fact]
    public async Task GallerySwipeOwnershipRequiresMultipleIllustrations()
    {
        var gallery = CreateGallery(new FakeLoader());

        await gallery.ApplyIllustrations([PerekIllustrationTests.CreateImage(id: 1)]);
        gallery.AllowsGallerySwipe.Should().BeFalse();

        await gallery.ApplyIllustrations([
            PerekIllustrationTests.CreateImage(id: 1),
            PerekIllustrationTests.CreateImage(id: 2)
        ]);
        gallery.AllowsGallerySwipe.Should().BeTrue();
    }

    [Fact]
    public async Task PreviousNextControlsStepWithinTheCurrentPerekWithoutWrapping()
    {
        var gallery = CreateGallery(new FakeLoader());
        await gallery.ApplyIllustrations(Enumerable.Range(1, 2)
            .Select(id => PerekIllustrationTests.CreateImage(id: id))
            .ToList());
        gallery.ImagesCarousel.Position.Should().Be(0);

        gallery.PreviousImageButton.SendClicked();
        gallery.ImagesCarousel.Position.Should().Be(0, "the first image has no previous image");
        gallery.NextImageButton.SendClicked();
        gallery.NextImageButton.SendClicked();
        gallery.ImagesCarousel.Position.Should().BeLessThanOrEqualTo(1);

        gallery.ImagesCarousel.Position = 1;
        gallery.UpdatePosition(1, 2);
        gallery.PreviousImageButton.IsEnabled.Should().BeTrue();
        gallery.PreviousImageButton.SendClicked();
    }

    [Fact]
    public void StepImageWithoutMultipleIllustrationsLeavesThePositionAlone()
    {
        var gallery = CreateGallery(new FakeLoader());

        gallery.StepImage(1);
        gallery.ImagesCarousel.Position.Should().Be(0);

        gallery.Illustrations = [PerekIllustrationTests.CreateImage(id: 1)];
        gallery.StepImage(1);

        gallery.ImagesCarousel.Position.Should().Be(0,
            "a single illustration leaves horizontal movement to perek navigation");
    }

    [Fact]
    public void StepImageUsesTheBoundIllustrationSetAndStaysWithinItsEnds()
    {
        var gallery = CreateGallery(new FakeLoader());
        gallery.Illustrations = Enumerable.Range(1, 2)
            .Select(id => PerekIllustrationTests.CreateImage(id: id))
            .ToList();
        gallery.ImagesCarousel.Position = 1;

        gallery.StepImage(1);
        gallery.ImagesCarousel.Position.Should().Be(1, "the last image has no next image");

        gallery.StepImage(-1);
        gallery.StepImage(-1);
        gallery.ImagesCarousel.Position.Should().BeGreaterThanOrEqualTo(0).And.BeLessThan(2);
    }

    private static PerekIllustrationGallery CreateGallery(FakeLoader loader) =>
        new(loader, action => action());

    private sealed class FakeLoader : IPerekIllustrationImageLoader
    {
        public List<int> Calls { get; } = [];
        public HashSet<int> NullResults { get; } = [];
        public HashSet<int> ThrowFor { get; } = [];
        public Task<ImageSource?>? DelayedResult { get; set; }

        public Task<ImageSource?> LoadAsync(PerekIllustration illustration) =>
            LoadAsync(illustration, CancellationToken.None);

        public Task<ImageSource?> LoadAsync(PerekIllustration illustration, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            Calls.Add(illustration.Id);
            if (DelayedResult != null)
            {
                return DelayedResult;
            }
            if (ThrowFor.Contains(illustration.Id))
            {
                throw new HttpRequestException("offline");
            }
            return Task.FromResult(NullResults.Contains(illustration.Id)
                ? null
                : ImageSource.FromFile($"image-{illustration.Id}.webp"));
        }
    }

}
