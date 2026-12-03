using System.Diagnostics;
using System.Drawing;
using BibleOnSite.Tests.MobileE2E.Platforms;
using OpenQA.Selenium;
using OpenQA.Selenium.Appium.Android;
using Xunit;

namespace BibleOnSite.Tests.MobileE2E;

[Collection("Mobile device")]
[Trait("Category", "MobileE2E")]
[Trait("Platform", "Android")]
public sealed class PerekChromeIdleTests(ITestOutputHelper output, MobileDeviceSession session)
    : MobileDeviceTest(output, session)
{
    private const string ReadingList = "PasukimCollection";
    private const string Toolbar = "TopBarHomeButton";
    private const string Dock = "TextButton";

    [Fact]
    public void ReaderToolsSharesTheWholeChapterFromTheBottomSheet() => Scenario(() =>
    {
        Page.SelectPerek("תורה", "בראשית", "א");
        var viewport = Page.WaitForStableFrame(ReadingList);
        Page.TapReaderControl("ReaderMenuButton");
        var sheet = Page.WaitForStableFrame("ReaderToolsSheet");
        var bottomOffset = sheet.Location.Y + sheet.Size.Height - viewport.Location.Y - viewport.Size.Height;
        Assert.InRange(bottomOffset, -4, 4);
        string[] actions = ["ReaderToolsBookmark", "ReaderPreferences", "ReaderScrollToStart", "ReaderShareChapter"];
        foreach (var size in actions.Select(action => Page.WaitForStableFrame(action).Size))
        {
            Assert.InRange(size.Width - size.Height, -2, 2);
        }
        SaveDiagnostics("ReaderTools-WholeChapter", "open");

        Page.Tap("ReaderShareChapter");
        var preview = Page.WaitFor(By.Id("android:id/content_preview_text"));
        var payload = preview.GetAttribute("text");
        Assert.NotNull(payload);
        var lines = payload.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        Assert.Equal(33, lines.Length);
        Assert.Equal("בראשית א", lines[0]);
        Assert.StartsWith("א. ", lines[1], StringComparison.Ordinal);
        Assert.StartsWith("לא. ", lines[^2], StringComparison.Ordinal);
        Assert.Equal("https://תנך.co.il/929/1", lines[^1]);
        SaveDiagnostics("ReaderTools-WholeChapterChooser", "passed");

        Platform.GoBack(Driver!);
        Page.WaitForHidden("ReaderToolsSheet");
        Assert.Equal("בראשית א", Page.Source);
        Assert.Empty(Page.RenderedElements("SelectionCountLabel"));
        AndroidDeviceBridge.WithReaderAnimations(Configuration.DeviceId, VerifyReaderTabsAccessibility);
    });

    private void VerifyReaderTabsAccessibility()
    {
        const string compress = "ignoreUnimportantViews";
        const string articles = "ReaderArticlesView";
        var android = Assert.IsAssignableFrom<AndroidDriver>(Driver);
        var originalCompression = android.Settings.GetValueOrDefault(compress, false);
        android.IgnoreUnimportantViews(true);
        try
        {
            var firstVerse = Page.FirstPasuk;
            Assert.StartsWith("א ", firstVerse, StringComparison.Ordinal);

            Page.TapReaderControl("ArticlesButton");
            Page.WaitFor(articles);
            Page.WaitForHidden("PasukText");

            Page.TapReaderControl("ReadingTabButton");
            Assert.Equal(firstVerse, Page.FirstPasuk);
            Page.WaitForHidden(articles);
        }
        finally
        {
            android.SetSetting(compress, originalCompression);
        }
    }

    [Fact]
    public void EachBarStaysVisibleAtItsReadingBoundary() => Scenario(() =>
    {
        Page.SelectPerek("תורה", "בראשית", "א");
        Assert.StartsWith("א ", Page.FirstPasuk, StringComparison.Ordinal);
        var viewport = Page.WaitForStableFrame(ReadingList);
        var heading = Page.WaitForStableFrame("PerekHeader");

        // Drag toward the start while already at it. The dock can disappear,
        // but the heading and the toolbar stay at their original positions.
        Drag(viewport, 0.4, 0.7);
        Page.WaitForHidden(Dock);
        Page.WaitFor(Toolbar);
        Assert.Equal(heading, Page.WaitForStableFrame("PerekHeader"));
        Assert.Equal(viewport, Page.WaitForStableFrame(ReadingList));
        SaveDiagnostics("ReaderChrome-Genesis1-start", "passed");

        Drag(viewport, 0.76, 0.34);
        Page.WaitFor("PasukText", element => !element.Text.StartsWith("א ", StringComparison.Ordinal));
        Page.WaitForHidden(Toolbar);
        Page.WaitForHidden(Dock);
        Assert.DoesNotContain(Page.RenderedElements("PasukText"), row => IsVerse(row.Text, "א") || IsVerse(row.Text, "לא"));
        Assert.Equal(viewport, Page.WaitForStableFrame(ReadingList));
        SaveDiagnostics("ReaderChrome-Genesis1-middle", "passed");

        // Seek by verse identity. The final drag consumes the footer space
        // after verse 31, so the assertion observes the actual scroll limit.
        var deadline = DateTime.UtcNow.AddSeconds(30);
        var finalVerseVisible = false;
        while (DateTime.UtcNow < deadline)
        {
            try
            {
                finalVerseVisible = Page.FirstVisibleElement("PasukText", element => IsVerse(element.Text, "לא")) is not null;
            }
            catch (StaleElementReferenceException)
            {
                // The drag may still be recycling verse rows. Requery before moving again.
                continue;
            }

            if (finalVerseVisible)
            {
                break;
            }

            Drag(viewport, 0.8, 0.25);
        }
        Assert.True(finalVerseVisible, "Verse 31 never became visible within the seek deadline.");
        Drag(viewport, 0.8, 0.25);
        Page.WaitForHidden(Toolbar);
        Page.WaitFor(Dock);
        Page.WaitFor("PasukText", element => IsVerse(element.Text, "לא"));
        Assert.Equal(viewport, Page.WaitForStableFrame(ReadingList));
        SaveDiagnostics("ReaderChrome-Genesis1-end", "passed");
    });

    [Fact]
    public void BothBarsStayVisibleWhenTheChapterFits() => Scenario(() =>
    {
        Page.OpenPerekPicker();
        Page.Tap("PickerGroupItem", element => element.Text == "כתובים");
        TapPickerItem("PerekPickerSeferList", "PickerSeferItem", "אסתר");
        TapPickerItem("PerekPickerPerekList", "PickerPerekItem", "י");
        Page.Tap("PerekPickerConfirm");
        Page.WaitForHidden("PerekPickerPopup");
        Assert.Equal("אסתר י", Page.Source);
        var viewport = Page.WaitForStableFrame(ReadingList);
        Page.WaitFor("PasukText", element => IsVerse(element.Text, "ג"));

        Drag(viewport, 0.7, 0.4);
        var elapsed = Stopwatch.StartNew();
        do
        {
            Assert.NotNull(Page.FirstVisibleElement(Toolbar, _ => true));
            Assert.NotNull(Page.FirstVisibleElement(Dock, _ => true));
        }
        while (elapsed.ElapsedMilliseconds <= 1800 + 240); // Idle cooldown plus the hide animation.

        Assert.NotNull(Page.FirstVisibleElement(Toolbar, _ => true));
        Assert.NotNull(Page.FirstVisibleElement(Dock, _ => true));
        var verses = Page.RenderedElements("PasukText");
        Assert.All(new[] { "א", "ב", "ג" }, verse => Assert.Contains(verses, row => IsVerse(row.Text, verse)));
        Assert.Equal(viewport, Page.WaitForStableFrame(ReadingList));
        SaveDiagnostics("ReaderChrome-Esther10-short", "passed");
    });

    [Fact]
    public void ExpandedCommentarySheetStaysBelowTheReaderToolbar() => Scenario(() =>
    {
        const string sheet = "PerushimContentViewport";
        var toolbar = Page.WaitForStableFrame("PerekSource");
        var toolbarBottom = toolbar.Location.Y + toolbar.Size.Height;
        Page.TapReaderControl("PerushimChevronButton");
        var collapsed = Page.WaitForStableFrame(sheet);
        SaveDiagnostics("ReaderChrome-commentary-collapsed", "passed");

        var handle = Page.WaitForStableFrame("PerushimDragHandle");
        var x = handle.Location.X + handle.Size.Width / 2;
        Page.Drag(x, handle.Location.Y + Math.Min(handle.Size.Height / 5, 16), x, toolbarBottom + 1);
        var expanded = Page.WaitForStableFrame(sheet, element => element.Size.Height > collapsed.Size.Height);

        Assert.True(expanded.Location.Y >= toolbarBottom,
            $"part of the commentary sheet covers the toolbar ({expanded.Location.Y} < {toolbarBottom})");
        Assert.Equal(collapsed.Location.Y + collapsed.Size.Height, expanded.Location.Y + expanded.Size.Height);
        SaveDiagnostics("ReaderChrome-commentary-expanded", "passed");
        Platform.GoBack(Driver!);
        Page.WaitForHidden(sheet);
        VerifyCommentarySearchKeepsTheReaderToolbarStill(collapsed.Size.Height);
    });

    private void VerifyCommentarySearchKeepsTheReaderToolbarStill(int collapsedHeight)
    {
        const string sheet = "PerushimContentViewport";
        const string source = "PerekSource";
        var driver = Driver!;
        var toolbar = Page.WaitForStableFrame(source);
        var toolbarBottom = toolbar.Location.Y + toolbar.Size.Height;

        Page.TapReaderControl("PerushimChevronButton");
        Assert.Equal(collapsedHeight, Page.WaitForStableFrame(sheet).Size.Height);
        Page.Tap("PerushNameSearch");
        var collapsed = Page.WaitForStableFrame(sheet, _ => driver.IsKeyboardShown());
        Assert.Equal(toolbar, Page.WaitForStableFrame(source));
        SaveDiagnostics("ReaderChrome-commentary-keyboard-collapsed", "passed");

        var handle = Page.WaitForStableFrame("PerushimDragHandle");
        var x = handle.Location.X + handle.Size.Width / 2;
        Page.Drag(x, handle.Location.Y + Math.Min(handle.Size.Height / 5, 16), x, toolbarBottom + 1);
        var expanded = Page.WaitForStableFrame(sheet, element => element.Size.Height > collapsed.Size.Height);
        Assert.True(driver.IsKeyboardShown(), "expanding commentary keeps search focused");
        Assert.Equal(toolbar, Page.WaitForStableFrame(source));
        Assert.True(expanded.Location.Y >= toolbarBottom, "commentary stays below the toolbar with the keyboard open");
        SaveDiagnostics("ReaderChrome-commentary-keyboard-expanded", "passed");

        driver.HideKeyboard();
        Page.WaitForStableFrame(sheet, _ => !driver.IsKeyboardShown());
        Assert.Equal(toolbar, Page.WaitForStableFrame(source));
        Platform.GoBack(driver);
        Page.WaitForHidden(sheet);
        Assert.Equal(toolbar, Page.WaitForStableFrame(source));
    }

    private void TapPickerItem(string listId, string rowId, string label)
    {
        var frame = Page.WaitForStableFrame(listId);
        var deadline = DateTime.UtcNow.AddSeconds(45);
        for (var attempt = 0; attempt < 8 && DateTime.UtcNow < deadline; attempt++)
        {
            if (Page.FirstVisibleElement(rowId, element => element.Text == label) is not null)
            {
                Page.Tap(rowId, element => element.Text == label, deadline - DateTime.UtcNow);
                return;
            }
            Drag(frame, 0.8, 0.2);
        }
        throw new WebDriverTimeoutException($"'{label}' did not render in {listId}.");
    }

    private void Drag((Point Location, Size Size) frame, double from, double to)
    {
        var x = frame.Location.X + frame.Size.Width / 2;
        Page.Drag(x, frame.Location.Y + (int)(frame.Size.Height * from),
            x, frame.Location.Y + (int)(frame.Size.Height * to));
    }

    private static bool IsVerse(string text, string marker) =>
        text.StartsWith(marker + " ", StringComparison.Ordinal);
}
