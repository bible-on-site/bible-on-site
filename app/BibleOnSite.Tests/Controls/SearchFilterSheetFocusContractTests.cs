using System.Xml.Linq;

namespace BibleOnSite.Tests.Controls;

/// <summary>
/// Search filter sheets are in-tree modal surfaces on Windows. Their shared
/// focus contract is easy to lose because the production wiring is platform
/// conditional and split across partial controls (#2766).
/// </summary>
public class SearchFilterSheetFocusContractTests
{
    private static readonly string ControlsRoot = Path.Join(FindAppRoot(), "Controls");

    [Fact]
    public void FloatingSearchFilterSheet_KeepsScopeThroughCollapseAndExitsBeforeHide()
    {
        var construction = ReadControl("FloatingSearchBar.xaml.cs");
        construction.Should().Contain(
            "_filterSheetFocusScope = new PopupFocusScope(FilterSheetOverlay);",
            "the modal sheet must use the shared Windows containment, entry and restoration scope");

        var behavior = ReadControl("FloatingSearchBar.Filters.cs");
        AssertOrder(behavior,
            "FilterSheetOverlay.IsVisible = true;",
            "_filterSheetFocusScope.Entered();",
            "await FilterSheet.TranslateToAsync(0, 0");
        AssertOrder(Section(behavior, "private async Task CloseFilterSheetAsync", "private void CloseFilterSheetImmediately"),
            "await FilterSheet.TranslateToAsync(0, FilterSheet.HeightRequest",
            "_filterSheetFocusScope.Exited();",
            "FilterSheetOverlay.IsVisible = false;");
        AssertOrder(Section(behavior, "private void CloseFilterSheetImmediately", "private void OnSheetPanUpdated"),
            "_filterSheetFocusScope.Exited();",
            "FilterSheetOverlay.IsVisible = false;");
    }

    [Fact]
    public void TanahpediaSearchFilterSheet_KeepsScopeThroughCollapseAndExitsBeforeHide()
    {
        var source = ReadControl("TanahpediaSearchPanel.xaml.cs");
        source.Should().Contain(
            "_filterSheetFocusScope = new PopupFocusScope(FilterSheetOverlay);",
            "the modal sheet must use the shared Windows containment, entry and restoration scope");
        AssertOrder(source,
            "FilterSheetOverlay.IsVisible = true;",
            "_filterSheetFocusScope.Entered();");
        AssertOrder(Section(source, "private async Task CloseFilterSheetAsync", "private void CloseFilterSheetImmediately"),
            "await FilterSheet.TranslateToAsync(0, FilterSheet.HeightRequest",
            "_filterSheetFocusScope.Exited();",
            "FilterSheetOverlay.IsVisible = false;");
        AssertOrder(Section(source, "private void CloseFilterSheetImmediately", "private void OnSheetPanUpdated"),
            "_filterSheetFocusScope.Exited();",
            "FilterSheetOverlay.IsVisible = false;");
    }

    [Fact]
    public void CtrlFRefocus_StaysInsideOpenFilterSheets()
    {
        var floating = ReadControl("FloatingSearchBar.xaml.cs");
        AssertOrder(floating,
            "public void FocusInput() => Dispatcher.Dispatch(() =>",
            "if (FilterSheetOverlay.IsVisible)",
            "_filterSheetFocusScope.Entered();",
            "return;",
            "_ = FocusInputWhenReadyAsync();");
        AssertOrder(Section(floating, "private async Task FocusInputWhenReadyAsync()", "#else"),
            "var baselineCaptured = xamlRoot is not null;",
            "for (var attempt = 0; attempt < 10 && IsSearchOpen; attempt++)",
            "if (FilterSheetOverlay.IsVisible)",
            "_filterSheetFocusScope.Entered();",
            "return;",
            "if (SearchInput.IsFocused)",
            "if (!baselineCaptured)",
            "baseline = FocusManager.GetFocusedElement(xamlRoot);",
            "baselineCaptured = true;",
            "FocusManager.GetFocusedElement(xamlRoot) is { } current",
            "if (SearchInput.Focus())");

        var tanahpedia = ReadControl("TanahpediaSearchPanel.xaml.cs");
        AssertOrder(tanahpedia,
            "public async Task OpenAsync()",
            "if (IsVisible)",
            "if (FilterSheetOverlay.IsVisible)",
            "_filterSheetFocusScope.Entered();",
            "return;",
            "SearchInput.Focus();");
    }

    [Theory]
    [InlineData("PerekPage.Search.cs")]
    [InlineData("ParashaPage.Search.cs")]
    public void ReaderSearchClose_CapturesFocusBeforeCollapseAndRestoresItAfterTheFallbackIsVisible(string fileName)
    {
        var source = File.ReadAllText(Path.Join(FindAppRoot(), "Pages", fileName));
        AssertOrder(Section(source, "private void OnChapterSearchOpenChanged", "private Task AnimateSearchExpansionAsync"),
            "var restoreSearchFocus = !ChapterSearch.IsSearchOpen",
            "ResetSearchHeader();",
            "UpdateSelectionBar();",
            "ReaderChromeFocus.RestoreFocus(NormalNavigationTitle);");

        var helper = File.ReadAllText(Path.Join(FindAppRoot(), "Helpers", "ReaderChromeIdleState.cs"));
        AssertOrder(helper,
            "internal static bool RestoreFocusIfInside",
            "HasKeyboardFocus(surface)",
            "Microsoft.UI.Xaml.FocusState.Keyboard");
    }

    [Fact]
    public void HomeSearchClose_PropagatesUserCloseIntentToTheReaderSource()
    {
        var floating = ReadControl("FloatingSearchBar.xaml.cs");
        AssertOrder(Section(floating, "private void Close(bool returnFocusToInvoker)", "private void OnNavigationClicked"),
            "RestoreFocusOnClose = returnFocusToInvoker;",
            "try",
            "SearchOpenChanged?.Invoke(this, EventArgs.Empty);",
            "finally",
            "RestoreFocusOnClose = false;");
        floating.Should().Contain("Close(returnFocusToInvoker: true);",
            "activating the search surface's close affordance is a user-initiated close");
        ReadControl("FloatingSearchBar.Filters.cs").Should().Contain("Close(returnFocusToInvoker: true);",
            "Back inside the search surface is a user-initiated close");

        var homeSearch = File.ReadAllText(Path.Join(FindAppRoot(), "Pages", "HomeSearchPage.xaml.cs"));
        AssertOrder(homeSearch,
            "var restoreFocusToInvoker = UnifiedSearch.RestoreFocusOnClose;",
            "await ShellAppNavigator.Instance.GoToAsync(\"..\");",
            "if (restoreFocusToInvoker && Shell.Current.CurrentPage is PerekPage perek)",
            "perek.FocusChapterSource();");

        var perekSearch = File.ReadAllText(Path.Join(FindAppRoot(), "Pages", "PerekPage.Search.cs"));
        perekSearch.Should().Contain("internal void FocusChapterSource() => ReaderChromeFocus.RestoreFocus(NormalNavigationTitle);",
            "the reader owns the concrete source control while home search owns only the navigation hand-off");
    }

    [Theory]
    [InlineData("FloatingSearchBar.xaml", "PerekSearchInput", "{OnPlatform WinUI=חיפוש}")]
    [InlineData("TanahpediaSearchPanel.xaml", "TanahpediaSearchInput", "{OnPlatform WinUI='חיפוש בתנכפדיה'}")]
    public void SearchInputs_HaveExplicitAccessibleNamesOnlyOnWinUI(string fileName, string automationId, string description)
    {
        var document = XDocument.Parse(ReadControl(fileName));
        var input = document.Descendants().Single(element => (string?)element.Attribute("AutomationId") == automationId);

        ((string?)input.Attribute("SemanticProperties.Description")).Should().Be(description,
            "Narrator needs an explicit name, while TalkBack needs the native editing actions");
    }

    private static string ReadControl(string fileName) =>
        File.ReadAllText(Path.Join(ControlsRoot, fileName));

    private static string Section(string source, string startMarker, string endMarker)
    {
        var start = source.IndexOf(startMarker, StringComparison.Ordinal);
        start.Should().BeGreaterThanOrEqualTo(0, $"the source contains {startMarker}");
        var end = source.IndexOf(endMarker, start + startMarker.Length, StringComparison.Ordinal);
        end.Should().BeGreaterThan(start, $"the source contains {endMarker} after {startMarker}");
        return source[start..end];
    }

    private static void AssertOrder(string source, params string[] orderedFragments)
    {
        var position = -1;
        foreach (var fragment in orderedFragments)
        {
            var next = source.IndexOf(fragment, position + 1, StringComparison.Ordinal);
            next.Should().BeGreaterThan(position, $"`{fragment}` appears after the preceding focus-contract fragment");
            position = next;
        }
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
