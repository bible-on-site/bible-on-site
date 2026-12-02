using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>Offline isolated app instance for the bookmark flow. Preferences
/// stay in memory so the test owns the initial empty state and cannot mutate a
/// developer's saved bookmarks.</summary>
public sealed class BookmarksFixture : AppFixture
{
    protected override bool RequiresApi => false;

    protected override IEnumerable<KeyValuePair<string, string>> LaunchEnvironment =>
        [new("BIBLE_E2E_PEREK", "10"), new("BIBLE_E2E_ISOLATED_PREFERENCES", "1")];
}

[CollectionDefinition("Bookmarks", DisableParallelization = true)]
public sealed class BookmarksCollection : ICollectionFixture<BookmarksFixture>;

/// <summary>
/// End-to-end bookmark evidence for #3884: phone-width RTL save feedback,
/// preferences management, rename, open, delete and empty state, plus a
/// desktop-width manager capture. Screenshots land in the E2E artifacts
/// directory and are attached to the PR rather than committed.
/// </summary>
[Collection("Bookmarks")]
public sealed class BookmarkFlowTests(BookmarksFixture fixture)
{
    [Fact]
    public async Task Bookmark_SaveRenameOpenAndDelete_WorksInTheAppUi()
    {
        await WaitForReaderAsync();
        fixture.MainWindow.Patterns.Transform.Pattern.Move(20, 20);
        fixture.MainWindow.Patterns.Transform.Pattern.Resize(430, 900);

        // The deterministic startup perek stays 10. Bookmark perek 11 instead,
        // then return the underlying reader to 10 so the later open assertion
        // cannot pass merely because startup already showed the target.
        await ClickAsync("CircularMenuButton");
        await ClickAsync("NextPerekButton");
        (await WaitForPerekSourceAsync("בראשית יא")).Should().NotBeNull(
            "Next finishes navigating before the flow bookmarks the target");

        var bookmark = await WaitByAutomationIdAsync("ReaderBookmarkButton", TimeSpan.FromSeconds(20));
        bookmark.Should().NotBeNull("the reader exposes the one-tap bookmark action");
        bookmark!.Name.Should().Contain("שמירת סימנייה");
        CaptureScreenshot("3884-reader-phone-outline.png");

        Invoke(bookmark);
        (await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("ReaderBookmarkButton"))
                .FirstOrDefault(element => !element.IsOffscreen && element.Name.Contains("הסרת סימנייה"))))
            .Should().NotBeNull("saving flips the action state and accessible name immediately");
        CaptureScreenshot("3884-reader-phone-filled.png");

        await ClickAsync("CircularMenuButton");
        await ClickAsync("PrevPerekButton");
        (await WaitForPerekSourceAsync("בראשית י")).Should().NotBeNull(
            "Previous finishes returning to the startup perek before the open assertion can prove navigation");

        await OpenPreferencesAsync();
        var rowEntry = await WaitByAutomationIdAsync("SettingsBookmarksRow");
        rowEntry.Should().NotBeNull("העדפות exposes the סימניות row");
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("BookmarksSummaryState"))
            .FirstOrDefault(element => !element.IsOffscreen)?.Name.Should().Be("סימנייה אחת");
        CaptureScreenshot("3884-preferences-phone-row.png");
        Invoke(rowEntry!);

        var openRow = await WaitByAutomationIdAsync("BookmarkOpen_11");
        openRow.Should().NotBeNull("the saved perek appears in the manager");
        CaptureScreenshot("3884-manager-phone-source.png");

        await ClickAsync("BookmarkRename_11");
        var editor = await WaitByAutomationIdAsync("BookmarkNameEditor_11");
        editor.Should().NotBeNull("the rename action opens its own labeled editor");
        editor!.AsTextBox().Text = "פרק היום";
        await ClickAsync("BookmarkNameSave_11");

        (await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByName("פרק היום"))
                .FirstOrDefault(element => !element.IsOffscreen)))
            .Should().NotBeNull("the custom name renders alongside the canonical source");
        CaptureScreenshot("3884-manager-phone-renamed.png");

        await ClickAsync("BookmarkOpen_11");
        (await WaitForPerekSourceAsync("בראשית יא")).Should().NotBeNull(
            "opening must navigate away from the startup perek to the bookmark target");
        CaptureScreenshot("3884-opened-bookmark-phone.png");

        // Windows owns in-app Back in the title bar; it returns to the manager
        // with the same row still present.
        await ClickAsync("TitleBarBackButton");
        (await WaitByAutomationIdAsync("BookmarkOpen_11")).Should().NotBeNull(
            "Back returns from the opened bookmark to its manager row");

        fixture.MainWindow.Patterns.Transform.Pattern.Resize(1050, 900);
        await Task.Delay(400, TestContext.Current.CancellationToken);
        CaptureScreenshot("3884-manager-desktop-renamed.png");

        await ClickAsync("BookmarkDelete_11");
        var destructive = await WaitByAutomationIdAsync("AppDialogDestructive");
        destructive.Should().NotBeNull("delete asks for destructive confirmation");
        CaptureScreenshot("3884-delete-confirmation.png");
        Invoke(destructive!);

        var empty = await WaitByAutomationIdAsync("BookmarksEmptyLabel");
        empty.Should().NotBeNull("confirmed delete removes the only bookmark");
        fixture.MainWindow.Patterns.Transform.Pattern.Resize(430, 900);
        await Task.Delay(300, TestContext.Current.CancellationToken);
        CaptureScreenshot("3884-manager-phone-empty.png");
    }

    private async Task WaitForReaderAsync()
    {
        (await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("PasukText"))
                .FirstOrDefault(verse => !string.IsNullOrWhiteSpace(verse.Name) && !verse.IsOffscreen),
            TimeSpan.FromSeconds(30))).Should().NotBeNull("the reader finishes startup");
    }

    private async Task OpenPreferencesAsync()
    {
        var preferences = await WaitForFlyoutPreferencesAsync(TimeSpan.FromSeconds(3));
        if (preferences == null)
        {
            var hamburger = await WaitByAutomationIdAsync("TitleBarNavigationButton");
            hamburger.Should().NotBeNull("the reader hamburger must be available");
            fixture.ActivateWindow();
            fixture.Click(hamburger!);
            preferences = await WaitForFlyoutPreferencesAsync(TimeSpan.FromSeconds(10));
        }
        preferences.Should().NotBeNull("the flyout exposes העדפות");
        Invoke(preferences!);
        (await WaitByAutomationIdAsync("SettingsBookmarksRow", TimeSpan.FromSeconds(15)))
            .Should().NotBeNull("העדפות finishes opening");
    }

    private async Task<AutomationElement?> WaitForFlyoutPreferencesAsync(TimeSpan timeout) =>
        await fixture.WaitForElementAsync(window =>
        {
            var element = window.FindFirstDescendant(fixture.CF.ByAutomationId("FlyoutPreferences"));
            if (element?.Patterns.ScrollItem.TryGetPattern(out var scrollItem) == true)
            {
                scrollItem.ScrollIntoView();
            }
            return element is { IsOffscreen: false } ? element : null;
        }, timeout);

    private async Task<AutomationElement?> WaitForPerekSourceAsync(string expectedName) =>
        await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("PerekSource"))
                .FirstOrDefault(element => !element.IsOffscreen && element.Name == expectedName),
            TimeSpan.FromSeconds(20));

    private async Task<AutomationElement?> WaitByAutomationIdAsync(
        string automationId, TimeSpan? timeout = null) =>
        await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId(automationId))
                .FirstOrDefault(element => !element.IsOffscreen),
            timeout ?? TimeSpan.FromSeconds(10));


    private static void Invoke(AutomationElement element) => element.AsButton().Invoke();

    private async Task ClickAsync(string automationId)
    {
        var element = await WaitByAutomationIdAsync(automationId, TimeSpan.FromSeconds(15));
        element.Should().NotBeNull($"{automationId} is rendered");
        Invoke(element!);
    }

    private void CaptureScreenshot(string name)
    {
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);
        using var capture = Capture.Element(fixture.MainWindow);
        capture.ToFile(Path.Join(artifacts, name));
    }
}
