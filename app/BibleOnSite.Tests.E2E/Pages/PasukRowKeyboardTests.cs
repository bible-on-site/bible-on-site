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
        pasukTextElement!.Name.Should().NotBeNullOrWhiteSpace();
        var invokeContainer = ListItemPasukInvokeTarget(row);
        invokeContainer.Should().NotBeNull("the pasuk row remains hosted by an invocable ItemsView item container");
        var nativeButton = invokeContainer!.FindAllDescendants(fixture.CF.ByControlType(ControlType.Button))
            .FirstOrDefault(HasPasukText);
        nativeButton.Should().NotBeNull("the item container hosts the row's native Button");
        var containerBounds = invokeContainer.BoundingRectangle;
        var buttonBounds = nativeButton!.BoundingRectangle;
        Math.Abs(buttonBounds.Left - containerBounds.Left).Should().BeLessThanOrEqualTo(1,
            "the row Button must fill the invoking container horizontally so pointer input cannot hit container chrome");
        Math.Abs(buttonBounds.Right - containerBounds.Right).Should().BeLessThanOrEqualTo(1);
        Math.Abs(buttonBounds.Top - containerBounds.Top).Should().BeLessThanOrEqualTo(1,
            "the row Button must fill the invoking container vertically so a pointer click cannot take the container's keyboard-invocation path");
        Math.Abs(buttonBounds.Bottom - containerBounds.Bottom).Should().BeLessThanOrEqualTo(1);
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

        await InvokePasukRowAndVerifyOverlayAsync(row,
            "pasuk-row-uia-invoke-focused.png",
            "UIA Invoke reactivates the held pasuk row reference after an Enter/Escape cycle without crashing the app");

        var refreshedRow = await FocusedPasukRowAsync();
        refreshedRow.Should().NotBeNull("the row remains keyboard-focusable after the first UIA invocation cycle");
        var listItemInvokeTarget = ListItemPasukInvokeTarget(refreshedRow!);
        listItemInvokeTarget.Should().NotBeNull("the ItemsView item container remains exposed as an invocable list row");
        await InvokePasukRowAndVerifyOverlayAsync(listItemInvokeTarget!,
            "pasuk-row-uia-invoke-list-item-focused.png",
            "UIA Invoke on the ItemsView item container activates the pasuk row without crashing the app");

        WindowsInputInjection.PressChord([VirtualKeyShort.SHIFT], VirtualKeyShort.F10);
        var count = await fixture.WaitForVisibleAsync("SelectionCountLabel", TimeSpan.FromSeconds(5));
        count.Should().NotBeNull("Shift+F10 performs the row's secondary selection action");
        count!.Name.Should().Be("1");
        CaptureScreenshot("pasuk-row-shift-f10-selection.png");

        WindowsInputInjection.PressChord([VirtualKeyShort.CONTROL], VirtualKeyShort.KEY_C);
        var copied = await WaitForClipboardTextAsync(text =>
            !string.IsNullOrEmpty(text) &&
            text.Contains("א. בְּרֵאשִׁ֖ית", StringComparison.Ordinal) &&
            text.Contains("אֱלֹהִ֑ים", StringComparison.Ordinal));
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

    [Fact]
    public async Task ParashaPasukRow_EnterAndSpaceOnNativeDisabledItemContainer_OpenFocusedPasuk()
    {
        await OpenFirstParashaReaderAsync();
        fixture.MoveWindowAsideForNativeInput();
        fixture.ActivateWindow();

        var container = await FocusPasukItemContainerWithKeyboardAsync();
        container.ControlType.Should().Be(ControlType.ListItem,
            "the mixed parasha list keeps keyboard focus on its ItemsView item container");
        CaptureScreenshot("parasha-pasuk-item-container-focus.png");

        WindowsInputInjection.PressKey(VirtualKeyShort.RETURN);
        var focusedPasuk = await fixture.WaitForVisibleAsync("FocusedPasukText", TimeSpan.FromSeconds(5));
        focusedPasuk.Should().NotBeNull(
            "Enter on the item container must reach the mixed-list keyboard fallback even though native item invocation is disabled for non-actionable heading rows");
        CaptureScreenshot("parasha-pasuk-enter-focused.png");

        WindowsInputInjection.PressKey(VirtualKeyShort.ESCAPE);
        (await WaitForHiddenAsync("FocusedPasukText")).Should().BeTrue("Escape closes the focused parasha pasuk");
        var restoredRow = await FocusedPasukRowAsync();
        restoredRow.Should().NotBeNull("closing the focused parasha pasuk must restore keyboard focus to its row");
        IsItemsViewContainer(restoredRow!).Should().BeTrue(
            "the restored mixed-list row focus must remain on the ItemsView item container");

        WindowsInputInjection.PressKey(VirtualKeyShort.SPACE);
        var spaceFocusedPasuk = await fixture.WaitForVisibleAsync("FocusedPasukText", TimeSpan.FromSeconds(5));
        spaceFocusedPasuk.Should().NotBeNull(
            "Space on the item container must use the same mixed-list keyboard activation as Enter");
        WindowsInputInjection.PressKey(VirtualKeyShort.ESCAPE);
        (await WaitForHiddenAsync("FocusedPasukText")).Should().BeTrue("Escape closes the Space-activated focused parasha pasuk");
    }

    private async Task OpenFirstParashaReaderAsync()
    {
        await fixture.OpenHomeTileAsync("HomeParasha");
        var bereshit = await fixture.WaitForElementAsync(
            window => window.FindAllDescendants(fixture.CF.ByAutomationId("ParashaName"))
                .FirstOrDefault(element => !element.IsOffscreen && element.Name == "בראשית"),
            TimeSpan.FromSeconds(10));
        bereshit.Should().NotBeNull("the offline parasha catalogue must list בראשית");
        AppFixture.InvokeContainingRow(bereshit!);

        var source = await fixture.WaitForVisibleAsync("ParashaSource", TimeSpan.FromSeconds(10));
        source.Should().NotBeNull("opening בראשית must activate the parasha reader");
        var realizedPasuk = await fixture.WaitForElementAsync(
            window => window.FindAllDescendants(fixture.CF.ByAutomationId("PasukText"))
                .FirstOrDefault(element => !element.IsOffscreen && !string.IsNullOrWhiteSpace(element.Name)),
            TimeSpan.FromSeconds(30));
        realizedPasuk.Should().NotBeNull("the parasha reader must realize pasuk rows before keyboard focus is measured");
    }

    private async Task<AutomationElement> FocusPasukItemContainerWithKeyboardAsync()
    {
        AutomationElement? container = null;
        for (var press = 0; press < 16; press++)
        {
            fixture.AssertForeground();
            var focused = SafeFocusedElement();
            if (IsItemsViewContainer(focused))
            {
                container = focused!;
                break;
            }

            WindowsInputInjection.PressKey(VirtualKeyShort.TAB);
            await Task.Delay(180, TestContext.Current.CancellationToken);
        }

        if (container is null)
        {
            throw new Xunit.Sdk.XunitException(
                $"no ItemsView container received keyboard focus within 16 Tab presses — focused element: {DescribeFocused()}");
        }

        for (var press = 0; press < 12; press++)
        {
            if (HasPasukText(container))
            {
                return container;
            }

            WindowsInputInjection.PressKey(VirtualKeyShort.DOWN);
            await Task.Delay(180, TestContext.Current.CancellationToken);
            var focused = SafeFocusedElement();
            if (!IsItemsViewContainer(focused))
            {
                throw new Xunit.Sdk.XunitException(
                    $"Down-arrow navigation left the ItemsView before a pasuk row — focused element: {DescribeFocused()}");
            }
            container = focused!;
        }

        throw new Xunit.Sdk.XunitException(
            $"no pasuk ItemsView container received keyboard focus within 12 Down presses — focused element: {DescribeFocused()}");
    }

    private bool IsItemsViewContainer(AutomationElement? element) =>
        element?.ControlType == ControlType.ListItem &&
        element.Properties.ClassName.ValueOrDefault == "Microsoft.UI.Xaml.Controls.ItemContainer";

    private async Task InvokePasukRowAndVerifyOverlayAsync(AutomationElement target, string screenshotName, string activationBecause)
    {
        target.Patterns.Invoke.IsSupported.Should().BeTrue("the pasuk row automation peer exposes UIA Invoke");
        target.Patterns.Invoke.Pattern.Invoke();
        var invokedPasuk = await fixture.WaitForVisibleAsync("FocusedPasukText", TimeSpan.FromSeconds(5));
        invokedPasuk.Should().NotBeNull(activationBecause);
        CaptureScreenshot(screenshotName);
        WindowsInputInjection.PressKey(VirtualKeyShort.ESCAPE);
        (await WaitForHiddenAsync("FocusedPasukText")).Should().BeTrue("Escape closes the UIA-invoked surface");
        (await FocusedPasukRowAsync()).Should().NotBeNull(
            "closing the UIA-invoked surface must return keyboard focus to the reader row");
    }

    private AutomationElement? ListItemPasukInvokeTarget(AutomationElement row)
    {
        for (AutomationElement? node = row; node is not null; node = node.Parent)
        {
            if (node.ControlType == ControlType.ListItem &&
                node.Patterns.Invoke.IsSupported &&
                HasPasukText(node))
            {
                return node;
            }
        }

        return null;
    }

    private bool HasPasukText(AutomationElement element)
    {
        return element.FindFirstDescendant(fixture.CF.ByAutomationId("PasukText")) is not null;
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
                    if ((node.ControlType == ControlType.Button || IsItemsViewContainer(node)) &&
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
            var text = await ReadClipboardTextAsync();
            if (predicate(text))
            {
                return text;
            }

            await Task.Delay(150, TestContext.Current.CancellationToken);
        }

        return null;
    }

    private static Task<string?> ReadClipboardTextAsync()
    {
        return RunOnStaThreadAsync(async () =>
        {
            var content = Windows.ApplicationModel.DataTransfer.Clipboard.GetContent();
            return content.Contains(Windows.ApplicationModel.DataTransfer.StandardDataFormats.Text)
                ? await content.GetTextAsync()
                : null;
        });
    }

    private static Task<T> RunOnStaThreadAsync<T>(Func<Task<T>> action)
    {
        var completion = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        var thread = new Thread(() =>
        {
            var context = new StaSynchronizationContext();
            SynchronizationContext.SetSynchronizationContext(context);
            var task = InvokeActionAsync();
            task.ContinueWith(completed =>
            {
                if (completed.Exception is { } exception)
                {
                    completion.TrySetException(exception);
                }
                else if (completed.IsCanceled)
                {
                    completion.TrySetCanceled();
                }
                else
                {
                    completion.TrySetResult(completed.Result);
                }
                context.Complete();
            }, CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
            context.Run();

            async Task<T> InvokeActionAsync() => await action();
        });

        thread.SetApartmentState(ApartmentState.STA);
        thread.IsBackground = true;
        thread.Start();
        return completion.Task;
    }

    private sealed class StaSynchronizationContext : SynchronizationContext
    {
        private readonly Queue<(SendOrPostCallback Callback, object? State)> _callbacks = new();
        private bool _completed;

        public override void Post(SendOrPostCallback callback, object? state)
        {
            lock (_callbacks)
            {
                if (_completed)
                {
                    return;
                }

                _callbacks.Enqueue((callback, state));
                Monitor.PulseAll(_callbacks);
            }
        }

        public void Complete()
        {
            lock (_callbacks)
            {
                _completed = true;
                Monitor.PulseAll(_callbacks);
            }
        }

        public void Run()
        {
            while (true)
            {
                (SendOrPostCallback Callback, object? State) work;
                lock (_callbacks)
                {
                    while (_callbacks.Count == 0 && !_completed)
                    {
                        Monitor.Wait(_callbacks);
                    }
                    if (_callbacks.Count == 0)
                    {
                        return;
                    }
                    work = _callbacks.Dequeue();
                }
                work.Callback(work.State);
            }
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
}
