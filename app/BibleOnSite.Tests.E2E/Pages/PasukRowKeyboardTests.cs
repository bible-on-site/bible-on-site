using System.Runtime.InteropServices;
using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;
using FlaUI.Core.Definitions;
using FlaUI.Core.Input;
using FlaUI.Core.WindowsAPI;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>
/// #2766 pasuk-row desktop input coverage: a scripture row is an activatable
/// UIA list row, reachable by keyboard, invocable with Enter, selectable with
/// Shift+F10/right-click/mouse-hold and copyable with Ctrl+C without stealing copy from
/// editable text. Keyboard input uses Windows' brokered injection channel.
/// </summary>
[Collection("Offline reader")]
public sealed class PasukRowKeyboardTests(OfflineReaderFixture fixture)
{
    private const uint CfUnicodeText = 13;

    [Fact]
    public async Task PasukRow_DesktopInputActivationSelectionAndCopy_PreserveInputModes()
    {
        await fixture.OpenChapterFromHomeAsync("בראשית 1", "בראשית א");
        fixture.MoveWindowAsideForNativeInput();
        fixture.ActivateWindow();

        var row = await FocusPasukRowWithKeyboardAsync();
        (new[] { ControlType.ListItem, ControlType.Button }).Should().Contain(row.ControlType,
            "pasuk rows must expose a native activatable list-row or button role to keyboard users and assistive technology");
        row.Patterns.Invoke.IsSupported.Should().BeTrue(
            "pasuk rows must expose UIA Invoke rather than a gesture-only container");
        row.Properties.IsKeyboardFocusable.ValueOrDefault.Should().BeTrue();
        row.Name.Should().NotBeNullOrWhiteSpace("the row's accessible name comes from its scripture text");
        var pasukTextElement = row.FindFirstDescendant(fixture.CF.ByAutomationId("PasukText"));
        pasukTextElement.Should().NotBeNull("the native row hosts the realized scripture text");
        var pasukText = pasukTextElement!.Name;
        pasukText.Should().NotBeNullOrWhiteSpace();
        CaptureScreenshot("pasuk-row-keyboard-focus.png");

        fixture.Click(row, MouseButton.Right);
        var rightClickCount = await fixture.WaitForVisibleAsync("SelectionCountLabel", TimeSpan.FromSeconds(5));
        rightClickCount.Should().NotBeNull("right-click performs the row's secondary selection action");
        CaptureScreenshot("pasuk-row-right-click-selection.png");

        WindowsInputInjection.PressKey(VirtualKeyShort.ESCAPE);
        (await WaitForHiddenAsync("SelectionCountLabel")).Should().BeTrue("Escape clears pointer-entered selection");

        WindowsInputInjection.PressKey(VirtualKeyShort.RETURN);
        var focusedPasuk = await fixture.WaitForVisibleAsync("FocusedPasukText", TimeSpan.FromSeconds(5));
        focusedPasuk.Should().NotBeNull("Enter after right-click selection opens the focused pasuk rather than inheriting a stale pointer press");
        (await WaitForFocusInsideOverlayAsync()).Should().BeTrue(
            "opening the transient reading surface must move keyboard focus into it instead of leaving input on the covered row");
        CaptureScreenshot("pasuk-row-enter-focused.png");

        WindowsInputInjection.PressKey(VirtualKeyShort.ESCAPE);
        (await WaitForHiddenAsync("FocusedPasukText")).Should().BeTrue("Escape peels the focused-pasuk surface");
        (await FocusedPasukRowAsync()).Should().NotBeNull(
            "closing the transient surface must not strand keyboard focus behind the reader");

        WindowsInputInjection.PressChord([VirtualKeyShort.SHIFT], VirtualKeyShort.F10);
        var count = await fixture.WaitForVisibleAsync("SelectionCountLabel", TimeSpan.FromSeconds(5));
        count.Should().NotBeNull("Shift+F10 performs the row's secondary selection action");
        count!.Name.Should().Be("1");
        CaptureScreenshot("pasuk-row-shift-f10-selection.png");

        WindowsInputInjection.PressChord([VirtualKeyShort.CONTROL], VirtualKeyShort.KEY_C);
        var copied = await WaitForClipboardTextAsync(text =>
            !string.IsNullOrEmpty(text) && text.Contains(pasukText!, StringComparison.Ordinal));
        copied.Should().NotBeNull(
            "Ctrl+C on the focused row copies canonical pasuk text preserving the Hebrew content");

        WindowsInputInjection.PressKey(VirtualKeyShort.ESCAPE);
        (await WaitForHiddenAsync("SelectionCountLabel")).Should().BeTrue("Escape clears keyboard-entered selection");
        CaptureScreenshot("pasuk-row-selection-cleared.png");

        fixture.Click(row);
        await Task.Delay(800, TestContext.Current.CancellationToken);
        (await WaitForHiddenAsync("SelectionCountLabel")).Should().BeTrue(
            "a short mouse click must not leave a long-press timer alive to select the row after release");

        await fixture.HoldLeftClickAsync(row, TimeSpan.FromMilliseconds(800));
        var mouseHoldCount = await fixture.WaitForVisibleAsync("SelectionCountLabel", TimeSpan.FromSeconds(5));
        mouseHoldCount.Should().NotBeNull("a stationary left-mouse hold enters selection mode without releasing into a primary tap");
        CaptureScreenshot("pasuk-row-mouse-hold-selection.png");

        WindowsInputInjection.PressKey(VirtualKeyShort.ESCAPE);
        (await WaitForHiddenAsync("SelectionCountLabel")).Should().BeTrue("Escape clears mouse-hold selection");
    }

    private async Task<AutomationElement> FocusPasukRowWithKeyboardAsync()
    {
        var existing = await FocusedPasukRowAsync();
        if (existing is not null)
        {
            return existing;
        }

        for (var press = 0; press < 24; press++)
        {
            fixture.AssertForeground();
            WindowsInputInjection.PressKey(VirtualKeyShort.TAB);
            await Task.Delay(180, TestContext.Current.CancellationToken);
            var row = await FocusedPasukRowAsync();
            if (row is not null)
            {
                return row;
            }
        }

        throw new Xunit.Sdk.XunitException(
            $"no pasuk row received keyboard focus within 24 Tab presses — focused element: {DescribeFocused()}");
    }

    private async Task<bool> WaitForFocusInsideOverlayAsync()
    {
        for (var attempt = 0; attempt < 12; attempt++)
        {
            var focused = SafeFocusedElement();
            if (focused is not null)
            {
                for (AutomationElement? node = focused; node is not null; node = node.Parent)
                {
                    if (node.Properties.AutomationId.ValueOrDefault == "FocusedPasukOverlay")
                    {
                        return true;
                    }
                }
            }

            await Task.Delay(100, TestContext.Current.CancellationToken);
        }

        return false;
    }

    private async Task<AutomationElement?> FocusedPasukRowAsync()
    {
        for (var attempt = 0; attempt < 8; attempt++)
        {
            var focused = SafeFocusedElement();
            if (focused is not null)
            {
                for (AutomationElement? node = focused; node is not null; node = node.Parent)
                {
                    if ((node.ControlType == ControlType.Button || node.ControlType == ControlType.ListItem) &&
                        node.FindFirstDescendant(fixture.CF.ByAutomationId("PasukText")) is not null)
                    {
                        return node;
                    }
                }
            }

            await Task.Delay(100, TestContext.Current.CancellationToken);
        }

        return null;
    }

    private AutomationElement? SafeFocusedElement()
    {
        try
        {
            var focused = fixture.Automation.FocusedElement();
            return focused?.Properties.ProcessId.ValueOrDefault == fixture.App.ProcessId ? focused : null;
        }
        catch (Exception exception) when (exception is COMException or TimeoutException)
        {
            return null;
        }
    }

    private async Task<bool> WaitForHiddenAsync(string automationId)
    {
        var deadline = DateTime.UtcNow.AddSeconds(5);
        while (DateTime.UtcNow < deadline)
        {
            var visible = fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId(automationId))
                .Any(element => !element.IsOffscreen);
            if (!visible)
            {
                return true;
            }

            await Task.Delay(120, TestContext.Current.CancellationToken);
        }

        return false;
    }

    private static async Task<string?> WaitForClipboardTextAsync(Func<string?, bool> predicate)
    {
        var deadline = DateTime.UtcNow.AddSeconds(5);
        while (DateTime.UtcNow < deadline)
        {
            var text = ReadClipboardText();
            if (predicate(text))
            {
                return text;
            }

            await Task.Delay(150, TestContext.Current.CancellationToken);
        }

        return null;
    }

    private static string? ReadClipboardText()
    {
        if (!OpenClipboard(IntPtr.Zero))
        {
            return null;
        }

        try
        {
            var handle = GetClipboardData(CfUnicodeText);
            if (handle == IntPtr.Zero)
            {
                return null;
            }

            var pointer = GlobalLock(handle);
            if (pointer == IntPtr.Zero)
            {
                return null;
            }

            try
            {
                return Marshal.PtrToStringUni(pointer);
            }
            finally
            {
                GlobalUnlock(handle);
            }
        }
        finally
        {
            CloseClipboard();
        }
    }

    private string DescribeFocused()
    {
        var focused = SafeFocusedElement();
        if (focused is null)
        {
            return "<none>";
        }

        return $"{focused.ControlType}#{focused.Properties.AutomationId.ValueOrDefault} '{focused.Name}'";
    }

    private void CaptureScreenshot(string name)
    {
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);
        using var capture = Capture.Element(fixture.MainWindow);
        capture.ToFile(Path.Join(artifacts, name));
    }

    [DllImport("user32.dll")]
    private static extern bool OpenClipboard(IntPtr newOwner); //NOSONAR — clipboard verification is Win32-only.

    [DllImport("user32.dll")]
    private static extern bool CloseClipboard(); //NOSONAR — clipboard verification is Win32-only.

    [DllImport("user32.dll")]
    private static extern IntPtr GetClipboardData(uint format); //NOSONAR — clipboard verification is Win32-only.

    [DllImport("kernel32.dll")]
    private static extern IntPtr GlobalLock(IntPtr memory); //NOSONAR — clipboard data handles are Win32 global memory.

    [DllImport("kernel32.dll")]
    private static extern bool GlobalUnlock(IntPtr memory); //NOSONAR — clipboard data handles are Win32 global memory.
}
