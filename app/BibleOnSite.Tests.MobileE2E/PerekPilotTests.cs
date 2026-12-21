using BibleOnSite.Tests.MobileE2E.Platforms;
using OpenQA.Selenium;
using OpenQA.Selenium.Appium;
using Xunit;

namespace BibleOnSite.Tests.MobileE2E;

// One device per matrix runner; scenarios on that device run sequentially.
// iOS shards the suite across per-shard runners (#2263): each runner executes
// the case manifest the dynamic planner assigned it. Android runs every
// applicable scenario on one emulator.
[Collection("Mobile device")]
[Trait("Category", "MobileE2E")]
[Trait("Platform", "Shared")]
public sealed class PerekPilotTests(ITestOutputHelper output, MobileDeviceSession session)
    : MobileDeviceTest(output, session)
{
    [Fact]
    public void StartupDisplaysPackagedPesukimAndUsableBottomNavigation() => Scenario(() =>
    {
        Assert.NotEmpty(Page.Source);
        Assert.NotEmpty(Page.FirstPasuk);
        Assert.Empty(Driver!.FindElements(Platform.AutomationId("RecitationDecoder")));
        Page.AssertBottomNavigationLayout();
    });

    [Fact]
    public void ReaderSearchOpensFullWidthAndGroupsBooksInThreeColumns() => Scenario(() =>
    {
        Assert.NotEmpty(Page.FirstPasuk);
        AssertRegularReader();
        Page.OpenReaderSearch();
        Page.WaitFor("SearchStatus", element => element.Text == "חיפושים אחרונים");
        Page.WaitFor("RecentSearches");
        Page.WaitForStableFrame("PerekSearchInput");
        Assert.Empty(Page.RenderedElements("PerekHeader"));
        var searchPage = Page.RenderedElements("SearchPanel").First();
        var windowWidth = DriverTelemetry.WindowSize(Driver!).Width;
        Assert.InRange(searchPage.Frame.Size.Width, windowWidth - 8, windowWidth);
        SaveDiagnostics("SearchPageRecentSearches", "passed");
        Page.Tap("SearchKindsTab");
        Page.WaitFor("SearchKindPerek");
        Platform.DismissSearchSheet(Driver!);
        Page.WaitForHidden("SearchSheet");
        AssertBookGroupColumns();
        Platform.RevealTrailingSearchChips(Driver!);
        Page.Tap("SearchClearAll");
        Page.WaitForHidden("SearchClearAll");
        Page.WaitFor("SearchKindsSummary", element => element.Text == "מה לחפש");
        Page.WaitFor("SearchBooksSummary", element => element.Text == "היכן לחפש");
        Page.Tap("SearchSortButton");
        Page.Tap("SearchSortGeneration");
        Page.WaitForHidden("SearchSheet");
        SearchFor("בראשיט 1", "בראשית א");
        var clear = Page.RenderedElements("ClearSearchButton").First();
        var input = Page.RenderedElements("PerekSearchInput").First();
        var navigation = Page.RenderedElements("SearchNavigationButton").First();
        Assert.True(clear.Frame.Location.X + clear.Frame.Size.Width <= input.Frame.Location.X, "The single clear button follows the text field in RTL.");
        Assert.True(input.Frame.Location.X + input.Frame.Size.Width <= navigation.Frame.Location.X, "Back belongs at the right edge in RTL.");
        OpenPerekResult("בראשית א", "בראשיט 1");
        Platform.GoBack(Driver!);
        Page.WaitFor("PerekSearchInput", element => element.Text == "בראשיט 1");
        Page.Tap("ClearSearchButton");
        Page.WaitFor("RecentSearchPhrase", element => element.Text == "בראשיט 1");
        Page.Tap("RecentSearchPhrase", element => element.Text == "בראשיט 1");
        WaitForSettledRow(text => text == "בראשית א", "'בראשית א'", TimeSpan.FromSeconds(45));
        SaveDiagnostics("RecentSearchRestoredResults", "passed");
        Page.Tap("SearchNavigationButton");
        AssertRegularReader();
        SaveDiagnostics("SearchPageClosed", "passed");
    });

    [Fact]
    public void FloatingSearchFindsMisspelledChapterAndUnpointedVerse() => Scenario(() =>
    {
        Assert.NotEmpty(Page.FirstPasuk);
        AssertRegularReader();
        Page.OpenReaderSearch();
        Page.Tap("SearchKindsTab");
        if (Page.WaitForObservation("SearchKindPerush", element => element.Enabled && Platform.IsChecked(element)))
        {
            Page.Tap("SearchKindPerush");
        }
        Platform.DismissSearchSheet(Driver!);
        Page.WaitForHidden("SearchSheet");
        SearchFor("בראשיט 1", "בראשית א");
        SaveDiagnostics("FloatingSearchChapterResults", "passed");
        OpenPerekResult("בראשית א", "בראשיט 1");
        Platform.GoBack(Driver!);
        Page.WaitFor("PerekSearchInput", element => element.Text == "בראשיט 1");
        WaitForSettledRow(text => text == "בראשית א", "'בראשית א'", TimeSpan.FromSeconds(45));

        SearchFor("ויעש אלהים את הרקיע", "בראשית א ז");
        Page.WaitFor("SearchStatus", element => System.Text.RegularExpressions.Regex.IsMatch(element.Text, @"^\d+ תוצאות$"));
        SaveDiagnostics("FloatingSearchVerseResults", "passed");
        // A one-shot snapshot read can miss the row during publish churn —
        // settle and verify the jump through the shared helper (#2701).
        OpenSearchResult(
            text => text == "בראשית א ז", "'בראשית א ז'", "ויעש אלהים את הרקיע",
            (_, timeout) => WaitForVerseBelowToolbar("בראשית א", "ז ", timeout));
        Platform.GoBack(Driver!);
        Page.WaitFor("PerekSearchInput", element => element.Text == "ויעש אלהים את הרקיע");
        WaitForSettledRow(text => text == "בראשית א ז", "'בראשית א ז'", TimeSpan.FromSeconds(45));
        SaveDiagnostics("FloatingSearchVerseReturn", "passed");
        Page.Tap("SearchNavigationButton");
        AssertRegularReader();
    });

    private void WaitForVerseBelowToolbar(string expectedSource, string versePrefix, TimeSpan timeout)
    {
        var deadline = DateTime.UtcNow + timeout;
        Page.WaitFor("PerekSource", element => element.Text == expectedSource, timeout);
        var toolbar = Page.WaitForObservation("ReaderMenuButton", MobilePlatformAdapter.ReadFrame, deadline - DateTime.UtcNow);
        var toolbarBottom = toolbar.Location.Y + toolbar.Size.Height;
        var list = Page.WaitForObservation("PasukimCollection", MobilePlatformAdapter.ReadFrame, deadline - DateTime.UtcNow);
        // Fixed chapter chrome can sit between the floating toolbar and the
        // scroll viewport. The landing contract is the first readable row at
        // that viewport's top, not a pixel position inside chrome the clipped
        // list can never occupy.
        var readableTop = Math.Max(toolbarBottom, list.Location.Y);
        // Require both readable text and an actual landing near the readable
        // top. An unscrolled chapter can already contain the matching verse on screen.
        var largestAlignedTop = readableTop + toolbar.Size.Height / 2;
        int? lastTop = null;
        try
        {
            Page.WaitFor("PasukText", element =>
            {
                if (!element.Text.StartsWith(versePrefix, StringComparison.Ordinal)) { return false; }
                lastTop = element.Location.Y;
                return lastTop >= readableTop && lastTop <= largestAlignedTop;
            }, deadline - DateTime.UtcNow);
            Output.WriteLine($"Verse {versePrefix.Trim()} starts at {lastTop}; the readable viewport starts at {readableTop}.");
        }
        catch (WebDriverTimeoutException exception) when (!DeviceSessionDeath.Matches(exception))
        {
            throw new WebDriverTimeoutException(
                $"Verse {versePrefix.Trim()} never landed at the readable viewport top. Expected text top in " +
                $"[{readableTop}, {largestAlignedTop}], last observed {lastTop?.ToString() ?? "none"}.", exception);
        }
    }

    [Fact]
    public void FloatingSearchCommentaryJumpRestoresPhraseResultsAndPosition() => Scenario(() =>
    {
        var driver = Driver!;
        Assert.NotEmpty(Page.FirstPasuk);
        AssertRegularReader();
        Page.OpenReaderSearch();
        Page.Tap("SearchKindsTab");
        if (!Page.WaitForObservation("SearchKindPerush", element => Platform.IsChecked(element)))
        {
            Page.Tap("SearchKindPerush");
        }
        Platform.DismissSearchSheet(Driver!);
        Page.WaitForHidden("SearchSheet");
        SearchFor("בראשית ברא אלהים", "בראשית א א");
        // CI ships the generation-matched index; this must be an ordinary local query.
        var (title, position) = OpenCommentaryResult(" - בראשית א א", "בראשית ברא אלהים");
        var commentaryName = title.Split(" - ", StringSplitOptions.None)[0];
        // Capture the highlighted match, then scroll back to the selected heading.
        SaveDiagnostics("FloatingSearchCommentaryLanding", "passed");
        Page.ScrollBackTo("InlinePerushName", commentaryName);
        SaveDiagnostics("FloatingSearchCommentaryReader", "passed");
        // Menu navigation must keep this reader above the retained search page.
        Page.RevealReaderControls();
        var readerSource = Page.Source;
        Page.OpenReaderPreferences();
        Page.WaitFor("SettingsDisplayRow");
        Page.Tap("SettingsDisplayRow");
        Page.WaitFor("FontFactorSlider");
        Platform.GoBack(driver);
        Page.WaitFor("SettingsDisplayRow");
        Platform.GoBack(driver);
        Page.WaitFor("PerekSource", element => element.Text == readerSource);
        Page.WaitFor("InlinePerushName", element => element.Text == commentaryName);
        AssertRegularReader();
        Platform.GoBack(driver);
        Page.WaitFor("PerekSearchInput", element => element.Text == "בראשית ברא אלהים");
        var restoredFrame = WaitForSettledRow(text => text == title, $"'{title}'", TimeSpan.FromSeconds(45)).Frame;
        Assert.Equal(position, restoredFrame.Location);
        OpenSearchResult(
            text => text == "בראשית א א", "'בראשית א א'", "בראשית ברא אלהים",
            (_, timeout) => Page.WaitFor("PerekSource", element => element.Text == "בראשית א", timeout));
        Platform.GoBack(driver);
        Page.WaitFor("PerekSearchInput", element => element.Text == "בראשית ברא אלהים");
        if (Configuration.KeepAppForReview)
        {
            OpenSearchResult(
                text => text == title, $"'{title}'", "בראשית ברא אלהים",
                (_, timeout) => Page.WaitFor("InlinePerushName", element => element.Text == commentaryName, timeout));
            Page.ScrollBackTo("InlinePerushName", commentaryName);
            SaveDiagnostics("FloatingSearchReview", "passed");
        }
    });

    private void AssertRegularReader()
    {
        Page.WaitFor("PerekSource", element => !string.IsNullOrEmpty(element.Text));
        Page.WaitFor("TopBarHomeButton", element => element.Enabled);
        Assert.Empty(Page.RenderedElements(
            Platform.AnyOfAutomationIds("PerekSearchInput", "SearchPanel", "SelectionBackButton", "FocusedPasukText")));
    }

    private void SearchFor(string text, string expectedTitle)
    {
        if (Page.RenderedElements("PerekSearchInput").Count == 0)
        {
            Page.OpenReaderSearch();
        }
        // The bar is a gesture/typing target, so it re-resolves and retries on
        // staleness inside the same 45-second budget; its tag name is captured
        // inside the wait's own poll — reading it on the returned element
        // raced view recycling (#3421).
        var deadline = DateTime.UtcNow.AddSeconds(45);
        for (var attempt = 0; attempt < 3; attempt++)
        {
            var remaining = deadline - DateTime.UtcNow;
            try
            {
                string? barTag = null;
                var bar = Page.WaitFor("PerekSearchInput", element =>
                {
                    if (!element.Enabled)
                    {
                        return false;
                    }
                    barTag = Platform.ElementType(element);
                    return true;
                }, remaining > TimeSpan.Zero ? remaining : TimeSpan.Zero);
                Platform.Tap(Driver!, bar);
                var input = barTag!.Contains("TextView", StringComparison.Ordinal) || barTag.Contains("EditText", StringComparison.Ordinal) || barTag.Contains("SearchField", StringComparison.Ordinal) || barTag.Contains("TextField", StringComparison.Ordinal)
                    ? bar : bar.FindElement(By.XPath(".//*[@class='android.widget.EditText' or @class='android.widget.AutoCompleteTextView' or @type='XCUIElementTypeSearchField' or @type='XCUIElementTypeTextField']"));
                input.Clear();
                input.SendKeys(text);
                break;
            }
            catch (StaleElementReferenceException) when (attempt < 2 && remaining > TimeSpan.Zero)
            {
                // The search bar re-rendered; resolve a fresh element next.
            }
        }
        // A bare presence wait can end while the row still moves across result
        // waves — and it never sees a rendered row whose center sits below the
        // viewport. Wait for the settled row instead (#2701).
        WaitForSettledRow(text => text == expectedTitle, $"'{expectedTitle}'", TimeSpan.FromSeconds(45));
    }

    // Result rows publish in waves and can still move between resolving the
    // element and the coordinate tap dispatching — a stray touch lands on a
    // sibling row or on no row at all. Settle the row's frame, tap, and if the
    // expected destination did not appear go back to the retained search page
    // (only when the touch actually left it) and tap once more (#2701).
    private (string Title, System.Drawing.Point Position) OpenSearchResult(
        Func<string, bool> matches, string description, string searchPhrase,
        Action<string, TimeSpan> verifyLanded)
    {
        // A missed coordinate tap gets one retry, within the same ordinary
        // interaction deadline.
        for (var attempt = 0; attempt < 2; attempt++)
        {
            try
            {
                // The title and frame come from the settle poll's own snapshot —
                // reading them on the returned live element raced result-wave
                // recycling (#3421). The tap itself re-reads the frame for its
                // gesture; a stale there lands in the shared retry below.
                var (row, title, frame) = WaitForSettledRow(matches, description, TimeSpan.FromSeconds(45));
                var position = frame.Location;
                Platform.Tap(Driver!, row);
                var verifyTimeout = attempt == 0 ? TimeSpan.FromSeconds(15) : TimeSpan.FromSeconds(45);
                Page.WaitFor("PerekSource", element => !string.IsNullOrEmpty(element.Text), verifyTimeout);
                verifyLanded(title, verifyTimeout);
                AssertRegularReader();
                return (title, position);
            }
            catch (WebDriverException exception) when (attempt == 0
                && (exception is WebDriverTimeoutException or StaleElementReferenceException))
            {
                // A stray touch that opened a sibling's reader needs the
                // trip back; one that never left the search page does not.
                if (Page.RenderedElements("PerekSearchInput").Count == 0)
                {
                    Platform.GoBack(Driver!);
                }
                Page.WaitFor("PerekSearchInput", element => element.Text == searchPhrase);
            }
        }
        throw new InvalidOperationException("The search-result tap retry loop exited without returning a result.");
    }

    // A perek result lands on the perek reader showing the row's own title as
    // the source; a missed tap re-runs once through the shared settle/retry.
    private void OpenPerekResult(string expectedTitle, string searchPhrase) =>
        OpenSearchResult(
            text => text == expectedTitle, $"'{expectedTitle}'", searchPhrase,
            (title, timeout) => Page.WaitFor("PerekSource", element => element.Text == title, timeout));

    // Commentary matches arrive on the slowest results wave; the landing check
    // waits for the opened commentary heading named by the row's prefix.
    private (string Title, System.Drawing.Point Position) OpenCommentaryResult(string rowSuffix, string searchPhrase) =>
        OpenSearchResult(
            text => text.Contains(rowSuffix, StringComparison.Ordinal), $"'{rowSuffix}'", searchPhrase,
            (title, timeout) => Page.WaitFor("InlinePerushName",
                element => element.Text == title.Split(" - ", StringSplitOptions.None)[0], timeout));

    private (AppiumElement Element, string Text, System.Drawing.Rectangle Frame) WaitForSettledRow(
        Func<string, bool> matches, string description, TimeSpan timeout)
    {
        var deadline = DateTime.UtcNow + timeout;
        var frame = System.Drawing.Rectangle.Empty;
        while (DateTime.UtcNow < deadline)
        {
            // Read cached row geometry without extra requests to the device.
            var row = Page.RenderedElements("SearchResultTitle")
                .FirstOrDefault(element => matches(element.Text));
            if (row.Element != null)
            {
                var current = new System.Drawing.Rectangle(row.Frame.Location, row.Frame.Size);
                if (current == frame)
                {
                    return (row.Element, row.Text, current);
                }
                frame = current;
            }
            else
            {
                frame = System.Drawing.Rectangle.Empty;
            }
            Thread.Sleep(250);
        }
        throw new WebDriverTimeoutException($"No settled SearchResultTitle row matching {description} within {timeout.TotalSeconds} seconds.");
    }

    private void AssertBookGroupColumns()
    {
        Page.Tap("SearchBooksTab");
        var torah = Page.WaitForStableFrame("SearchGroup1");
        var neviim = Page.WaitForStableFrame("SearchGroup2");
        var ketuvim = Page.WaitForStableFrame("SearchGroup3");
        Assert.True(torah.Location.X > neviim.Location.X && neviim.Location.X > ketuvim.Location.X);
        Assert.Equal(torah.Location.Y, neviim.Location.Y);
        Assert.Equal(torah.Location.Y, ketuvim.Location.Y);
        Assert.True(Page.WaitForStableFrame("SearchBook1").Location.Y > torah.Location.Y);
        Page.Tap("SearchGroup1");
        Page.WaitFor("SearchBook1", element => !Platform.IsChecked(element));
        Page.WaitFor("SearchBook2", element => !Platform.IsChecked(element));
        Assert.True(Page.WaitForObservation("SearchGroup2", element => Platform.IsChecked(element)));
        Assert.True(Page.WaitForObservation("SearchGroup3", element => Platform.IsChecked(element)));
        Page.Tap("SearchBook1");
        Page.WaitFor("SearchBook1", element => Platform.IsChecked(element));
        Assert.False(Page.WaitForObservation("SearchGroup1", element => Platform.IsChecked(element)));
        Page.Tap("SearchGroup1");
        Page.WaitFor("SearchBook2", element => Platform.IsChecked(element));
        Page.Tap("SearchGroup2");
        Page.Tap("SearchGroup3");
        Platform.DismissSearchSheet(Driver!);
        Page.WaitForHidden("SearchSheet");
        // XCTest correctly marks background chips as covered by the sheet.
        // Assert each summary after applying the selection, as a user reads it.
        Page.WaitFor("SearchBooksSummary", element => element.Text == "תורה");
        Page.Tap("SearchBooksTab");
        Page.Tap("SearchBook1");
        Platform.DismissSearchSheet(Driver!);
        Page.WaitForHidden("SearchSheet");
        Page.WaitFor("SearchBooksSummary", element => element.Text == "שמות +3");
        Page.Tap("SearchBooksTab");
        Page.Tap("SearchBook1");
        SaveDiagnostics("FloatingSearchBookColumns", "passed");
        Platform.DismissSearchSheet(Driver!);
        Page.WaitForHidden("SearchSheet");
        Page.WaitFor("SearchBooksSummary", element => element.Text == "תורה");
    }

    [Fact]
    public void AdjacentPerekNavigationChangesTheTextAndReturnsToTheOriginal() => Scenario(() =>
    {
        Page.SelectPerek("תורה", "בראשית", "א");
        var source = Page.Source;
        var pasuk = Page.FirstPasuk;
        Page.SwipeToAdjacentPerek(next: true);
        Page.WaitFor("PerekSource", element => element.Text == "בראשית ב");
        Page.WaitFor("PasukText", element => !string.IsNullOrWhiteSpace(element.Text) && element.Text != pasuk);
        Page.SwipeToAdjacentPerek(next: false);
        Page.WaitFor("PerekSource", element => element.Text == source);
        Page.WaitFor("PasukText", element => element.Text == pasuk);
    });

    [Fact]
    public void ReaderToolsOpenPreferencesAndBackReturnsToThePerek() => Scenario(() =>
    {
        var source = Page.Source;
        Page.TapReaderControl("ReaderMenuButton");
        Page.WaitFor("ReaderToolsBookmark", element => element.Enabled);
        SaveDiagnostics("ReaderToolsBookmark", "passed");
        Page.Tap("ReaderPreferences");
        Page.WaitFor("SettingsDisplayRow", element => element.Enabled);
        Page.WaitFor("SettingsPerekRow", element => element.Enabled);
        Page.WaitFor("SettingsPacksRow", element => element.Enabled);
        Page.WaitFor("RecitationSettingsRow", element => element.Enabled);
        Page.WaitFor("SettingsSoundRow", element => element.Enabled);
        Page.WaitFor("SettingsSupportRow", element => element.Enabled);
        Page.Tap("RecitationSettingsRow");
        Page.WaitFor("RecitationAutoScrollSwitch", element => element.Enabled);
        SaveDiagnostics("RecitationAutoScrollPreference", "passed");
        Platform.GoBack(Driver!);
        Page.WaitFor("SettingsDisplayRow", element => element.Enabled);
        Page.Tap("SettingsDisplayRow");
        Page.WaitFor("FontFactorSlider", element => element.Enabled);
        Platform.GoBack(Driver!);
        Page.Tap("SettingsPerekRow");
        Page.WaitFor("PerekTodaysOption", element => element.Enabled);
        Page.WaitFor("PerekLastLearntOption", element => element.Enabled);
        Platform.GoBack(Driver!);
        Platform.GoBack(Driver!);
        Page.WaitFor("PerekSource", element => element.Text == source);
        Page.AssertBottomNavigationLayout();
    });
}
