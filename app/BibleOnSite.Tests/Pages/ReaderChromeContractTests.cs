using System.Text.RegularExpressions;
using System.Xml.Linq;
using BibleOnSite.Helpers;
using FluentAssertions;
using Microsoft.Maui.Controls;

namespace BibleOnSite.Tests.Pages;

/// <summary>
/// Source-level contract for the shared reader chrome (#2573): every reader
/// page declares the same chrome surfaces and routes their events through
/// <c>ReaderChrome</c> in code — no page may drift back to wiring the
/// bottom bar, perushim sheet, articles view, exit button or fan <c>Opening</c>
/// in XAML (that wiring is exactly what used to duplicate — and diverge —
/// across the three divisions). Behavioral coverage lives in
/// <c>ReaderChromeTests</c>.
/// </summary>
public class ReaderChromeContractTests
{
    private static readonly string AppRoot = FindAppRoot();
    private static readonly XNamespace Maui = "http://schemas.microsoft.com/dotnet/2021/maui";
    private static readonly XNamespace Controls = "clr-namespace:BibleOnSite.Controls";

    private static XDocument Page(string file) => XDocument.Load(Path.Join(AppRoot, "Pages", file));

    private static string CodeBehind(string file) =>
        File.ReadAllText(Path.Join(AppRoot, "Pages", file));

    [Theory]
    [InlineData("PerekPage.xaml", "PerekSource")]
    [InlineData("ParashaPage.xaml", "ParashaSource")]
    public void Search_hint_shares_the_clipped_title_slot(string pageFile, string titleId)
    {
        var document = Page(pageFile);
        var hint = document.Descendants(Controls + "TappableView")
            .Single(view => (string?)view.Attribute("AutomationId") == "SearchIntroduction");
        var title = document.Descendants(Maui + "Button")
            .Single(button => (string?)button.Attribute("AutomationId") == titleId);

        hint.Parent.Should().BeSameAs(title.Parent);
        ((string?)hint.Parent!.Attribute("IsClippedToBounds")).Should().Be("True");
        ((string?)hint.Attribute("HorizontalOptions")).Should().Be("Fill");
        ((string?)hint.Attribute("Margin")).Should().Contain("NormalNavigationTitle");
        hint.Attribute("WidthRequest").Should().BeNull();
        ((string?)hint.Descendants(Maui + "Label").Single().Attribute("MaxLines")).Should().Be("1");
    }

    [Fact]
    public void Reader_bottom_bar_names_perushim_correctly_for_accessibility_and_pointer_help()
    {
        var bar = XDocument.Load(Path.Join(AppRoot, "Controls", "ReaderBottomBar.xaml"));
        var perushim = bar.Descendants(Maui + "Button")
            .Single(button => (string?)button.Attribute("AutomationId") == "PerushimChevronButton");

        ((string?)perushim.Attribute("SemanticProperties.Description")).Should().Be("פירושים");
        ((string?)perushim.Attribute("ToolTipProperties.Text")).Should().Be("פירושים");
    }

    [Fact]
    public void Windows_preview_dock_keeps_a_visible_fullscreen_action_with_its_shortcut_hint()
    {
        var code = File.ReadAllText(Path.Join(AppRoot, "Controls", "ReaderBottomBar.xaml.cs"));
        code.Should().Contain("_previewFullscreen = PreviewSquare(\"מסך מלא\", \"FullScreenButton\"",
            "F11 alone leaves Windows fullscreen undiscoverable to pointer users");
        code.Should().Contain("ToolTipProperties.SetText(_previewFullscreen, \"מסך מלא (F11)\")");
        code.Should().Contain("actions.Add(_previewFullscreen);");
        code.Should().Contain("MinimumWidthRequest = DockSquare, MinimumHeightRequest = DockSquare",
            "captions must be allowed to grow at 200% Windows text scaling instead of clipping inside fixed tiles");
        code.Should().Contain("MinimumWidthRequest = DockModeWidth",
            "the reading/articles segment width also grows with scaled captions");
        code.Should().Contain("MinimumHeightRequest = DockSquare",
            "the reading/articles segment keeps its fixed hit-target height while captions scale");
        code.Should().Contain("TextScaleFactorChanged += OnDockTextScaleFactorChanged",
            "the dock reacts when the user changes Windows text scaling while the reader is open");
        code.Should().Contain("compact ? ReadingDockText : ReadingFullDockText",
            "100% text keeps the descriptive captions while scaled text reflows to compact labels");
        code.Should().Contain("Math.Clamp(textScaleFactor, 1, 1.45)",
            "the slots use the maximum growth that still keeps the visible dock inside the scripture lane");
        code.Should().Contain("FontAutoScalingEnabled = false",
            "the dock's FontImageSource glyphs stay fixed inside the scaled caption slots");
    }

    [Fact]
    public void Reader_bottom_bar_can_receive_focus_back_from_the_perushim_sheet()
    {
        var code = File.ReadAllText(Path.Join(AppRoot, "Controls", "ReaderBottomBar.xaml.cs"));
        code.Should().Contain("public void FocusPerushimToggle()");
        code.Should().Contain("var target = _previewPerushim ?? PerushimChevronButton;",
            "preview and legacy chrome each focus their actual visible perushim entry point");
        code.Should().Contain("target.Focus();");
    }

    [Theory]
    [InlineData("PerekPage.xaml")]
    [InlineData("ParashaPage.xaml")]
    [InlineData("MasoraPage.xaml")]
    [InlineData("MoedPage.xaml")]
    public void Windows_reader_toolbar_has_pointer_unit_navigation(string pageFile)
    {
        var doc = Page(pageFile);
        var buttons = doc.Descendants(Controls + "ReaderUnitNavigationButtons").Single();
        ((string?)buttons.Attribute("IsVisible")).Should().Be("{OnPlatform Default=false, WinUI=true}",
            "desktop readers need visible previous/next targets while touch platforms keep their compact chrome");
    }

    // — Shared surfaces: one of each, on every reader ————————————————————————

    [Theory]
    [InlineData("PerekPage.xaml")]
    [InlineData("ParashaPage.xaml")]
    [InlineData("MasoraPage.xaml")]
    public void Reader_declares_the_shared_chrome_surfaces(string pageFile)
    {
        var doc = Page(pageFile);
        doc.Descendants(Controls + "ReaderBottomBar").Should().ContainSingle();
        doc.Descendants(Controls + "PerushimSheet").Should().ContainSingle();
        doc.Descendants(Controls + "ReaderArticlesView").Should().ContainSingle();
        doc.Descendants(Controls + "ReaderFanMenu").Should().ContainSingle();
        doc.Descendants(Controls + "ReaderFanMenu.Satellites").Should().ContainSingle();
        doc.Descendants(Controls + "ReaderExitFullscreenButton").Should().ContainSingle();
    }

    // — Coordinator-owned wiring: the page must not re-handle chrome events ——

    [Theory]
    [InlineData("PerekPage.xaml")]
    [InlineData("ParashaPage.xaml")]
    [InlineData("MasoraPage.xaml")]
    public void Reader_chrome_events_are_not_wired_in_xaml(string pageFile)
    {
        var doc = Page(pageFile);

        doc.Descendants(Controls + "ReaderBottomBar").Single().Attributes()
            .Select(a => a.Name.LocalName)
            .Should().NotContain(
                ["PerushimToggleRequested", "TextModeRequested", "ArticlesRequested", "FullScreenRequested"],
                "the coordinator subscribes the bottom bar itself — a XAML handler would duplicate its work");

        doc.Descendants(Controls + "PerushimSheet").Single().Attribute("IsOpenChanged")
            .Should().BeNull("the coordinator mirrors the sheet's open state onto the chevron");

        doc.Descendants(Controls + "ReaderArticlesView").Single().Attribute("ArticleSelected")
            .Should().BeNull("the coordinator owns article-tap bookkeeping and navigation");

        doc.Descendants(Controls + "ReaderExitFullscreenButton").Single().Attribute("ExitRequested")
            .Should().BeNull("the coordinator restores the chrome on exit");

        doc.Descendants(Controls + "ReaderFanMenu").Single().Attribute("Opening")
            .Should().BeNull("the coordinator refreshes prev/next as the fan opens");
    }

    [Theory]
    [InlineData("PerekPage.xaml.cs")]
    [InlineData("ParashaPage.xaml.cs")]
    [InlineData("MasoraPage.xaml.cs")]
    public void Reader_routes_chrome_through_the_coordinator(string codeFile)
    {
        var code = CodeBehind(codeFile);
        code.Should().MatchRegex(new Regex(
            @"private\s+ReaderChrome\s+_chrome\b",
            RegexOptions.Multiline),
            "each reader keeps the shared coordinator as a field (#2573)");
        code.Should().Contain("SetupReaderChrome", "each reader wires its surfaces and division adapters once");
        code.Should().NotContain("_isShowingArticles",
            "the articles/text swap state is owned by the coordinator, not duplicated per page");
    }

    [Fact]
    public void Home_navigation_reader_composes_the_gallery_into_its_scrolling_header()
    {
        var code = CodeBehind("PerekPage.HomeUx.cs");
        code.Should().Contain("var headerContent = list.Header as VerticalStackLayout",
            "an illustration header must not leave the chapter heading pinned behind the toolbar");
        code.Should().Contain("headerContent.Children.Insert(0, heading)",
            "the realized gallery wrapper stays in place while the heading joins its scrolling header");
    }

    // — Menu content mode (#3401): the ⋮ menu follows the articles/text swap —

    /// <summary>Only readers carrying a ⋮ options menu hand it to the
    /// coordinator — readers without one declare the null surface
    /// explicitly so the swap contract stays complete.</summary>
    [Theory]
    [InlineData("PerekPage.xaml.cs", "MenuPanel = ReaderMenuOverlay")]
    [InlineData("ParashaPage.xaml.cs", "MenuPanel = ReaderMenuOverlay")]
    [InlineData("MasoraPage.xaml.cs", "MenuPanel = null")]
    [InlineData("MoedPage.xaml.cs", "MenuPanel = null")]
    public void Reader_declares_its_menu_surface_to_the_coordinator(string codeFile, string menuSurface)
    {
        var code = CodeBehind(codeFile);
        code.Should().Contain(menuSurface,
            "the coordinator drives the menu's articles mode — a page that hides the wiring leaves stale actions (#3401)");
    }

    [Fact]
    public void MenuPanel_hides_scripture_rows_by_mode_not_the_masking_row()
    {
        var doc = XDocument.Load(Path.Join(AppRoot, "Controls", "ReaderMenuPanel.xaml"));
        var rows = doc.Descendants(Controls + "TappableView").ToList();
        rows.Should().HaveCount(3, "the menu is שניים מקרא, תיקון קוראים and הסתר שם השם");

        var scriptureRows = rows
            .Where(row => row.Attribute("IsVisible")?.Value.Contains("IsArticlesMode") == true)
            .ToList();
        scriptureRows.Should().HaveCount(2,
            "both scripture actions collapse on the shared mode — no blank space, hit target or a11y stop (#3401)");
        scriptureRows.Select(row => row.Attribute("Activated")?.Value)
            .Should().BeEquivalentTo("OnShnayimMikraTapped", "OnTikkunKorimTapped");

        var maskingRow = rows.Single(row => row.Attribute("Activated")?.Value == "OnDivineNameMaskingTapped");
        maskingRow.Attribute("IsVisible").Should().BeNull(
            "הסתר שם השם is the one action that still applies to article content");
    }

    [Theory]
    [InlineData("PerekPage.xaml")]
    [InlineData("ParashaPage.xaml")]
    public void Menu_readers_keep_the_width_heavy_taamim_picker_out_of_the_top_bar(string pageFile)
    {
        var page = Page(pageFile);
        page.Descendants(Controls + "TaamimModePicker").Should().BeEmpty(
            "on narrow phones the search, bookmark and menu controls must keep their top-bar width");
        page.Descendants(Controls + "ReaderMenuPanel").Single().Attribute("IsTaamimApplicable")?.Value
            .Should().Be("{Binding IsTaamimApplicable}",
                "the page feeds its contextual passage applicability into the shared menu");

        var menu = XDocument.Load(Path.Join(AppRoot, "Controls", "ReaderMenuPanel.xaml"));
        var root = menu.Root!;
        root.Element(Maui + "Grid.GestureRecognizers").Should().BeNull(
            "dismissal must not sit on an ancestor of the menu card — iOS would otherwise deliver picker taps to both recognizers");
        root.Elements().Select(element => element.Name.LocalName).Should().Equal(["Grid", "Border"],
            "the full-size dismissal backdrop stays behind the menu card as its sibling");
        var gestureContainer = root.Elements(Maui + "Grid").Single()
            .Element(Maui + "Grid.GestureRecognizers");
        gestureContainer.Should().NotBeNull(
            "the sibling backdrop must own the outside-tap recognizer");
        var dismissTap = gestureContainer!.Elements(Maui + "TapGestureRecognizer").Single();
        dismissTap.Attribute("Tapped")?.Value.Should().Be("OnDismissed",
            "only page taps outside the card dismiss the menu");

        var picker = menu.Descendants(Controls + "TaamimModePicker").Should().ContainSingle().Subject;
        picker.Parent?.Attribute("IsVisible")?.Value.Should().Be("{Binding IsTaamimPickerVisible, Source={x:Reference ReaderMenuPanelRoot}}",
            "the menu row appears only for an applicable scripture passage outside articles mode");
        picker.Ancestors(Maui + "Border").Should().ContainSingle(
            "the native picker lives inside the sibling card, outside the dismissal surface's hit-test chain");
    }

    [Fact]
    public void Auto_hidden_chrome_counts_keyboard_focus_inside_any_descendant()
    {
        var chrome = new Grid();
        var button = new Button();
        chrome.Children.Add(button);

        ReaderChromeFocus.HasKeyboardFocus(chrome).Should().BeFalse();
        button.SetValue(VisualElement.IsFocusedPropertyKey, true);
        ReaderChromeFocus.HasKeyboardFocus(chrome).Should().BeTrue(
            "the idle fade must not hide chrome out from under a focused toolbar or dock control");
    }

    private static string FindAppRoot()
    {
        var dir = AppContext.BaseDirectory;
        while (dir != null)
        {
            var candidate = Path.Join(dir, "BibleOnSite");
            if (Directory.Exists(candidate) && File.Exists(Path.Join(candidate, "BibleOnSite.csproj")))
            {
                return candidate;
            }

            var siblingCandidate = Path.Join(Path.GetDirectoryName(dir)!, "BibleOnSite");
            if (Directory.Exists(siblingCandidate) && File.Exists(Path.Join(siblingCandidate, "BibleOnSite.csproj")))
            {
                return siblingCandidate;
            }

            dir = Path.GetDirectoryName(dir);
        }

        throw new InvalidOperationException(
            "Could not locate BibleOnSite project root from " + AppContext.BaseDirectory);
    }
}
