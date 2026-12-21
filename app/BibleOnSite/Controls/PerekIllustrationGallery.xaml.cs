using BibleOnSite.Models;
using BibleOnSite.Services;

namespace BibleOnSite.Controls;

/// <summary>
/// Compact editorial-illustration gallery for one perek. The control owns only
/// image position/loading; the metadata itself arrives through StarterService's
/// offline snapshot, so no scripture rendering path waits on asset bytes.
/// </summary>
#pragma warning disable S2333 // MAUI XAML generates the other partial declaration.
public partial class PerekIllustrationGallery : ContentView
#pragma warning restore S2333
{
    public static readonly BindableProperty IllustrationsProperty = BindableProperty.Create(
        nameof(Illustrations),
        typeof(IReadOnlyList<PerekIllustration>),
        typeof(PerekIllustrationGallery),
        null,
        propertyChanged: (bindable, _, value) =>
            ((PerekIllustrationGallery)bindable).ApplyIllustrations(value as IReadOnlyList<PerekIllustration>));

    private readonly IPerekIllustrationImageLoader _imageLoader;
    private readonly Action<Action> _uiInvoke;
    private int _loadGeneration;
    private int _illustrationCount;

    public PerekIllustrationGallery()
        : this(PerekIllustrationImageLoader.Instance, null)
    {
    }

    internal PerekIllustrationGallery(IPerekIllustrationImageLoader imageLoader, Action<Action>? uiInvoke)
    {
        _imageLoader = imageLoader;
        InitializeComponent();
        _uiInvoke = uiInvoke ?? (action => Dispatcher.Dispatch(action));
#if ANDROID
        ImagesCarousel.HandlerChanged += (_, _) => PerekIllustrationGallerySwipe.Register(ImagesCarousel, this);
#endif
#if WINDOWS
        AddFocusedKeyboardNavigation();
#endif
    }

    public IReadOnlyList<PerekIllustration>? Illustrations
    {
        get => (IReadOnlyList<PerekIllustration>?)GetValue(IllustrationsProperty);
        set => SetValue(IllustrationsProperty, value);
    }

    /// <summary>Only multiple illustrations own horizontal gestures; a sole illustration leaves perek navigation intact.</summary>
    internal bool AllowsGallerySwipe => _illustrationCount > 1;

    internal Task ApplyIllustrations(IReadOnlyList<PerekIllustration>? illustrations)
    {
        var generation = ++_loadGeneration;
        _illustrationCount = illustrations?.Count ?? 0;
        if (illustrations is null || illustrations.Count == 0)
        {
            ImagesCarousel.ItemsSource = null;
            GalleryControls.IsVisible = false;
            IsVisible = false;
            return Task.CompletedTask;
        }

        IsVisible = true;
        GalleryControls.IsVisible = illustrations.Count > 1;
        ImagesCarousel.ItemsSource = null;
        ImagesCarousel.Position = 0;
        ImagesCarousel.ItemsSource = illustrations;
        UpdatePosition(0, illustrations.Count);
        return LoadIllustrationsAsync(illustrations, generation);
    }

    internal async Task LoadIllustrationsAsync(IReadOnlyList<PerekIllustration> illustrations, int generation)
    {
        foreach (var illustration in illustrations)
        {
            if (illustration.HasImage)
            {
                continue;
            }
            _uiInvoke(illustration.BeginImageLoad);
            await LoadIllustrationAsync(illustration, generation);
        }
    }

    private async Task LoadIllustrationAsync(PerekIllustration illustration, int generation)
    {
        ImageSource? source;
        try
        {
            source = await _imageLoader.LoadAsync(illustration, CancellationToken.None);
        }
#pragma warning disable S2221 // Deliberate asset failure boundary: one unavailable illustration never blocks scripture or other images.
        catch (Exception ex) //NOSONAR — one unavailable illustration degrades independently.
#pragma warning restore S2221
        {
            Console.Error.WriteLine($"Perek illustration load failed: {ex.Message}");
            source = null;
        }

        if (generation != _loadGeneration)
        {
            return;
        }
        _uiInvoke(() =>
        {
            if (source is null)
            {
                illustration.FailImageLoad();
            }
            else
            {
                illustration.CompleteImageLoad(source);
            }
        });
    }

    private void OnImagePositionChanged(object? sender, PositionChangedEventArgs e) =>
        UpdatePosition(e.CurrentPosition, Illustrations?.Count ?? 0);

    internal void UpdatePosition(int position, int count)
    {
        if (count <= 1)
        {
            return;
        }
        var clampedPosition = Math.Clamp(position, 0, count - 1);
        var current = clampedPosition + 1;
        PositionIndicator.Text = $"{current}/{count}";
        SemanticProperties.SetDescription(PositionIndicator, $"איור {current} מתוך {count}");
        PreviousImageButton.IsEnabled = clampedPosition > 0;
        NextImageButton.IsEnabled = clampedPosition < count - 1;
    }

    private void OnPreviousImageClicked(object? sender, EventArgs e) => StepImage(-1);

    private void OnNextImageClicked(object? sender, EventArgs e) => StepImage(1);

    internal void StepImage(int direction)
    {
        var count = Illustrations?.Count ?? 0;
        if (count <= 1)
        {
            return;
        }
        var target = Math.Clamp(ImagesCarousel.Position + direction, 0, count - 1);
        if (target != ImagesCarousel.Position)
        {
            ImagesCarousel.ScrollTo(target, animate: true);
        }
    }


#if WINDOWS
    /// <summary>
    /// Buttons already give pointer/Tab/Enter/Space access. Scoped WinUI
    /// accelerators make the same focused buttons answer the Hebrew-flow
    /// arrows without stealing unclaimed arrows from perek navigation.
    /// </summary>
    private void AddFocusedKeyboardNavigation()
    {
        AddArrowAccelerator(PreviousImageButton, Windows.System.VirtualKey.Right, -1);
        AddArrowAccelerator(NextImageButton, Windows.System.VirtualKey.Left, 1);
    }

    private void AddArrowAccelerator(Button button, Windows.System.VirtualKey key, int direction)
    {
        button.HandlerChanged += (_, _) =>
        {
            if (button.Handler?.PlatformView is not Microsoft.UI.Xaml.UIElement element)
            {
                return;
            }
            // WinUI accelerators are global unless ScopeOwner constrains them.
            var scopeOwner = Handler?.PlatformView as Microsoft.UI.Xaml.DependencyObject
                ?? (element as Microsoft.UI.Xaml.FrameworkElement)?.Parent
                ?? element;
            var accelerator = new Microsoft.UI.Xaml.Input.KeyboardAccelerator { Key = key, ScopeOwner = scopeOwner };
            accelerator.Invoked += (_, args) =>
            {
                if (button.IsEnabled)
                {
                    StepImage(direction);
                    args.Handled = true;
                }
            };
            element.KeyboardAccelerators.Add(accelerator);
        };
    }
#endif
}
