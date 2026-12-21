using Microsoft.Maui.Controls;

namespace BibleOnSite.Controls;

#pragma warning disable S2333 // Paired with the real view code-behind linked by the test project.
public partial class PerekIllustrationGallery
#pragma warning restore S2333
{
    internal CarouselView ImagesCarousel = null!;
    internal Grid GalleryControls = null!;
    internal Button PreviousImageButton = null!;
    internal Button NextImageButton = null!;
    internal Label PositionIndicator = null!;

    private void InitializeComponent()
    {
        ImagesCarousel = new CarouselView { Loop = false };
        ImagesCarousel.PositionChanged += OnImagePositionChanged;
        PreviousImageButton = new Button();
        NextImageButton = new Button();
        PositionIndicator = new Label();
        PreviousImageButton.Clicked += OnPreviousImageClicked;
        NextImageButton.Clicked += OnNextImageClicked;
        GalleryControls = new Grid
        {
            IsVisible = false,
            Children = { PreviousImageButton, PositionIndicator, NextImageButton }
        };
        Content = new VerticalStackLayout
        {
            Children = { ImagesCarousel, GalleryControls }
        };
    }
}
