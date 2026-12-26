using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;
using FlaUI.Core.Definitions;
using FlaUI.Core.Input;
using FlaUI.Core.WindowsAPI;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>Offline isolated app instance for the bookmark flow. Preferences
/// stay in memory so the test owns the initial empty state and cannot mutate a
/// developer's saved bookmarks.</summary>
public sealed class BookmarksFixture : AppFixture
{
    protected override bool RequiresApi => false;

    protected override IEnumerable<KeyValuePair<string, string>> LaunchEnvironment =>
        [new("BIBLE_E2E_ISOLATED_PREFERENCES", "1")];
}

[CollectionDefinition("Bookmarks", DisableParallelization = true)]
public sealed class BookmarksCollection : ICollectionFixture<BookmarksFixture>;

/// <summary>
/// End-to-end bookmark evidence for #3884: phone-width RTL reading tools,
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
        await fixture.ResizeLogicalAsync(1000, 840);
        fixture.MoveWindowAsideForNativeInput();
        fixture.RaiseWindowInZOrder();
        await fixture.OpenChapterFromHomeAsync("בראשית 10", "בראשית י");
        var window = fixture.MainWindow.Patterns.Window.Pattern;
        if (window.WindowVisualState.Value != WindowVisualState.Normal)
        {
            window.SetWindowVisualState(WindowVisualState.Normal);
        }
        fixture.MainWindow.Patterns.Transform.Pattern.Move(20, 20);
        await fixture.ResizeLogicalAsync(480, 900);

        // Bookmark perek 11 and return to 10 before opening the manager.
        // The later open then has to perform a real chapter transition.
        await NavigateUnitAsync(VirtualKeyShort.NEXT);
        (await WaitForPerekSourceAsync("בראשית יא")).Should().NotBeNull(
            "Next finishes navigating before the flow bookmarks the target");

        var save = await OpenBookmarkActionAsync("שמירת סימניה: בראשית יא");
        CaptureScreenshot("3884-reader-tools-save.png");
        await ToggleBookmarkAndWaitForToolsToCloseAsync(save);

        var remove = await OpenBookmarkActionAsync("הסר סימניה: בראשית יא");
        CaptureScreenshot("3884-reader-tools-remove.png");
        await ToggleBookmarkAndWaitForToolsToCloseAsync(remove);

        // Verify removal restored Save, then save again for the manager flow.
        save = await OpenBookmarkActionAsync("שמירת סימניה: בראשית יא");
        await ToggleBookmarkAndWaitForToolsToCloseAsync(save);

        await NavigateUnitAsync(VirtualKeyShort.PRIOR);
        (await WaitForPerekSourceAsync("בראשית י")).Should().NotBeNull(
            "Previous finishes returning to the startup perek before the open assertion can prove navigation");

        await OpenPreferencesAsync();
        var rowEntry = await WaitByAutomationIdAsync("SettingsBookmarksRow");
        rowEntry.Should().NotBeNull("העדפות exposes the סימניות row");
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("BookmarksSummaryState"))
            .FirstOrDefault(element => !element.IsOffscreen)?.Name.Should().Be("סימניה אחת");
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

        await VerifyKeyboardRenameAsync();

        await ClickAsync("BookmarkOpen_11");
        (await WaitForPerekSourceAsync("בראשית יא")).Should().NotBeNull(
            "opening must navigate away from the startup perek to the bookmark target");
        CaptureScreenshot("3884-opened-bookmark-phone.png");

        // Windows owns in-app Back in the title bar; it returns to the manager
        // with the same row still present.
        await ClickAsync("TitleBarBackButton");
        (await WaitByAutomationIdAsync("BookmarkOpen_11")).Should().NotBeNull(
            "Back returns from the opened bookmark to its manager row");

        await fixture.ResizeLogicalAsync(1050, 900);
        CaptureScreenshot("3884-manager-desktop-renamed.png");

        await ClickAsync("BookmarkDelete_11");
        var destructive = await WaitByAutomationIdAsync("AppDialogDestructive");
        destructive.Should().NotBeNull("delete asks for destructive confirmation");
        CaptureScreenshot("3884-delete-confirmation.png");
        Invoke(destructive!);

        var empty = await WaitByAutomationIdAsync("BookmarksEmptyLabel");
        empty.Should().NotBeNull("confirmed delete removes the only bookmark");
        await fixture.ResizeLogicalAsync(480, 900);
        CaptureScreenshot("3884-manager-phone-empty.png");
    }

    private async Task VerifyKeyboardRenameAsync()
    {
        fixture.ActivateWindow();
        const string renameId = "BookmarkRename_11";
        const string editorId = "BookmarkNameEditor_11";
        const string savedName = "k";

        await ClickAsync(renameId);
        (await WaitForFocusedAsync(editorId)).Should().NotBeNull("Rename focuses its inline editor");
        WindowsInputInjection.PressChord([VirtualKeyShort.CONTROL], VirtualKeyShort.KEY_A);
        WindowsInputInjection.PressKey(VirtualKeyShort.KEY_K);
        await VerifyEditorTextAsync(editorId, savedName);
        CaptureScreenshot("2766-bookmark-rename-keyboard-focus.png");
        Keyboard.Type(VirtualKeyShort.ENTER);
        (await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByName(savedName))
            .FirstOrDefault(element => !element.IsOffscreen))).Should().NotBeNull("Enter saves the name");
        (await WaitForFocusedAsync(renameId)).Should().NotBeNull("Enter restores focus");

        WindowsInputInjection.PressKey(VirtualKeyShort.ENTER);
        (await WaitForFocusedAsync(editorId)).Should().NotBeNull();
        WindowsInputInjection.PressChord([VirtualKeyShort.CONTROL], VirtualKeyShort.KEY_A);
        WindowsInputInjection.PressKey(VirtualKeyShort.KEY_X);
        await VerifyEditorTextAsync(editorId, "x");
        WindowsInputInjection.PressKey(VirtualKeyShort.ESCAPE);
        (await WaitForFocusedAsync(renameId)).Should().NotBeNull("Escape cancels and restores focus");
        CaptureScreenshot("2766-bookmark-rename-keyboard-restored.png");

        WindowsInputInjection.PressKey(VirtualKeyShort.ENTER);
        var reopened = await WaitForFocusedAsync(editorId);
        reopened.Should().NotBeNull();
        reopened!.AsTextBox().Text.Should().Be(savedName, "Escape did not persist the draft");
        await ClickAsync("BookmarkNameCancel_11");
        (await WaitForFocusedAsync(renameId)).Should().NotBeNull("the Cancel button restores focus too");
    }

    private async Task VerifyEditorTextAsync(string id, string text) =>
        (await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId(id))
            .FirstOrDefault(element => !element.IsOffscreen && element.AsTextBox().Text == text)))
            .Should().NotBeNull("typing changes the visible editor before pressing a shortcut");

    private Task<AutomationElement?> WaitForFocusedAsync(string id) =>
        fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId(id))
            .FirstOrDefault(element => !element.IsOffscreen && element.FrameworkAutomationElement.HasKeyboardFocus));

    private async Task NavigateUnitAsync(VirtualKeyShort key)
    {
        var tools = await WaitByAutomationIdAsync("ReaderMenuButton");
        tools.Should().NotBeNull("the reader toolbar gives focus to desktop unit navigation");
        fixture.ActivateWindow();
        tools!.Focus();
        Keyboard.Type(key);
    }

    private async Task<AutomationElement> OpenBookmarkActionAsync(string expectedName)
    {
        await ClickAsync("ReaderMenuButton");
        var bookmark = await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("ReaderToolsBookmark"))
                .FirstOrDefault(element => !element.IsOffscreen && element.Name == expectedName));
        bookmark.Should().NotBeNull($"reading tools exposes {expectedName} for the current chapter");
        return bookmark!;
    }

    private async Task ToggleBookmarkAndWaitForToolsToCloseAsync(AutomationElement bookmark)
    {
        Invoke(bookmark);
        (await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByAutomationId("ReaderToolsBookmark"))
                .All(element => element.IsOffscreen || element.BoundingRectangle is { Width: 0 } or { Height: 0 })
                ? window : null))
            .Should().NotBeNull("the bookmark action closes reading tools");
    }

    private async Task OpenPreferencesAsync()
    {
        await ClickAsync("ReaderMenuButton");
        await ClickAsync("ReaderPreferences");
        (await WaitByAutomationIdAsync("SettingsBookmarksRow", TimeSpan.FromSeconds(15)))
            .Should().NotBeNull("reader tools open settings on the current reader stack");
    }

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
