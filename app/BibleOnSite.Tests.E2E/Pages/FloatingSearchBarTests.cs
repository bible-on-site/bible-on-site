using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;
using FlaUI.Core.Definitions;
using FlaUI.Core.Input;
using FlaUI.Core.Patterns;

namespace BibleOnSite.Tests.E2E.Pages;

public sealed class OfflineSearchFixture : AppFixture
{
    protected override bool RequiresApi => false;
}

[CollectionDefinition("Offline search", DisableParallelization = true)]
public sealed class OfflineSearchCollection : ICollectionFixture<OfflineSearchFixture>;

[Collection("Offline search")]
public sealed class FloatingSearchBarTests(OfflineSearchFixture fixture)
{
    [Fact]
    public async Task HomeSearchResults_ReflowFromTwoColumnsToOneOnWindowResize()
    {
        await fixture.ResizeLogicalAsync(1140, 840);
        await OpenHomeSearchWithResultsAsync();
        var panel = await fixture.WaitForVisibleAsync("SearchPanel");
        panel.Should().NotBeNull();
        var scale = fixture.WindowScale();
        (panel!.BoundingRectangle.Width / scale).Should().BeApproximately(920, 2);

        var wide = await fixture.WaitForElementAsync(window =>
        {
            var titles = VisibleResultTitles(window);
            return titles.Any(first => titles.Any(second =>
                Math.Abs(first.BoundingRectangle.Top - second.BoundingRectangle.Top) <= 2 * scale
                && Math.Abs(first.BoundingRectangle.Left - second.BoundingRectangle.Left) > 100 * scale))
                ? window : null;
        });
        wide.Should().NotBeNull("two realized result titles should share the same row in different columns");
        var wideBounds = panel.BoundingRectangle;
        VisibleResultTitles(fixture.MainWindow).Should().OnlyContain(title =>
            title.BoundingRectangle.Left >= wideBounds.Left - 2 && title.BoundingRectangle.Right <= wideBounds.Right + 2);
        CapturePreview("desktop-search-results-wide.png");

        await fixture.ResizeLogicalAsync(600, 840);
        var narrow = await fixture.WaitForElementAsync(window =>
        {
            var titles = VisibleResultTitles(window).OrderBy(title => title.BoundingRectangle.Top).ToArray();
            return titles.Length >= 2 && titles.Zip(titles.Skip(1)).All(pair =>
                pair.Second.BoundingRectangle.Top > pair.First.BoundingRectangle.Top + 2 * scale)
                ? window : null;
        });
        narrow.Should().NotBeNull("the same results should reflow into one column without submitting again");
        CapturePreview("desktop-search-results-narrow.png");
        await fixture.ResizeLogicalAsync(1140, 840);
        fixture.Invoke(await WaitForVisibleSearchElementAsync("SearchNavigationButton"));
        (await fixture.WaitForVisibleAsync("HomePreferences")).Should().NotBeNull();
    }

    [Fact]
    public async Task HomeSearchResults_TabAndArrowsMoveFocus_EnterActivatesTheFocusedResult()
    {
        var input = await OpenHomeSearchWithResultsAsync();
        fixture.ActivateWindow();
        input.Focus();
        (await fixture.WaitForElementAsync(_ => input.FrameworkAutomationElement.HasKeyboardFocus ? input : null))
            .Should().NotBeNull("Tab navigation starts in the search input");

        AutomationElement? focused = null;
        for (var press = 0; press < 12 && focused is null; press++)
        {
            var previous = FocusedElement();
            fixture.AssertForeground();
            WindowsInputInjection.PressKey(FlaUI.Core.WindowsAPI.VirtualKeyShort.TAB);
            (await fixture.WaitForElementAsync(_ =>
            {
                var current = FocusedElement();
                return current is not null && !current.Equals(previous) ? current : null;
            }, TimeSpan.FromSeconds(1))).Should().NotBeNull("each Tab moves focus before the next key is sent");
            focused = FocusedResult();
        }
        var startBounds = (focused ?? throw new Xunit.Sdk.XunitException(
            $"Tab should reach a result; actual focus: {DescribeFocusedElement()}")).BoundingRectangle;

        fixture.AssertForeground();
        WindowsInputInjection.PressKey(FlaUI.Core.WindowsAPI.VirtualKeyShort.DOWN);
        (await fixture.WaitForElementAsync(_ =>
        {
            var current = FocusedResult();
            return current is not null && current.BoundingRectangle.Top > startBounds.Top ? current : null;
        })).Should().NotBeNull(
            "Down should move to another result rather than opening one; actual focus: {0}", DescribeFocusedElement());
        (await fixture.WaitForVisibleAsync("SearchPanel")).Should().NotBeNull("arrow navigation leaves search open");

        fixture.AssertForeground();
        WindowsInputInjection.PressKey(FlaUI.Core.WindowsAPI.VirtualKeyShort.RETURN);
        await AssertRegularReaderAsync();
        await GoBackToSearchAsync("ויהי");
        fixture.Invoke(await WaitForVisibleSearchElementAsync("SearchNavigationButton"));
        (await fixture.WaitForVisibleAsync("HomePreferences")).Should().NotBeNull();
    }

    private async Task<AutomationElement> OpenHomeSearchWithResultsAsync()
    {
        fixture.ActivateWindow();
        var openSearch = fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("SearchNavigationButton"))
            .FirstOrDefault(IsLiveSearchElement);
        if (openSearch is not null)
        {
            fixture.Invoke(openSearch);
        }

        await fixture.OpenHomeTileAsync("HomeGlobalSearch");
        var input = await WaitForVisibleSearchElementAsync("PerekSearchInput");
        input.AsTextBox().Text = "ויהי";
        await WaitForFinishedSearchAsync();
        return input;
    }

    private AutomationElement[] VisibleResultTitles(AutomationElement window) =>
        window.FindAllDescendants(fixture.CF.ByAutomationId("SearchResultTitle")).Where(IsLiveSearchElement).ToArray();

    private AutomationElement? FocusedResult()
    {
        var focused = FocusedElement();
        return focused is not null && IsWithinAutomationId(focused, "SearchResults")
            && focused.FindFirstDescendant(fixture.CF.ByAutomationId("SearchResultTitle")) is not null
            ? focused : null;
    }

    [Fact]
    public async Task HomeSearch_EscapeDismissesFiltersAndKeepsTheQuery()
    {
        await fixture.OpenHomeTileAsync("HomeGlobalSearch");
        var search = await fixture.WaitForVisibleAsync("PerekSearchInput");
        search.Should().NotBeNull("Home opens the standalone search");
        const string query = "בראשית 1";
        search!.AsTextBox().Text = query;
        await WaitForFinishedSearchAsync();

        var filters = await fixture.WaitForVisibleAsync("SearchKindsTab");
        filters.Should().NotBeNull();
        fixture.Invoke(filters!);
        (await fixture.WaitForVisibleAsync("SearchSheetDismissButton")).Should().NotBeNull();

        fixture.ActivateWindow();
        Keyboard.Type(FlaUI.Core.WindowsAPI.VirtualKeyShort.ESCAPE);
        (await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId("SearchSheetDismissButton"))
            .All(button => button.IsOffscreen) ? window : null)).Should().NotBeNull("Escape dismisses the filter sheet");

        fixture.AssertForeground();
        Keyboard.Type(FlaUI.Core.WindowsAPI.VirtualKeyShort.ESCAPE);
        var retainedQuery = (await fixture.WaitForVisibleAsync("PerekSearchInput"))?.AsTextBox().Text;
        retainedQuery.Should().Be(query, "Escape leaves the standalone search and its query in place");

        var back = await fixture.WaitForVisibleAsync("SearchNavigationButton");
        back.Should().NotBeNull();
        fixture.Invoke(back!);
        (await fixture.WaitForVisibleAsync("HomePreferences")).Should().NotBeNull("Back returns to Home");
    }

    [Fact]
    public async Task HomeSearchFilterSheet_ContainsAndRestoresKeyboardFocus()
    {
        await fixture.OpenHomeTileAsync("HomeGlobalSearch");
        // The strict hit-test below probes the physical screen, so the window
        // must be foreground before it — invocation alone does not guarantee it.
        fixture.ActivateWindow();
        var chip = await WaitForVisibleSearchElementAsync("SearchKindsTab");
        chip.Focus();
        (await fixture.WaitForElementAsync(window =>
        {
            var candidate = window.FindAllDescendants(fixture.CF.ByAutomationId("SearchKindsTab"))
                .FirstOrDefault(IsLiveSearchElement);
            if (candidate is null || candidate.FrameworkAutomationElement.HasKeyboardFocus)
            {
                return candidate;
            }

            // Cross-process UIA focus requests are fire-and-forget: one sent
            // while the app is still realizing the search page can drop, so
            // the probe re-issues it until the focus lands.
            candidate.Focus();
            return null;
        }, TimeSpan.FromSeconds(5)))
            .Should().NotBeNull("the filter chip is keyboard-focusable before invocation");

        fixture.Invoke(chip);
        (await fixture.WaitForVisibleAsync("SearchSheetDismissButton")).Should().NotBeNull();
        (await fixture.WaitForElementAsync(_ => FocusInsideSearchSheet(), TimeSpan.FromSeconds(5)))
            .Should().NotBeNull("opening the filter sheet moves keyboard focus into the modal surface — focused element: {0}", DescribeFocusedElement());
        CapturePreview("search-filter-sheet-focus-open.png");

        fixture.ActivateWindow();
        WindowsInputInjection.PressChord([FlaUI.Core.WindowsAPI.VirtualKeyShort.CONTROL], FlaUI.Core.WindowsAPI.VirtualKeyShort.KEY_F);
        // The covered input's legacy refocus path retries for 500ms; only a
        // read after that bounded window proves Ctrl+F did not escape the sheet.
        await Task.Delay(700, TestContext.Current.CancellationToken);
        (await fixture.WaitForElementAsync(_ => FocusInsideSearchSheet(), TimeSpan.FromSeconds(5)))
            .Should().NotBeNull("Ctrl+F stays inside the modal sheet instead of focusing the covered search input — focused element: {0}", DescribeFocusedElement());

        fixture.ActivateWindow();
        WindowsInputInjection.PressChord([FlaUI.Core.WindowsAPI.VirtualKeyShort.SHIFT], FlaUI.Core.WindowsAPI.VirtualKeyShort.TAB);
        await Task.Delay(200, TestContext.Current.CancellationToken);
        (await fixture.WaitForElementAsync(_ => FocusInsideSearchSheet(), TimeSpan.FromSeconds(5)))
            .Should().NotBeNull("Shift+Tab wraps inside the modal sheet instead of reaching the covered search page — focused element: {0}", DescribeFocusedElement());
        CapturePreview("search-filter-sheet-focus-contained.png");

        fixture.ActivateWindow();
        WindowsInputInjection.PressKey(FlaUI.Core.WindowsAPI.VirtualKeyShort.ESCAPE);
        var restored = await fixture.WaitForElementAsync(window =>
        {
            if (window.FindAllDescendants(fixture.CF.ByAutomationId("SearchSheetDismissButton")).Any(IsLiveSearchElement))
            {
                return null;
            }

            var focused = FocusedElement();
            return focused is not null && IsWithinAutomationId(focused, "SearchKindsTab") ? focused : null;
        }, TimeSpan.FromSeconds(8));
        restored.Should().NotBeNull(
            "dismissing the filter sheet restores keyboard focus to the chip that opened it — focused element: {0}",
            DescribeFocusedElement());
        CapturePreview("search-filter-sheet-focus-restored.png");

        // The standalone host intentionally has no Home action. Leave it through
        // its own Back affordance so later tests can start from a navigationally
        // reachable page regardless of xUnit's discovery order.
        fixture.Invoke(await WaitForVisibleSearchElementAsync("SearchNavigationButton"));
        (await fixture.WaitForVisibleAsync("HomePreferences")).Should().NotBeNull(
            "the focus test leaves the standalone search host before the shared fixture continues");
    }

    [Fact]
    public async Task ReaderSearchInputHorizontalArrows_MoveTheCaretInsteadOfSteppingTheUnit()
    {
        await fixture.OpenChapterFromHomeAsync("בראשית 10", "בראשית י");
        await OpenSearchAsync();
        var input = await fixture.WaitForVisibleAsync("PerekSearchInput");
        input.Should().NotBeNull("the reader search input is visible");
        input!.AsTextBox().Text = "אבגד";
        input.Focus();
        input = await fixture.WaitForElementAsync(window => window
            .FindAllDescendants(fixture.CF.ByAutomationId("PerekSearchInput"))
            .FirstOrDefault(field => field.FrameworkAutomationElement.HasKeyboardFocus));
        input.Should().NotBeNull("the native input keeps keyboard focus for the caret probe");
        input!.Patterns.Text2.TryGetPattern(out var text2).Should().BeTrue(
            "the WinUI text input exposes its caret through UIA Text2");

        // UIA may report the caret at either horizontal boundary after the
        // text assignment. The first Left is deliberately unasserted: it
        // either moves into the RTL text or stays at the left edge. From
        // either result Right must move, and the final Left must reverse it.
        var initialCaret = Caret(text2!);
        fixture.PostKeyToInputSite(FlaUI.Core.WindowsAPI.VirtualKeyShort.LEFT);
        _ = await WaitForCaretMovementAsync(text2!, initialCaret);

        var afterLeftCaret = Caret(text2!);
        fixture.PostKeyToInputSite(FlaUI.Core.WindowsAPI.VirtualKeyShort.RIGHT);
        var movedRight = await WaitForCaretMovementAsync(text2!, afterLeftCaret);

        var afterRightCaret = Caret(text2!);
        fixture.PostKeyToInputSite(FlaUI.Core.WindowsAPI.VirtualKeyShort.LEFT);
        var movedLeftAfterReturn = await WaitForCaretMovementAsync(text2!, afterRightCaret);

        (movedRight && movedLeftAfterReturn).Should().BeTrue(
            "both horizontal arrows move the caret in an RTL Hebrew query; "
            + "if the reader accelerator intercepted either key, the caret would stay put");
        input!.FrameworkAutomationElement.HasKeyboardFocus.Value.Should().BeTrue(
            "the arrows remain inside the text input instead of stepping the underlying reader unit");
        input.AsTextBox().Text.Should().Be("אבגד");

        var close = await WaitForVisibleSearchElementAsync("SearchNavigationButton");
        close.Should().NotBeNull("the search close action is visible");
        // UIA SetFocus is only a programmatic focus request and WinUI can
        // reconcile it back to the last keyboard owner. Move there the way a
        // keyboard user does: the input follows the close button in the header,
        // so Shift+Tab produces real keyboard focus before Enter activates it.
        fixture.ActivateWindow();
        WindowsInputInjection.PressChord(
            [FlaUI.Core.WindowsAPI.VirtualKeyShort.SHIFT], FlaUI.Core.WindowsAPI.VirtualKeyShort.TAB);
        (await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("SearchNavigationButton"))
                .FirstOrDefault(candidate => IsLiveSearchElement(candidate)
                    && candidate.FrameworkAutomationElement.HasKeyboardFocus),
            TimeSpan.FromSeconds(5))).Should().NotBeNull("the search close action is keyboard-focusable");
        WindowsInputInjection.PressKey(FlaUI.Core.WindowsAPI.VirtualKeyShort.ENTER);
        (await fixture.WaitForElementAsync(_ =>
        {
            var focused = FocusedElement();
            return focused is not null && IsWithinAutomationId(focused, "PerekSource") ? focused : null;
        }, TimeSpan.FromSeconds(8))).Should().NotBeNull(
            "closing reader search returns keyboard focus to the chapter source that opened it — focused element: {0}",
            DescribeFocusedElement());
        CapturePreview("reader-search-focus-restored.png");
        (await fixture.WaitForElementAsync(window => window
            .FindAllDescendants(fixture.CF.ByAutomationId("PerekSource").And(fixture.CF.ByName("בראשית י")))
            .FirstOrDefault(source => !source.IsOffscreen && fixture.HasCenterInsideWindow(source))))
            .Should().NotBeNull("the underlying reader stays centered on its original perek while search owns the arrows");
    }

    [Fact]
    public async Task ReaderSearchShortcutPreservesTheFocusedVerseAndSearchScope()
    {
        await fixture.OpenChapterFromHomeAsync("בראשית 1", "בראשית א");
        var chapter = await fixture.WaitForVisibleAsync("PerekSource");
        chapter.Should().NotBeNull();
        var chapterSource = chapter!.Name;
        var verse = await fixture.WaitForRealizedPasukAsync();
        verse.Should().NotBeNull();
        var numberedVerse = verse!.Name;
        var markerEnd = numberedVerse.IndexOf(' ');
        markerEnd.Should().BeGreaterThan(0, "the chapter row includes a verse number");
        var verseText = numberedVerse[(markerEnd + 1)..];
        var focusedSource = $"{chapterSource} {numberedVerse[..markerEnd]}";
        fixture.ActivateWindow();
        fixture.Click(verse, doubleClick: true);
        var focused = await fixture.WaitForVisibleAsync("FocusedPasukText");
        focused?.Name.Should().Be(verseText);
        await VerifyFocusedSourceAsync();

        Keyboard.TypeSimultaneously(FlaUI.Core.WindowsAPI.VirtualKeyShort.CONTROL, FlaUI.Core.WindowsAPI.VirtualKeyShort.KEY_F);
        fixture.Click(await WaitForVisibleSearchElementAsync("SearchKindsTab"));
        _ = await WaitForVisibleSearchElementAsync("SearchKindPasuk");
        _ = await WaitForVisibleSearchElementAsync("SearchKindPerush");
        var chapterKindShown = fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("SearchKindPerek"))
            .Any(IsLiveSearchElement);
        await DismissFilterSheetAsync();
        fixture.Invoke(await WaitForVisibleSearchElementAsync("SearchNavigationButton"));

        var restored = await fixture.WaitForVisibleAsync("FocusedPasukText");
        restored?.Name.Should().Be(verseText);
        await VerifyFocusedSourceAsync();
        chapterKindShown.Should().BeFalse("the focused verse only searches verses and commentary");

        async Task VerifyFocusedSourceAsync() =>
            (await fixture.WaitForElementAsync(window => window
                .FindAllDescendants(fixture.CF.ByAutomationId("PerekSource").And(fixture.CF.ByName(focusedSource)))
                .FirstOrDefault(source => !source.IsOffscreen), TimeSpan.FromSeconds(10)))
                .Should().NotBeNull($"the reader shows the full verse source {focusedSource}");
    }

    [Fact]
    public async Task OfflineSearch_OpensRegularReader_AndBackRestoresQueryAndResults()
    {
        try { await VerifyOfflineSearchAsync(); }
        catch
        {
            if (!fixture.App.HasExited)
            {
                CapturePreview("floating-search-failed.png");
            }
            throw;
        }
    }

    private async Task VerifyOfflineSearchAsync()
    {
        await fixture.OpenDailyPerekAsync();
        (await fixture.WaitForRealizedPasukAsync(() => CapturePreview("floating-search-pasuk-timeout.png")))
            .Should().NotBeNull("the reader finishes startup before search interactions");
        (await fixture.WaitForVisibleAsync("ReaderMenuButton"))
            .Should().NotBeNull("the reader toolbar finishes loading before resizing the window");
        fixture.MainWindow.Patterns.Transform.Pattern.Move(20, 20);
        await fixture.ResizeLogicalAsync(860, 900);
        await AssertRegularReaderAsync();
        await OpenSearchAsync();
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("TitleBarNavigationButton"))
            .Should().NotContain(button => !button.IsOffscreen, "standalone search uses the Home navigation");
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("FlyoutScrollView"))
            .Should().NotContain(row => !row.IsOffscreen, "the search page has no navigation drawer");
        var input = await WaitForVisibleSearchElementAsync("PerekSearchInput");
        await EnterQueryAsync("בראשיט 1");
        await WaitForFinishedSearchAsync();
        var clear = await WaitForVisibleSearchElementAsync("ClearSearchButton");
        var navigation = await WaitForVisibleSearchElementAsync("SearchNavigationButton");
        clear.BoundingRectangle.Right.Should().BeLessThanOrEqualTo(input.BoundingRectangle.Left);
        input.BoundingRectangle.Right.Should().BeLessThanOrEqualTo(navigation.BoundingRectangle.Left);
        CapturePreview("floating-search-rtl.png");
        fixture.Click(clear);
        var clearedInput = await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId("PerekSearchInput"))
            .FirstOrDefault(field => IsLiveSearchElement(field) && field.AsTextBox().Text == string.Empty));
        clearedInput.Should().NotBeNull("the clear click reaches the search input");
        clearedInput!.AsTextBox().Text.Should().BeEmpty("the single X clears the query and keeps search open");
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("PerekHeader"))
            .Should().NotContain(header => !header.IsOffscreen, "the white search page covers the reader");
        fixture.Click(navigation);
        await AssertRegularReaderAsync();
        CapturePreview("floating-search-dismissed.png");
        await OpenSearchAsync();
        var settings = await WaitForVisibleSearchElementAsync("SearchKindsTab");
        navigation = await WaitForVisibleSearchElementAsync("SearchNavigationButton");
        fixture.Click(settings);
        _ = await WaitForVisibleSearchElementAsync("SearchKindPerek");
        await DismissFilterSheetAsync();
        fixture.Click(await WaitForVisibleSearchElementAsync("SearchBooksTab"));
        var torah = await WaitForVisibleSearchElementAsync("SearchGroup1");
        var neviim = await WaitForVisibleSearchElementAsync("SearchGroup2");
        var ketuvim = await WaitForVisibleSearchElementAsync("SearchGroup3");
        torah.BoundingRectangle.Left.Should().BeGreaterThan(neviim.BoundingRectangle.Left);
        neviim.BoundingRectangle.Left.Should().BeGreaterThan(ketuvim.BoundingRectangle.Left);
        torah.AsCheckBox().IsChecked = false;
        (await WaitForVisibleSearchElementAsync("SearchBook1")).AsCheckBox().IsChecked.Should().BeFalse();
        (await WaitForVisibleSearchElementAsync("SearchBook2")).AsCheckBox().IsChecked.Should().BeFalse();
        neviim.AsCheckBox().IsChecked.Should().BeTrue();
        torah.AsCheckBox().IsChecked = true;
        (await WaitForVisibleSearchElementAsync("SearchBook2")).AsCheckBox().IsChecked.Should().BeTrue();
        CapturePreview("floating-search-book-columns.png");
        fixture.Click(await WaitForVisibleSearchElementAsync("SearchSheetDismissButton"));
        fixture.Click(navigation);
        await OpenSearchAsync();
        await EnterQueryAsync("בראשיט 1");
        await WaitForFinishedSearchAsync();
        var chapter = await WaitForVisibleSearchResultAsync("בראשית א");
        chapter.IsOffscreen.Should().BeFalse($"the result should be visible at {chapter.BoundingRectangle}");
        CapturePreview("floating-search-chapter.png");
        fixture.MainWindow.Focus();
        fixture.Click(chapter);
        (await fixture.WaitForElementAsync(window => window.FindFirstDescendant(fixture.CF.ByAutomationId("PerekSource").And(fixture.CF.ByName("בראשית א"))))).Should().NotBeNull();
        await AssertRegularReaderAsync();
        await GoBackToSearchAsync("בראשיט 1");

        // GoBackToSearchAsync already proved this restored input owns keyboard
        // focus; clicking it again only risks moving focus away before typing.
        await EnterQueryAsync("ויעש אלהים את הרקיע");
        await WaitForFinishedSearchAsync("בראשית א ז");
        var filters = await WaitForVisibleSearchElementAsync("SearchKindsTab");
        fixture.Click(filters);
        CapturePreview("floating-search-filters.png");
        var chapterFilter = await WaitForVisibleSearchElementAsync("SearchKindPerek");
        chapterFilter.AsCheckBox().IsChecked = false;
        fixture.Click(await WaitForVisibleSearchElementAsync("SearchSheetDismissButton"));
        await WaitForFinishedSearchAsync();
        var verse = await WaitForVisibleSearchResultAsync("בראשית א ז");
        CapturePreview("floating-search.png");
        fixture.Click(verse);
        await AssertRegularReaderAsync();
        (await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId("PasukText"))
            .FirstOrDefault(verse => !verse.IsOffscreen && verse.Name != null && verse.Name.StartsWith("ז "))))
            .Should().NotBeNull("the ordinary reader scrolls to the selected verse");
        await GoBackToSearchAsync("ויעש אלהים את הרקיע");

        _ = await WaitForVisibleSearchResultAsync("בראשית א ז");
        CapturePreview("search-restored-after-back.png");

        // A far search jump starts with the target outside the realized
        // carousel window. It must still materialize instead of leaving the
        // pushed Windows reader blank (#3923).
        fixture.Click(await WaitForVisibleSearchElementAsync("SearchKindsTab"));
        var perekKind = await WaitForVisibleSearchElementAsync("SearchKindPerek");
        perekKind.AsCheckBox().IsChecked = true;
        await DismissFilterSheetAsync();
        input = await WaitForVisibleSearchElementAsync("PerekSearchInput");
        fixture.Click(input);
        const string farQuery = "ירמיה 52";
        await EnterQueryAsync(farQuery);
        await WaitForFinishedSearchAsync("ירמיהו נב");
        var farChapter = await WaitForVisibleSearchResultAsync("ירמיהו נב");
        fixture.Click(farChapter);
        (await fixture.WaitForElementAsync(window =>
            window.FindFirstDescendant(fixture.CF.ByAutomationId("PerekSource").And(fixture.CF.ByName("ירמיהו נב"))),
            TimeSpan.FromSeconds(30))).Should().NotBeNull("the far search jump opens ירמיהו נב");
        (await fixture.WaitForRealizedPasukAsync(() => CapturePreview("floating-search-far-pasuk-timeout.png")))
            .Should().NotBeNull("the far target perek realizes rather than staying blank");
        await GoBackToSearchAsync(farQuery);
        var close = await fixture.WaitForVisibleAsync("SearchNavigationButton");
        close.Should().NotBeNull();
        fixture.Invoke(close!);
        await AssertRegularReaderAsync();
    }

    private static ITextRange Caret(IText2Pattern text2) =>
        text2.GetCaretRange(out _).Clone();

    private static async Task<bool> WaitForCaretMovementAsync(IText2Pattern text2, ITextRange before)
    {
        var deadline = DateTime.UtcNow.AddSeconds(2);
        while (DateTime.UtcNow < deadline)
        {
            if (!SameCaret(before, Caret(text2)))
            {
                return true;
            }
            await Task.Delay(50, TestContext.Current.CancellationToken);
        }
        return false;
    }

    private static bool SameCaret(ITextRange first, ITextRange second) =>
        first.CompareEndpoints(TextPatternRangeEndpoint.Start, second, TextPatternRangeEndpoint.Start) == 0
        && first.CompareEndpoints(TextPatternRangeEndpoint.End, second, TextPatternRangeEndpoint.End) == 0;

    private AutomationElement? FocusInsideSearchSheet()
    {
        var focused = FocusedElement();
        return focused is not null && IsWithinSearchSheet(focused) ? focused : null;
    }

    private AutomationElement? FocusedElement()
    {
        try
        {
            return fixture.Automation.FocusedElement();
        }
        catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
        {
            return null;
        }
    }

    private string DescribeFocusedElement()
    {
        var focused = FocusedElement();
        if (focused is null)
        {
            return "<unavailable>";
        }

        try
        {
            return $"{focused.ControlType} id='{focused.Properties.AutomationId.ValueOrDefault}' name='{focused.Properties.Name.ValueOrDefault}'";
        }
        catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
        {
            return "<disappearing UIA peer>";
        }
    }

    private static bool IsWithinSearchSheet(AutomationElement element)
    {
        try
        {
            for (AutomationElement? node = element; node is not null; node = node.Parent)
            {
                var automationId = SafeAutomationId(node);
                if (automationId is "SearchSheet" or "SearchSheetDismissButton" or "SearchSheetTitle" or "SearchLimitPicker"
                    or "SearchSortRelevance" or "SearchSortGeneration"
                    || automationId is not "SearchKindsTab" && automationId?.StartsWith("SearchKind", StringComparison.Ordinal) == true
                    || automationId is not "SearchBooksTab" && automationId?.StartsWith("SearchBook", StringComparison.Ordinal) == true)
                {
                    return true;
                }
            }
        }
        catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
        {
            // A disappearing peer is an inconclusive focus read, not containment evidence.
        }

        return false;
    }

    private static string? SafeAutomationId(AutomationElement element)
    {
        try
        {
            return element.Properties.AutomationId.ValueOrDefault;
        }
        catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
        {
            return null;
        }
    }

    private static bool IsWithinAutomationId(AutomationElement element, string automationId)
    {
        try
        {
            for (AutomationElement? node = element; node is not null; node = node.Parent)
            {
                if (SafeAutomationId(node) == automationId)
                {
                    return true;
                }
            }
        }
        catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
        {
            // A disappearing peer is an inconclusive focus read, not containment evidence.
        }

        return false;
    }

    private bool IsLiveSearchElement(AutomationElement candidate) =>
        fixture.HasCenterInsideWindow(candidate) && fixture.IsRenderedAtCenter(candidate);

    private async Task<AutomationElement> WaitForVisibleSearchElementAsync(string automationId)
    {
        // Shell can keep a just-popped reader in the UIA tree with the same
        // search automation ids. Pick the chip whose real geometry is centered
        // in the window; a zero-sized/hidden twin must not receive the click.
        var element = await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId(automationId))
                .FirstOrDefault(IsLiveSearchElement), TimeSpan.FromSeconds(10));
        element.Should().NotBeNull($"the visible {automationId} belongs to the restored search page");
        return element!;
    }

    private async Task<AutomationElement> WaitForVisibleSearchResultAsync(string title)
    {
        var element = await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByName(title))
                .FirstOrDefault(IsLiveSearchElement), TimeSpan.FromSeconds(45));
        element.Should().NotBeNull($"the live search results show {title}");
        return element!;
    }

    private async Task DismissFilterSheetAsync()
    {
        fixture.Click(await WaitForVisibleSearchElementAsync("SearchSheetDismissButton"));
        // The closing sheet overlay covers the filter chips until its short
        // animation finishes; wait for it to leave instead of clicking through it.
        (await fixture.WaitForElementAsync(window =>
        {
            var sheetOpen = window.FindAllDescendants(fixture.CF.ByAutomationId("SearchSheet")).Any(IsLiveSearchElement);
            return !sheetOpen
                ? window.FindAllDescendants(fixture.CF.ByAutomationId("PerekSearchInput")).FirstOrDefault(IsLiveSearchElement)
                : null;
        }, TimeSpan.FromSeconds(10))).Should().NotBeNull("the filter sheet finishes closing");
    }

    private async Task AssertRegularReaderAsync()
    {
        (await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId("PerekSource"))
            .FirstOrDefault(source => !source.IsOffscreen)))
            .Should().NotBeNull("the ordinary reader shows its chapter source");
        (await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId("ReaderMenuButton"))
            .FirstOrDefault(button => !button.IsOffscreen)))
            .Should().NotBeNull("reader jumps keep the reading tools available");
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("PerekSearchInput"))
            .Should().NotContain(field => !field.IsOffscreen, "search replaces the source only when opened");
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("SelectionBackButton"))
            .Should().NotContain(button => !button.IsOffscreen, "search must not open the blue selection toolbar");
    }

    private async Task OpenSearchAsync()
    {
        var search = await fixture.WaitForVisibleAsync("PerekSource");
        search.Should().NotBeNull("the chapter source opens shared search");
        fixture.Invoke(search!);
        (await fixture.WaitForVisibleAsync("PerekSearchInput")).Should().NotBeNull();
    }

    private async Task EnterQueryAsync(string query)
    {
        (await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId("PerekSearchInput"))
            .FirstOrDefault(field => field.FrameworkAutomationElement.HasKeyboardFocus)))
            .Should().NotBeNull(
                "typing starts after the native field receives focus — focused element: {0}",
                DescribeFocusedElement());
        Keyboard.TypeSimultaneously(FlaUI.Core.WindowsAPI.VirtualKeyShort.CONTROL, FlaUI.Core.WindowsAPI.VirtualKeyShort.KEY_A);
        Keyboard.Type(query);
    }

    private async Task GoBackToSearchAsync(string query)
    {
        fixture.AssertForeground();
        (await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId("TopBarHomeButton"))
            .FirstOrDefault(button => !button.IsOffscreen && button.FrameworkAutomationElement.HasKeyboardFocus)))
            .Should().NotBeNull("reader navigation gives keyboard focus to Home");
        Keyboard.TypeSimultaneously(FlaUI.Core.WindowsAPI.VirtualKeyShort.ALT, FlaUI.Core.WindowsAPI.VirtualKeyShort.LEFT);
        // Shell keeps the outgoing reader in the UIA tree while the pop
        // transition is still settling, and that hidden page can carry the same
        // search automation ids with plausible bounds. Keyboard focus is the
        // honest activation signal: Windows only focuses the restored input
        // after the returning page really owns the window.
        (await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId("PerekSearchInput"))
            .FirstOrDefault(field => !field.IsOffscreen && field.AsTextBox().Text == query
                && field.FrameworkAutomationElement.HasKeyboardFocus), TimeSpan.FromSeconds(30)))
            .Should().NotBeNull("Back restores the original search phrase and focuses its input");
    }

    private async Task WaitForFinishedSearchAsync(string? expectedTitle = null)
    {
        // Query completion can replace the initially published chapter rows.
        var finished = await fixture.WaitForElementAsync(window =>
        {
            var status = window.FindAllDescendants(fixture.CF.ByAutomationId("SearchStatus"))
                .FirstOrDefault(IsLiveSearchElement);
            var expectedVisible = expectedTitle == null || window.FindAllDescendants(fixture.CF.ByName(expectedTitle)).Any(IsLiveSearchElement);
            return status != null && System.Text.RegularExpressions.Regex.IsMatch(status.Name, @"^\d+ תוצאות$")
                && expectedVisible ? status : null;
        }, TimeSpan.FromSeconds(90));
        finished.Should().NotBeNull("search must finish before selecting a result");
    }

    private void CapturePreview(string name)
    {
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);
        using var capture = Capture.Element(fixture.MainWindow);
        capture.ToFile(Path.Join(artifacts, name));
    }
}
