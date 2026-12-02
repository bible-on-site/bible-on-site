using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;
using FlaUI.Core.Input;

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
        (await fixture.WaitForRealizedPasukAsync(() => CapturePreview("floating-search-pasuk-timeout.png")))
            .Should().NotBeNull("the reader finishes startup before search interactions");
        (await fixture.WaitForElementAsync(window => window.FindFirstDescendant(fixture.CF.ByAutomationId("TitleBarNavigationButton"))))
            .Should().NotBeNull("the reader toolbar finishes loading before resizing the window");
        fixture.MainWindow.Patterns.Transform.Pattern.Move(20, 20);
        await fixture.ResizeLogicalAsync(860, 900);
        await AssertRegularReaderAsync();
        await OpenSearchAsync();
        var titleNavigation = await fixture.WaitForElementAsync(window =>
            window.FindFirstDescendant(fixture.CF.ByAutomationId("TitleBarNavigationButton")), TimeSpan.FromSeconds(10));
        titleNavigation.Should().NotBeNull();
        fixture.Click(titleNavigation!);
        await Task.Delay(500, TestContext.Current.CancellationToken);
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("FlyoutScrollView"))
            .Should().NotContain(row => !row.IsOffscreen, "search disables the navigation drawer even from the Windows title bar");
        var bar = await fixture.WaitForElementAsync(window => window.FindFirstDescendant(fixture.CF.ByAutomationId("PerekSearchInput")), TimeSpan.FromSeconds(30));
        bar.Should().NotBeNull();
        var input = bar;
        input.Should().NotBeNull();
        fixture.Click(input!);
        await EnterQueryAsync("בראשיט 1");
        await WaitForFinishedSearchAsync();
        var clear = await fixture.WaitForElementAsync(window => window.FindFirstDescendant(fixture.CF.ByAutomationId("ClearSearchButton")));
        var navigation = fixture.FindByAutomationId("SearchNavigationButton")!;
        clear!.BoundingRectangle.Right.Should().BeLessThanOrEqualTo(input.BoundingRectangle.Left);
        input.BoundingRectangle.Right.Should().BeLessThanOrEqualTo(navigation.BoundingRectangle.Left);
        CapturePreview("floating-search-rtl.png");
        fixture.Click(clear);
        input.AsTextBox().Text.Should().BeEmpty("the single X clears the query and keeps search open");
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("PerekHeader"))
            .Should().NotContain(header => !header.IsOffscreen, "the white search page covers the reader");
        fixture.Click(navigation);
        await AssertRegularReaderAsync();
        CapturePreview("floating-search-dismissed.png");
        await OpenSearchAsync();
        var settings = await WaitForVisibleSearchElementAsync("SearchKindsTab");
        navigation = fixture.FindByAutomationId("SearchNavigationButton")!;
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
        input = fixture.FindByAutomationId("PerekSearchInput")!;
        fixture.Click(input);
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

        bar = fixture.FindByAutomationId("PerekSearchInput");
        input = bar;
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
        input = fixture.FindByAutomationId("PerekSearchInput")!;
        fixture.Click(input);
        await EnterQueryAsync("ירמיה 52");
        await WaitForFinishedSearchAsync("ירמיהו נב");
        var farChapter = await WaitForVisibleSearchResultAsync("ירמיהו נב");
        fixture.Click(farChapter);
        (await fixture.WaitForElementAsync(window =>
            window.FindFirstDescendant(fixture.CF.ByAutomationId("PerekSource").And(fixture.CF.ByName("ירמיהו נב"))),
            TimeSpan.FromSeconds(30))).Should().NotBeNull("the far search jump opens ירמיהו נב");
        (await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId("PasukText"))
            .FirstOrDefault(pasuk => !string.IsNullOrWhiteSpace(pasuk.Name) && fixture.HasCenterInsideWindow(pasuk)), TimeSpan.FromSeconds(30)))
            .Should().NotBeNull("the far target perek realizes rather than staying blank");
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
        (await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId("TitleBarNavigationButton"))
            .FirstOrDefault(button => !button.IsOffscreen)))
            .Should().NotBeNull("reader jumps keep the usual hamburger");
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("PerekSearchInput"))
            .Should().NotContain(field => !field.IsOffscreen, "search replaces the source only when opened");
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("SelectionBackButton"))
            .Should().NotContain(button => !button.IsOffscreen, "search must not open the blue selection toolbar");
    }

    private async Task OpenSearchAsync()
    {
        var source = await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId("PerekSource"))
            .FirstOrDefault(title => !title.IsOffscreen));
        source.Should().NotBeNull();
        var bounds = source!.BoundingRectangle;
        fixture.MainWindow.Focus();
        fixture.Click(source);
        var input = await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId("PerekSearchInput"))
            .FirstOrDefault(field => !field.IsOffscreen && field.IsEnabled));
        input.Should().NotBeNull();
        input!.BoundingRectangle.Y.Should().BeLessThanOrEqualTo(bounds.Bottom, "search occupies the source toolbar");
    }

    private async Task EnterQueryAsync(string query)
    {
        (await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId("PerekSearchInput"))
            .FirstOrDefault(field => field.FrameworkAutomationElement.HasKeyboardFocus)))
            .Should().NotBeNull("typing starts after the native field receives focus");
        Keyboard.TypeSimultaneously(FlaUI.Core.WindowsAPI.VirtualKeyShort.CONTROL, FlaUI.Core.WindowsAPI.VirtualKeyShort.KEY_A);
        Keyboard.Type(query);
    }

    private async Task GoBackToSearchAsync(string query)
    {
        fixture.AssertForeground();
        (await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId("TitleBarNavigationButton"))
            .FirstOrDefault(button => button.FrameworkAutomationElement.HasKeyboardFocus)))
            .Should().NotBeNull("reader navigation gives keyboard focus to its toolbar");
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
