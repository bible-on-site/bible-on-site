using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.ViewModels;
#if WINDOWS
using Microsoft.UI.System;
using Windows.UI.ViewManagement;
#endif

namespace BibleOnSite.Pages;

/// <summary>
/// עלון יומי (#2806, links #2942): the daily-bulletin join cards mirroring
/// the website's public join surface — Telegram, WhatsApp and email —
/// bound to the stable first-party /bulletin/{channel}/join routes. Supports the
/// ?channel= deep link, which scrolls the matching card into view.
/// </summary>
#pragma warning disable S2333 // MAUI XAML generates the other partial declaration and controls.
public partial class DailyBulletinPage : ContentPage, IQueryAttributable
#pragma warning restore S2333
{
    private readonly DailyBulletinViewModel _viewModel;
    private int? _pendingCardIndex;
#if WINDOWS
    private readonly Grid _desktopCards = new()
    {
        FlowDirection = FlowDirection.RightToLeft,
        HorizontalOptions = LayoutOptions.Center,
        VerticalOptions = LayoutOptions.Start,
        Margin = new Thickness(DailyBulletinDesktopLayout.Gutter, 4),
        ColumnSpacing = DailyBulletinDesktopLayout.Gutter,
        RowSpacing = DailyBulletinDesktopLayout.Gutter,
    };
    private readonly UISettings _uiSettings = new();
    private ThemeSettings? _desktopThemeSettings;
    private DailyBulletinDesktopLayout _desktopLayout;
#endif

    public DailyBulletinPage()
    {
        InitializeComponent();
        _viewModel = new DailyBulletinViewModel();
#if WINDOWS
        InitializeDesktopCards();
#endif
        BindingContext = _viewModel;
    }

    /// <summary>
    /// ?channel=whatsapp (and friends) reveals the matching card. Before the
    /// first layout the index is held until <see cref="OnSizeAllocated"/>;
    /// a reduced-motion user then gets an instant scroll instead of an
    /// animated one.
    /// </summary>
    public void ApplyQueryAttributes(IDictionary<string, object> query)
    {
        if (!query.TryGetValue("channel", out var channel) || channel is not string key)
        {
            return;
        }

        _pendingCardIndex = BulletinJoinCards.PositionForKey(key);
        _ = RevealPendingCardAsync();
    }

    protected override void OnSizeAllocated(double width, double height)
    {
        base.OnSizeAllocated(width, height);
        _ = RevealPendingCardAsync();
    }

    private void OnJoinButtonBindingContextChanged(object? sender, EventArgs e)
    {
        if (sender is Button { BindingContext: BulletinJoinCard card, AutomationId: null } button)
        {
#if WINDOWS
            button.AutomationId = card.Key switch
            {
                "telegram" => "TelegramJoinButton",
                "whatsapp" => "WhatsAppJoinButton",
                "email" => "EmailJoinButton",
                _ => card.AutomationId,
            };
#else
            button.AutomationId = card.AutomationId;
#endif
        }
    }

    private void OnJoinButtonHandlerChanged(object? sender, EventArgs e)
    {
#if WINDOWS
        if (sender is Button { Handler.PlatformView: Microsoft.UI.Xaml.Controls.Button nativeButton })
        {
            nativeButton.UseSystemFocusVisuals = true;
        }
#endif
    }

#if WINDOWS
    private void InitializeDesktopCards()
    {
        var template = BindableLayout.GetItemTemplate(JoinCards)!;
        foreach (var item in _viewModel.Cards)
        {
            var card = (Border)template.CreateContent();
            card.BindingContext = item;
            card.Margin = 0;
            card.MaximumWidthRequest = double.PositiveInfinity;
            card.ClearValue(ShadowProperty);
            card.SizeChanged += (_, _) => _ = RevealPendingCardAsync();
            _desktopCards.Children.Add(card);
        }

        ArrangeDesktopCards(useCardRow: false);
        CardsScroll.Content = _desktopCards;
        CardsScroll.SizeChanged += (_, _) => UpdateDesktopLayout();
    }

    private void UpdateDesktopLayout()
    {
        var layout = DailyBulletinDesktopLayout.Measure(CardsScroll.Width);
        if (layout.ContentWidth <= 0 || layout == _desktopLayout)
        {
            return;
        }

        if (layout.UseCardRow != _desktopLayout.UseCardRow)
        {
            ArrangeDesktopCards(layout.UseCardRow);
        }

        _desktopLayout = layout;
        _desktopCards.WidthRequest = layout.ContentWidth;
    }

    private void ArrangeDesktopCards(bool useCardRow)
    {
        _desktopCards.ColumnDefinitions.Clear();
        _desktopCards.RowDefinitions.Clear();
        _desktopCards.ColumnDefinitions.Add(new ColumnDefinition(GridLength.Star));
        _desktopCards.RowDefinitions.Add(new RowDefinition(GridLength.Auto));

        for (var index = 0; index < _desktopCards.Children.Count; index++)
        {
            if (index > 0)
            {
                if (useCardRow)
                {
                    _desktopCards.ColumnDefinitions.Add(new ColumnDefinition(GridLength.Star));
                }
                else
                {
                    _desktopCards.RowDefinitions.Add(new RowDefinition(GridLength.Auto));
                }
            }

            var card = (Border)_desktopCards.Children[index];
            Grid.SetColumn(card, useCardRow ? index : 0);
            Grid.SetRow(card, useCardRow ? 0 : index);
        }
    }

    protected override void OnAppearing()
    {
        base.OnAppearing();
        if (Window?.Handler?.PlatformView is Microsoft.UI.Xaml.Window nativeWindow)
        {
            _desktopThemeSettings = ThemeSettings.CreateForWindowId(nativeWindow.AppWindow.Id);
            _desktopThemeSettings.Changed += OnDesktopThemeChanged;
        }
        ApplyDesktopCardColors();
    }

    protected override void OnDisappearing()
    {
        if (_desktopThemeSettings is not null)
        {
            _desktopThemeSettings.Changed -= OnDesktopThemeChanged;
            _desktopThemeSettings = null;
        }
        base.OnDisappearing();
    }

    private void OnDesktopThemeChanged(ThemeSettings sender, object args) =>
        Dispatcher.Dispatch(ApplyDesktopCardColors);

    private void ApplyDesktopCardColors()
    {
        var highContrast = _desktopThemeSettings?.HighContrast == true;
        var surface = highContrast ? ReadSystemColor(UIColorType.Background) : Colors.White;
        var title = highContrast ? ReadSystemColor(UIColorType.Foreground) : Color.FromArgb("#303030");
        var description = highContrast ? title : Color.FromArgb("#525252");
        var border = highContrast ? title : Color.FromArgb("#E3E7ED");

        foreach (var card in _desktopCards.Children.OfType<Border>())
        {
            card.SetAppThemeColor(BackgroundColorProperty, surface, highContrast ? surface : Color.FromArgb("#242424"));
            card.SetAppTheme<Brush>(Border.StrokeProperty,
                new SolidColorBrush(border),
                new SolidColorBrush(highContrast ? border : Color.FromArgb("#595959")));
            card.FindByName<Label>("CardTitle").SetAppThemeColor(Label.TextColorProperty,
                title, highContrast ? title : Color.FromArgb("#F1F1F1"));
            card.FindByName<Label>("CardDescription").SetAppThemeColor(Label.TextColorProperty,
                description, highContrast ? description : Color.FromArgb("#CECECE"));
        }
    }

    private Color ReadSystemColor(UIColorType type)
    {
        var color = _uiSettings.GetColorValue(type);
        return Color.FromRgba(color.R, color.G, color.B, color.A);
    }
#endif

    private async Task RevealPendingCardAsync()
    {
#if WINDOWS
        var cards = _desktopCards.Children;
#else
        var cards = JoinCards.Children;
#endif
        if (_pendingCardIndex is not { } index
            || index >= cards.Count
            || CardsScroll.Height <= 0
            || cards[index] is not VisualElement card)
        {
            return;
        }

#if WINDOWS
        if (card.Height <= 0)
        {
            return;
        }
#endif
        _pendingCardIndex = null;
        await CardsScroll.ScrollToAsync(
            card, ScrollToPosition.Center, MotionPreferences.PlatformPrefersMotion());
    }
}
