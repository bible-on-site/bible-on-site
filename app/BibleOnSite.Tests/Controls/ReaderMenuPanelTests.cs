using BibleOnSite.Config;
using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.ViewModels;
using Fonts;
using Microsoft.Maui.Controls;
using Microsoft.Maui.Dispatching;
using Microsoft.Maui.Graphics;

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
    public void PreviewToolsStartWithAFullWidthActionBarAboveTheDisplayOptions()
    {
        HomeUxPreview.TestEnabled = true;
        var menu = new ReaderMenuPanel { IsVisible = true };
        var card = menu.Children.OfType<Border>().Single();
        var scroll = card.Content.Should().BeOfType<ScrollView>().Subject;
        var rows = scroll.Content.Should().BeOfType<VerticalStackLayout>().Subject;
        var target = rows.Children.OfType<TappableView>().Single();
        var actions = rows.Children.First().Should().BeOfType<Grid>().Subject;

        card.HorizontalOptions.Should().Be(LayoutOptions.Fill);
        card.VerticalOptions.Should().Be(LayoutOptions.Start);
        card.Margin.Should().Be(new Thickness(0));
        actions.ColumnDefinitions.Should().HaveCount(2).And.OnlyContain(column => column.Width.IsStar);
        actions.Children.OfType<Button>().Select(button => button.AutomationId)
            .Should().Equal("ReaderPreferences", "ReaderScrollToStart");
        actions.Children.OfType<Button>().Select(Grid.GetColumn).Should().Equal(0, 1);
        var scrollToStart = actions.Children[1].Should().BeOfType<Button>().Subject;
        scrollToStart.Text.Should().Be("להתחלה");
        SemanticProperties.GetDescription(scrollToStart).Should().Be("לתחילת הקריאה");
        scrollToStart.ImageSource.Should().BeOfType<FontImageSource>().Which.Glyph.Should()
            .Be(FluentUI.arrow_upload_20_regular);
        target.MinimumHeightRequest.Should().Be(48);

        menu.Arrange(new Rect(0, 0, 400, 800));
        card.MaximumHeightRequest.Should().Be(692);
        menu.Arrange(new Rect(0, 0, 600, 330));
        card.MaximumHeightRequest.Should().Be(222, "the panel keeps the bottom dock clear on shorter layouts");
    }

    [Theory]
    [InlineData("ReaderScrollToStart")]
    [InlineData("ReaderPreferences")]
    public void ReaderActionClosesTheToolbarBeforeRequestingItsOperation(string automationId)
    {
        HomeUxPreview.TestEnabled = true;
        var menu = new ReaderMenuPanel();
        var card = menu.Children.OfType<Border>().Single();
        var scroll = card.Content.Should().BeOfType<ScrollView>().Subject;
        var rows = scroll.Content.Should().BeOfType<VerticalStackLayout>().Subject;
        var actions = rows.Children.First().Should().BeOfType<Grid>().Subject;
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
        var card = menu.Children.OfType<Border>().Single();
        var scroll = card.Content.Should().BeOfType<ScrollView>().Subject;
        var rows = scroll.Content.Should().BeOfType<VerticalStackLayout>().Subject;
        var actions = rows.Children[0].Should().BeOfType<Grid>().Subject;
        actions.ColumnDefinitions.Should().HaveCount(3).And.OnlyContain(column => column.Width.IsStar);
        actions.Children.OfType<Button>().Select(Grid.GetColumn).Should().Equal(0, 1, 2);
        var action = actions.Children[0].Should().BeOfType<Button>().Subject;
        action.AutomationId.Should().Be("ReaderToolsBookmark");
        action.IsVisible.Should().BeTrue();
        action.Text.Should().Be("סימנייה");
        SemanticProperties.GetDescription(action).Should().Be("שמירת סימנייה: ויקרא א");
        ToolTipProperties.GetText(action).Should().Be("שמירת סימנייה: ויקרא א");
        action.BorderWidth.Should().Be(1);
        action.FontAttributes.Should().Be(FontAttributes.None);

        menu.Toggle();
        action.SendClicked();
        menu.IsOpen.Should().BeFalse();
        preferences.IsBookmarked(perek.PerekId).Should().BeTrue();
        SemanticProperties.GetDescription(action).Should().Be("הסרת סימנייה: ויקרא א");
        ToolTipProperties.GetText(action).Should().Be("הסרת סימנייה: ויקרא א");
        action.BorderWidth.Should().Be(2);
        action.FontAttributes.Should().Be(FontAttributes.Bold);

        menu.Toggle();
        action.SendClicked();
        menu.IsOpen.Should().BeFalse();
        preferences.IsBookmarked(perek.PerekId).Should().BeFalse();
        action.Text.Should().Be("סימנייה");
        SemanticProperties.GetDescription(action).Should().Be("שמירת סימנייה: ויקרא א");
        ToolTipProperties.GetText(action).Should().Be("שמירת סימנייה: ויקרא א");
        action.BorderWidth.Should().Be(1);
        action.FontAttributes.Should().Be(FontAttributes.None);

        preferences.AddBookmark(perek.PerekId);
        SemanticProperties.GetDescription(action).Should().Be("הסרת סימנייה: ויקרא א");
        ToolTipProperties.GetText(action).Should().Be("הסרת סימנייה: ויקרא א");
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
}
