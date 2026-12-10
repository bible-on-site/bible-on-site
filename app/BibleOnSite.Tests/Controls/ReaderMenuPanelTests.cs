using BibleOnSite.Config;
using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.ViewModels;
using Fonts;
using Microsoft.Maui;
using Microsoft.Maui.Animations;
using Microsoft.Maui.Controls;
using Microsoft.Maui.Dispatching;
using Microsoft.Maui.Graphics;
using CoreAnimation = Microsoft.Maui.Animations.Animation;

namespace BibleOnSite.Tests.Controls;

/// <summary>
/// Articles-mode capability contract for <see cref="ReaderMenuPanel"/> (#3401):
/// הסתר שם השם remains available while the articles view is the active
/// content. The XAML rows bind their visibility to
/// <see cref="ReaderMenuPanel.IsArticlesMode"/>; these tests pin the surface
/// the shared chrome drives (<see cref="IReaderMenuSurface"/>) and the
/// stale-callback guard — a hidden scripture row must never flip its saved
/// preference even if its activation somehow still fires. The row-hiding
/// binding itself is device-rendered (FlaUI) plus the XAML contract checks.
/// </summary>
[Collection("Application state")]
public class ReaderMenuPanelTests : IDisposable
{
    public void Dispose()
    {
        HomeUxPreview.TestEnabled = null;
        DispatcherProvider.SetCurrent(null);
    }

    [Fact]
    public void PreviewToolsUseAPartialBottomSheetWithCenteredActionsAboveTheDisplayOptions()
    {
        HomeUxPreview.TestEnabled = true;
        var menu = new ReaderMenuPanel { IsVisible = true };
        var card = menu.Children.OfType<Border>().Single();
        var content = card.Content.Should().BeOfType<Grid>().Subject;
        var handle = content.Children.OfType<Grid>().Single();
        var scroll = content.Children.OfType<ScrollView>().Single();
        var rows = scroll.Content.Should().BeOfType<VerticalStackLayout>().Subject;
        var target = rows.Children.OfType<TappableView>().Single();
        var actions = rows.Children.First().Should().BeOfType<HorizontalStackLayout>().Subject;

        card.AutomationId.Should().Be("ReaderToolsSheet");
        card.HorizontalOptions.Should().Be(OperatingSystem.IsWindows() ? LayoutOptions.Center : LayoutOptions.Fill);
        card.VerticalOptions.Should().Be(LayoutOptions.End);
        card.Margin.Should().Be(new Thickness(0));
        handle.AutomationId.Should().Be("ReaderToolsDragHandle");
        Grid.GetRow(handle).Should().Be(0);
        Grid.GetRow(scroll).Should().Be(1);
        content.RowDefinitions.Should().OnlyContain(row => row.Height.IsAuto);
        scroll.VerticalOptions.Should().Be(LayoutOptions.Start);
        scroll.Parent.Should().BeSameAs(content);
        content.Parent.Should().BeSameAs(card);
        rows.Parent.Should().BeSameAs(scroll);
        handle.GestureRecognizers.Should().ContainSingle().Which.Should().BeOfType<PanGestureRecognizer>();
        actions.HorizontalOptions.Should().Be(LayoutOptions.Center);
        actions.Children.OfType<Button>().Select(button => button.AutomationId)
            .Should().Equal("ReaderPreferences", "ReaderScrollToStart");
        var scrollToStart = actions.Children[1].Should().BeOfType<Button>().Subject;
        scrollToStart.Text.Should().Be("להתחלה");
        SemanticProperties.GetDescription(scrollToStart).Should().Be("לתחילת הקריאה");
        scrollToStart.ImageSource.Should().BeOfType<FontImageSource>().Which.Glyph.Should()
            .Be(FluentUI.arrow_upload_20_regular);
        target.MinimumHeightRequest.Should().Be(48);

        menu.Arrange(new Rect(0, 0, 400, 800));
        card.MaximumHeightRequest.Should().Be(400, "tall readers still show a partial sheet");
        menu.Arrange(new Rect(0, 0, 600, 250));
        card.MaximumHeightRequest.Should().Be(226, "the sheet leaves a backdrop on shorter layouts");
        scroll.MaximumHeightRequest.Should().Be(226 - handle.HeightRequest
            - card.Padding.VerticalThickness - 2 * card.StrokeThickness);
    }

    [Fact]
    public void HandleDragSettlesBackOrDismissesTheDrawer()
    {
        HomeUxPreview.TestEnabled = true;
        var menu = new ReaderMenuPanel();
        menu.Toggle();
        var card = menu.Children.OfType<Border>().Single();
        var handler = new Mock<Microsoft.Maui.IViewHandler>();
        handler.Setup(value => value.GetDesiredSize(It.IsAny<double>(), It.IsAny<double>()))
            .Returns(new Size(320, 250));
        card.Handler = handler.Object;
        ((Microsoft.Maui.IView)card).Measure(320, 250);
        card.Arrange(new Rect(0, 0, 320, 250));
        card.Height.Should().Be(250);

        menu.OnHandlePanUpdated(menu, new PanUpdatedEventArgs(GestureStatus.Running, 0, 0, 30));
        card.TranslationY.Should().Be(30);
        menu.OnHandlePanUpdated(menu, new PanUpdatedEventArgs(GestureStatus.Completed, 0));
        card.TranslationY.Should().Be(0);
        menu.IsOpen.Should().BeTrue();

        menu.OnHandlePanUpdated(menu, new PanUpdatedEventArgs(GestureStatus.Running, 1, 0, 110));
        menu.OnHandlePanUpdated(menu, new PanUpdatedEventArgs(GestureStatus.Canceled, 1));
        card.TranslationY.Should().Be(0);
        menu.IsOpen.Should().BeTrue();

        menu.OnHandlePanUpdated(menu, new PanUpdatedEventArgs(GestureStatus.Running, 2, 0, 110));
        menu.OnHandlePanUpdated(menu, new PanUpdatedEventArgs(GestureStatus.Completed, 2));
        card.TranslationY.Should().Be(0);
        menu.IsOpen.Should().BeFalse();
    }

    [Fact]
    public void AnimatedToggleIgnoresRepeatedDismissalAndSettlesClosed()
    {
        var drawer = new AnimatedDrawer();
        drawer.Menu.Toggle();
        drawer.Card.TranslationY.Should().Be(drawer.Card.Height);
        drawer.Tick(75);
        drawer.Card.TranslationY.Should().BeInRange(1, drawer.Card.Height - 1);
        drawer.Tick(220);
        drawer.Card.TranslationY.Should().Be(0);

        drawer.Menu.Toggle();
        drawer.Menu.IsOpen.Should().BeTrue("the card stays visible while animating off screen");
        drawer.Card.InputTransparent.Should().BeTrue();
        drawer.Tick(90);
        var offset = drawer.Card.TranslationY;
        offset.Should().BeInRange(1, drawer.Card.Height - 1);

        drawer.Menu.Toggle();
        drawer.Menu.OnHandlePanUpdated(drawer.Menu, new PanUpdatedEventArgs(GestureStatus.Running, 0, 0, 60));
        drawer.Card.TranslationY.Should().Be(offset);
        drawer.Tick(100);

        drawer.Menu.IsOpen.Should().BeFalse("a second dismissal leaves the original transition running");
        drawer.Card.InputTransparent.Should().BeFalse();
        drawer.Card.TranslationY.Should().Be(0);
    }

    [Fact]
    public void StartingAPanInterruptsTheSlideInAndACanceledDragReturnsToRest()
    {
        var drawer = new AnimatedDrawer();
        drawer.Menu.Toggle();
        drawer.Tick(60);
        var interruptedOffset = drawer.Card.TranslationY;
        interruptedOffset.Should().BeInRange(1, drawer.Card.Height - 1);

        drawer.Menu.OnHandlePanUpdated(drawer.Menu, new PanUpdatedEventArgs(GestureStatus.Started, 0));
        drawer.Tick(220);
        drawer.Card.TranslationY.Should().Be(interruptedOffset, "the open animation must release the card to the drag");
        drawer.Menu.OnHandlePanUpdated(drawer.Menu, new PanUpdatedEventArgs(GestureStatus.Running, 0, 0, 30));
        drawer.Card.TranslationY.Should().Be(30);
        drawer.Menu.OnHandlePanUpdated(drawer.Menu, new PanUpdatedEventArgs(GestureStatus.Canceled, 0));
        drawer.Card.TranslationY.Should().Be(30, "a canceled drag animates back to rest");
        drawer.Tick(150);

        drawer.Menu.IsOpen.Should().BeTrue();
        drawer.Card.TranslationY.Should().Be(0);
    }

    [Fact]
    public void FirstOpeningStartsBelowTheViewportBeforeTheCardIsMeasured()
    {
        var drawer = new AnimatedDrawer(arrangeCard: false);
        drawer.Card.Height.Should().BeLessThanOrEqualTo(0);

        drawer.Menu.Toggle();

        drawer.Menu.IsOpen.Should().BeTrue();
        drawer.Card.TranslationY.Should().Be(drawer.Card.MaximumHeightRequest);
        drawer.ArrangeCard();
        drawer.Tick(220);

        drawer.Menu.IsOpen.Should().BeTrue();
        drawer.Card.TranslationY.Should().Be(0);
    }

    [Fact]
    public void DismissedDrawerIgnoresLateDragAndADetachedDrawerSettlesWithoutAnimation()
    {
        var drawer = new AnimatedDrawer();
        drawer.Menu.OnHandlePanUpdated(drawer.Menu, new PanUpdatedEventArgs(GestureStatus.Running, 0, 0, 80));
        drawer.Card.TranslationY.Should().Be(0, "a late callback must not move a closed card");

        drawer.Menu.Toggle();
        drawer.Tick(220);
        drawer.Menu.Handler = null;
        drawer.Card.Handler = null;
        drawer.Menu.OnHandlePanUpdated(drawer.Menu, new PanUpdatedEventArgs(GestureStatus.Started, 1));
        drawer.Menu.OnHandlePanUpdated(drawer.Menu, new PanUpdatedEventArgs(GestureStatus.Running, 1, 0, 30));
        drawer.Card.TranslationY.Should().Be(30);
        drawer.Menu.OnHandlePanUpdated(drawer.Menu, new PanUpdatedEventArgs(GestureStatus.Canceled, 1));

        drawer.Menu.IsOpen.Should().BeTrue();
        drawer.Card.TranslationY.Should().Be(0);
    }

    [Fact]
    public void AQueuedActionClosesAnAnimatingDismissalBeforeItRuns()
    {
        var drawer = new AnimatedDrawer();
        drawer.Menu.Toggle();
        drawer.Tick(220);
        drawer.Menu.Toggle();
        drawer.Tick(45);
        drawer.Card.InputTransparent.Should().BeTrue();
        var action = FindActionRow(drawer.Menu).Children.OfType<Button>()
            .Single(button => button.AutomationId == "ReaderScrollToStart");
        var requested = false;
        drawer.Menu.ScrollToStartRequested += (_, _) =>
        {
            drawer.Menu.IsOpen.Should().BeFalse();
            drawer.Card.TranslationY.Should().Be(0);
            drawer.Card.InputTransparent.Should().BeFalse();
            requested = true;
        };

        action.SendClicked();
        requested.Should().BeTrue();
        drawer.Menu.Toggle();
        drawer.Tick(220);

        drawer.Menu.IsOpen.Should().BeTrue("the canceled dismissal must not close the reopened drawer");
        drawer.Card.TranslationY.Should().Be(0);
    }

    [Theory]
    [InlineData("ReaderScrollToStart")]
    [InlineData("ReaderPreferences")]
    [InlineData("ReaderShareChapter")]
    public void ReaderActionClosesTheDrawerBeforeRequestingItsOperation(string automationId)
    {
        HomeUxPreview.TestEnabled = true;
        var menu = new ReaderMenuPanel();
        menu.EnableChapterSharing();
        var actions = FindActionRow(menu);
        var action = actions.Children.OfType<Button>().Single(button => button.AutomationId == automationId);
        var calls = 0;

        menu.Toggle();
        action.SendClicked();
        menu.IsOpen.Should().BeFalse("the button still dismisses when the reader has no listener");

        void ObserveRequest(object? sender, EventArgs args)
        {
            sender.Should().BeSameAs(menu);
            menu.IsOpen.Should().BeFalse("the operation must start after the tools no longer cover the reader");
            calls++;
        }
        switch (automationId)
        {
            case "ReaderScrollToStart":
                menu.ScrollToStartRequested += ObserveRequest;
                break;
            case "ReaderPreferences":
                menu.PreferencesRequested += ObserveRequest;
                break;
            case "ReaderShareChapter":
                menu.ShareChapterRequested += ObserveRequest;
                break;
            default:
                throw new ArgumentOutOfRangeException(nameof(automationId));
        }

        menu.Toggle();
        action.SendClicked();
        calls.Should().Be(1);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void BookmarkTheCurrentPerekFromTheToolbarWithItsCurrentState(bool articlesMode)
    {
        HomeUxPreview.TestEnabled = true;
        var dispatcher = new Mock<IDispatcher>();
        var provider = new Mock<IDispatcherProvider>();
        provider.Setup(p => p.GetForCurrentThread()).Returns(dispatcher.Object);
        DispatcherProvider.SetCurrent(provider.Object);
        var preferences = PreferencesService.CreateForTesting(new InMemoryPreferencesStorage());
        var perek = new Perek
        {
            PerekId = 10,
            PerekNumber = 1,
            SeferName = "ויקרא",
            SeferTanahUsName = "Leviticus",
            Date = "2026-01-20",
            HebDate = "טבת",
            Tseit = "18:00"
        };
        var viewModel = new PerekViewModel(preferences, _ => perek);
        viewModel.LoadByPerekId(perek.PerekId);
        var menu = new ReaderMenuPanel { IsArticlesMode = articlesMode };

        menu.ConfigurePreviewBookmark(viewModel);
        menu.EnableChapterSharing();
        menu.EnableChapterSharing();
        var actions = FindActionRow(menu);
        var buttons = actions.Children.OfType<Button>().ToArray();
        buttons.Select(button => button.AutomationId).Should()
            .Equal("ReaderToolsBookmark", "ReaderPreferences", "ReaderScrollToStart", "ReaderShareChapter");
        buttons.Should().AllSatisfy(button =>
        {
            button.WidthRequest.Should().Be(64);
            button.HeightRequest.Should().Be(64);
        });
        var rowWidth = buttons.Sum(button => button.WidthRequest) + actions.Spacing * (buttons.Length - 1);
        (rowWidth + menu.Children.OfType<Border>().Single().Padding.HorizontalThickness).Should().BeLessThan(320);
        buttons[^1].Text.Should().Be("שיתוף");
        SemanticProperties.GetDescription(buttons[^1]).Should().Be("שיתוף הפרק");
        buttons[^1].ImageSource.Should().BeOfType<FontImageSource>().Which.Glyph.Should().Be(FluentUI.share_20_regular);

        var action = buttons[0];
        action.AutomationId.Should().Be("ReaderToolsBookmark");
        action.IsVisible.Should().BeTrue();
        action.Text.Should().Be("סימניה");
        action.ImageSource.Should().BeOfType<FontImageSource>().Which.Glyph.Should().Be(FluentUI.bookmark_20_regular);
        SemanticProperties.GetDescription(action).Should().Be("שמירת סימניה: ויקרא א");
        ToolTipProperties.GetText(action).Should().Be("שמירת סימניה: ויקרא א");
        action.BorderWidth.Should().Be(1);
        action.FontAttributes.Should().Be(FontAttributes.None);

        menu.Toggle();
        action.SendClicked();
        menu.IsOpen.Should().BeFalse();
        preferences.IsBookmarked(perek.PerekId).Should().BeTrue();
        action.Text.Should().Be("הסר סימניה");
        action.ImageSource.Should().BeOfType<FileImageSource>().Which.File.Should().Be("bookmark_filled.png");
        SemanticProperties.GetDescription(action).Should().Be("הסר סימניה: ויקרא א");
        ToolTipProperties.GetText(action).Should().Be("הסר סימניה: ויקרא א");
        action.BorderWidth.Should().Be(2);
        action.FontAttributes.Should().Be(FontAttributes.Bold);

        menu.Toggle();
        action.SendClicked();
        menu.IsOpen.Should().BeFalse();
        preferences.IsBookmarked(perek.PerekId).Should().BeFalse();
        action.Text.Should().Be("סימניה");
        action.ImageSource.Should().BeOfType<FontImageSource>().Which.Glyph.Should().Be(FluentUI.bookmark_20_regular);
        SemanticProperties.GetDescription(action).Should().Be("שמירת סימניה: ויקרא א");
        ToolTipProperties.GetText(action).Should().Be("שמירת סימניה: ויקרא א");
        action.BorderWidth.Should().Be(1);
        action.FontAttributes.Should().Be(FontAttributes.None);

        preferences.AddBookmark(perek.PerekId);
        action.Text.Should().Be("הסר סימניה");
        action.ImageSource.Should().BeOfType<FileImageSource>().Which.File.Should().Be("bookmark_filled.png");
        SemanticProperties.GetDescription(action).Should().Be("הסר סימניה: ויקרא א");
        ToolTipProperties.GetText(action).Should().Be("הסר סימניה: ויקרא א");
        action.BorderWidth.Should().Be(2);
        action.FontAttributes.Should().Be(FontAttributes.Bold);
    }

    [Fact]
    public void ToolsDismissOnTheBackdropAndOnActionsWithNoActiveListener()
    {
        HomeUxPreview.TestEnabled = true;
        var menu = new ReaderMenuPanel();
        var backdrop = menu.Children.OfType<Grid>().Single();
        var tap = backdrop.GestureRecognizers.OfType<TapGestureRecognizer>().Single();

        menu.Toggle();
        tap.SendTapped(backdrop, null);
        menu.IsOpen.Should().BeFalse("tapping outside the scrollable card dismisses it");

        var args = new TappedEventArgs(null);
        menu.Toggle();
        menu.OnShnayimMikraTapped(menu, args);
        menu.IsOpen.Should().BeFalse();
        menu.Toggle();
        menu.OnTikkunKorimTapped(menu, args);
        menu.IsOpen.Should().BeFalse();
        menu.Toggle();
        menu.OnDivineNameMaskingTapped(menu, args);
        menu.IsOpen.Should().BeFalse();
    }

    [Fact]
    public void IsArticlesMode_DefaultsToScriptureMenu()
    {
        IReaderMenuSurface menu = new ReaderMenuPanel();

        menu.IsArticlesMode.Should().BeFalse(
            "a fresh menu serves scripture content until the chrome says otherwise");
    }

    [Fact]
    public void TaamimPickerVisibility_RequiresAnApplicablePassageAndScriptureMode()
    {
        var menu = new ReaderMenuPanel();

        menu.IsTaamimPickerVisible.Should().BeFalse();
        menu.IsTaamimApplicable = true;
        menu.IsTaamimPickerVisible.Should().BeTrue();
        menu.IsArticlesMode = true;
        menu.IsTaamimPickerVisible.Should().BeFalse(
            "the cantillation choice is scripture-only, like the other reading modes");
        menu.IsArticlesMode = false;
        menu.IsTaamimPickerVisible.Should().BeTrue();
    }

    [Fact]
    public void ScriptureActivation_InScriptureMode_RaisesToggledAndCloses()
    {
        var menu = new ReaderMenuPanel();
        var shnayim = 0;
        var tikkun = 0;
        var masking = 0;
        menu.ShnayimMikraToggled += (_, _) => shnayim++;
        menu.TikkunKorimToggled += (_, _) => tikkun++;
        menu.DivineNameMaskingToggled += (_, _) => masking++;

        menu.IsVisible = true;
        menu.OnShnayimMikraTapped(menu, new TappedEventArgs(null));
        menu.IsOpen.Should().BeFalse("a row tap dismisses the panel");
        menu.IsVisible = true;
        menu.OnTikkunKorimTapped(menu, new TappedEventArgs(null));
        menu.IsOpen.Should().BeFalse();
        menu.IsVisible = true;
        menu.OnDivineNameMaskingTapped(menu, new TappedEventArgs(null));

        shnayim.Should().Be(1);
        tikkun.Should().Be(1);
        masking.Should().Be(1);
        menu.IsOpen.Should().BeFalse("every row tap dismisses the panel");
    }

    [Fact]
    public void ScriptureActivation_InArticlesMode_NeverRaisesToggled()
    {
        var menu = new ReaderMenuPanel { IsArticlesMode = true };
        var shnayim = 0;
        var tikkun = 0;
        var masking = 0;
        menu.ShnayimMikraToggled += (_, _) => shnayim++;
        menu.TikkunKorimToggled += (_, _) => tikkun++;
        menu.DivineNameMaskingToggled += (_, _) => masking++;

        // A hidden row cannot be tapped, but a stale/queued activation must
        // still not flip the saved שניים מקרא / תיקון קוראים modes (#3401).
        menu.OnShnayimMikraTapped(menu, new TappedEventArgs(null));
        menu.OnTikkunKorimTapped(menu, new TappedEventArgs(null));
        menu.OnDivineNameMaskingTapped(menu, new TappedEventArgs(null));

        shnayim.Should().Be(0, "the hidden scripture action is inert in articles mode");
        tikkun.Should().Be(0, "the hidden scripture action is inert in articles mode");
        masking.Should().Be(1, "הסתר שם השם stays live — it is the one article-applicable action");
    }

    [Fact]
    public void ScriptureActivation_WhenModeRestored_RaisesToggledAgain()
    {
        var menu = new ReaderMenuPanel();
        var toggles = 0;
        menu.ShnayimMikraToggled += (_, _) => toggles++;
        menu.IsArticlesMode = true;

        menu.OnShnayimMikraTapped(menu, new TappedEventArgs(null));
        toggles.Should().Be(0);

        // Returning to the text view restores the full scripture menu — the
        // saved mode keeps its value and its row activates again.
        menu.IsArticlesMode = false;

        menu.OnShnayimMikraTapped(menu, new TappedEventArgs(null));
        toggles.Should().Be(1);
    }

    private static HorizontalStackLayout FindActionRow(ReaderMenuPanel menu)
    {
        var card = menu.Children.OfType<Border>().Single();
        var content = card.Content.Should().BeOfType<Grid>().Subject;
        var scroll = content.Children.OfType<ScrollView>().Single();
        return scroll.Content.Should().BeOfType<VerticalStackLayout>().Subject.Children.OfType<HorizontalStackLayout>().Single();
    }

    private sealed class AnimatedDrawer
    {
        private readonly List<CoreAnimation> _pending = new();

        public AnimatedDrawer(bool arrangeCard = true)
        {
            HomeUxPreview.TestEnabled = true;
            Menu = new ReaderMenuPanel();
            Card = Menu.Children.OfType<Border>().Single();

            var ticker = new Mock<ITicker>();
            ticker.SetupGet(t => t.SystemEnabled).Returns(true);
            var manager = new Mock<IAnimationManager>();
            manager.SetupGet(m => m.Ticker).Returns(ticker.Object);
            manager.Setup(m => m.Add(It.IsAny<CoreAnimation>())).Callback<CoreAnimation>(a => _pending.Add(a));
            manager.Setup(m => m.Remove(It.IsAny<CoreAnimation>())).Callback<CoreAnimation>(a => _pending.Remove(a));
            var dispatcher = new Mock<IDispatcher>();
            dispatcher.Setup(d => d.Dispatch(It.IsAny<Action>())).Returns((Action action) =>
            {
                action();
                return true;
            });
            var services = new Mock<IServiceProvider>();
            services.Setup(s => s.GetService(typeof(IDispatcher))).Returns(dispatcher.Object);
            services.Setup(s => s.GetService(typeof(IAnimationManager))).Returns(manager.Object);
            var context = new Mock<IMauiContext>();
            context.SetupGet(c => c.Services).Returns(services.Object);

            foreach (var view in new View[] { Menu, Card })
            {
                var handler = new Mock<IViewHandler>();
                handler.SetupGet(h => h.MauiContext).Returns(context.Object);
                handler.Setup(h => h.GetDesiredSize(It.IsAny<double>(), It.IsAny<double>()))
                    .Returns(new Size(320, 250));
                view.Handler = handler.Object;
            }
            if (arrangeCard)
            {
                ArrangeCard();
            }
        }

        public ReaderMenuPanel Menu { get; }
        public Border Card { get; }

        public void ArrangeCard()
        {
            ((IView)Card).Measure(320, 250);
            Card.Arrange(new Rect(0, 0, 320, 250));
        }

        public void Tick(double milliseconds)
        {
            foreach (var animation in _pending.ToArray())
            {
                animation.Tick(milliseconds);
            }
            _pending.RemoveAll(animation => animation.HasFinished);
        }
    }
}
