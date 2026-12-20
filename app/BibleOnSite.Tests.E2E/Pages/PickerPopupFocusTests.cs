using System.Runtime.InteropServices;
using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;
using FlaUI.Core.Conditions;
using FlaUI.Core.WindowsAPI;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>
/// #2766 Windows desktop regression coverage for the shared unit-picker popup:
/// opening it must move keyboard focus into the modal surface, Tab must stay
/// contained inside it, and closing must return focus to the trigger rather
/// than stranding the keyboard user on the page behind the scrim.
///
/// Input rides the brokered injection channel: plain SendInput never reaches
/// the input queue in sessions where a utility window persistently owns the
/// foreground, while InputInjector still lands. The opening click is itself
/// the activation gesture, so no SetForegroundWindow is ever needed.
///
/// These scenarios run on a live desktop. XAML focus navigation can never
/// move OS focus into another process, so whenever the foreground leaves the
/// app the cause is external interference — the human or a parallel agent
/// clicking around — never the behavior under test. The delivery loops treat
/// such interruptions as inconclusive and re-establish the precondition
/// instead of reading them as failures; a verdict is only taken while the
/// app owns the foreground.
/// </summary>
[Collection("Offline reader")]
public sealed class PickerPopupFocusTests(OfflineReaderFixture fixture)
{
    private static readonly string[] PopupOpenProbeIds =
    [
        "PerekPickerCancel",
        "PerekPickerConfirm",
        "PerekPickerGroupList",
    ];

    private enum FocusVerdict
    {
        Unknown,
        Inside,
        Outside,
    }

    [Fact]
    public async Task HomeIndexPicker_MovesKeyboardFocusIntoPopup()
    {
        await OpenPickerAsync();
        CaptureScreenshot("picker-focus-open.png");
        var focused = await fixture.WaitForElementAsync(_ => FocusInsidePopup(), TimeSpan.FromSeconds(5));
        focused.Should().NotBeNull(
            "the modal picker owns keyboard focus while it is open — focused element: {0}",
            DescribeFocused());
        IsWithinAutomationId(focused!, "PerekPickerGroupList").Should().BeTrue(
            "opening a selection picker lands focus in its current selection list, not merely on popup chrome — focused element: {0}",
            DescribeFocused());

        await ClosePickerWithEscapeAsync();
    }

    [Fact]
    public async Task HomeIndexPicker_TabCyclesWithinPopup()
    {
        // Outside input on a live desktop can dismiss the picker mid-exercise
        // (a stray click on the scrim, an Escape meant for another window).
        // That is interference rather than a defect — no keypress in the
        // containment contract closes the popup — so the scenario restarts
        // within a bounded budget instead of dying to it.
        for (var restart = 0; restart < 4; restart++)
        {
            try
            {
                await OpenPickerAsync();
                (await fixture.WaitForElementAsync(_ => FocusInsidePopup(), TimeSpan.FromSeconds(5)))
                    .Should().NotBeNull("the containment exercise starts inside the popup");
                // Far more Tabs than the popup has focusable stops: without
                // containment some press lands on the hidden page behind the scrim.
                await PressContainedKeysAsync(shift: false, count: 12);
                // Shift+Tab wraps the other way and is contained identically.
                await PressContainedKeysAsync(shift: true, count: 12);
                CaptureScreenshot("picker-focus-contained.png");

                await ClosePickerWithEscapeAsync();
                return;
            }
            catch (ExternalInterferenceException exception)
            {
                Console.WriteLine($"[desktop] scenario restart {restart + 1}/4 after outside interference: {exception.Message}; process={DescribeAppProcessState()}");
            }
        }

        throw new Xunit.Sdk.XunitException(
            "the containment scenario could not complete — outside input kept dismissing the picker through every restart");
    }

    /// <summary>Outside input destroyed the scenario — never a defect verdict.</summary>
    private sealed class ExternalInterferenceException(string message) : Exception(message);

    [Fact]
    public async Task HomeIndexPicker_CloseRestoresFocusToTheTrigger()
    {
        await OpenPickerAsync();
        (await fixture.WaitForElementAsync(_ => FocusInsidePopup(), TimeSpan.FromSeconds(5)))
            .Should().NotBeNull("the restoration exercise starts inside the popup");

        await ClosePickerWithEscapeAsync();

        var deadline = DateTime.UtcNow.AddSeconds(8);
        while (DateTime.UtcNow < deadline)
        {
            if (!AppIsForeground())
            {
                // The restore already happened inside the app, but a focus
                // reading taken while the desktop foreground belongs elsewhere
                // says nothing about it — out-of-process theft is inconclusive.
                await Task.Delay(150, TestContext.Current.CancellationToken);
                continue;
            }

            var focused = FocusedElement();
            if (focused is not null && IsAppOwned(focused) && IsWithinAutomationId(focused, "HomeIndex"))
            {
                CaptureScreenshot("picker-focus-restored.png");
                return;
            }

            if (focused is not null && !IsAppOwned(focused))
            {
                // A stale foreign focus publication can outlive the foreground
                // hand-back by a few UIA events; it is not a restoration verdict.
                await Task.Delay(150, TestContext.Current.CancellationToken);
                continue;
            }

            // The app owns the foreground and the focus element, so this
            // reading is decisive: focus is neither on the trigger nor
            // unreadable — report what it actually landed on.
            if (focused is not null)
            {
                throw new Xunit.Sdk.XunitException(
                    $"dismissing the picker returns keyboard focus to the tile that opened it — focused element: {DescribeFocused()}; foreground: {ForegroundWindowInfo.Describe()}");
            }

            await Task.Delay(150, TestContext.Current.CancellationToken);
        }

        throw new Xunit.Sdk.XunitException(
            $"focus restoration could not be verified — desktop interference owned the foreground through the whole window — last foreground: {ForegroundWindowInfo.Describe()}");
    }

    /// <summary>
    /// Delivers <paramref name="count"/> verified Tab chord presses. A press
    /// only counts when the app held the foreground across the delivery and
    /// the reading; anything else is outside interference and retried. The
    /// verdict itself is never softened: with the app foreground and the
    /// picker open, focus outside the popup is a genuine containment failure.
    /// </summary>
    private async Task PressContainedKeysAsync(bool shift, int count)
    {
        var verified = 0;
        const int attemptBudget = 90;
        for (var attempt = 0; attempt < attemptBudget && verified < count; attempt++)
        {
            AssertAppProcessAlive();
            await EnsurePopupForegroundAsync();

            if (shift)
            {
                WindowsInputInjection.PressChord([VirtualKeyShort.SHIFT], VirtualKeyShort.TAB);
            }
            else
            {
                WindowsInputInjection.PressKey(VirtualKeyShort.TAB);
            }
            await Task.Delay(200, TestContext.Current.CancellationToken);
            AssertAppProcessAlive();

            if (!AppIsForeground())
            {
                Console.WriteLine($"[desktop] theft after {(shift ? "shift+" : string.Empty)}tab — press inconclusive, redelivering (foreground: {ForegroundWindowInfo.Describe()})");
                continue;
            }

            var verdict = await ReadFocusVerdictAsync();
            if (verdict == FocusVerdict.Unknown)
            {
                continue;
            }

            // Focus inside the popup is itself proof that the modal is open.
            // UIA descendant enumeration can transiently miss the whole peer
            // subtree while a virtualized ListView rebuilds it. Only an
            // outside reading needs the independent open-state probe to
            // separate closure-by-interference from a containment escape.
            if (verdict == FocusVerdict.Outside && !PopupStillOpen())
            {
                throw new ExternalInterferenceException("the picker closed mid-exercise — nothing in the containment contract dismisses it");
            }

            verdict.Should().Be(FocusVerdict.Inside,
                "{0}Tab press {1} keeps focus inside the modal picker — focused element: {2}; foreground: {3}",
                shift ? "Shift+" : string.Empty, verified + 1, DescribeFocused(), ForegroundWindowInfo.Describe());
            verified++;
        }

        verified.Should().Be(count,
            "the interference budget was exhausted — the desktop never stayed quiet long enough to deliver {0} verified presses", count);
    }

    /// <summary>
    /// A click on the picker heading is the reactivation gesture: the heading
    /// is not focusable, so the press cannot disturb keyboard focus, while
    /// the physical click still activates the window input-driven.
    /// </summary>
    private async Task EnsurePopupForegroundAsync()
    {
        for (var attempt = 0; attempt < 8; attempt++)
        {
            if (AppIsForeground())
            {
                return;
            }

            Console.WriteLine($"[desktop] foreground lost to {ForegroundWindowInfo.Describe()} — reactivating through the picker heading");
            var heading = fixture.MainWindow
                .FindAllDescendants(fixture.CF.ByName("בחירת פרק"))
                .FirstOrDefault(element => !element.IsOffscreen);
            if (heading is null || !fixture.TryInjectedActivationClick(heading))
            {
                await Task.Delay(200, TestContext.Current.CancellationToken);
                continue;
            }

            await Task.Delay(250, TestContext.Current.CancellationToken);
        }

        AppIsForeground().Should().BeTrue(
            "reactivating the picker window keeps failing — the desktop is too contended for a verdict (last foreground: {0})",
            ForegroundWindowInfo.Describe());
    }

    private async Task<FocusVerdict> ReadFocusVerdictAsync()
    {
        for (var attempt = 0; attempt < 8; attempt++)
        {
            if (!AppIsForeground())
            {
                return FocusVerdict.Unknown;
            }

            try
            {
                var focused = fixture.Automation.FocusedElement();
                if (!AppIsForeground())
                {
                    // The foreground flipped during the read — the element
                    // belongs to whoever won the race and proves nothing.
                    return FocusVerdict.Unknown;
                }

                // UIA focus publication can lag an input-driven foreground
                // change and briefly still name the foreign process's element.
                // XAML focus cannot cross into another process, so that state
                // is inconclusive rather than a containment escape.
                if (focused is null || !IsAppOwned(focused))
                {
                    return FocusVerdict.Unknown;
                }

                return IsWithinAutomationId(focused, "PerekPickerPopup")
                    ? FocusVerdict.Inside
                    : FocusVerdict.Outside;
            }
            catch (Exception exception) when (exception is COMException or TimeoutException)
            {
                // UIA peers can vanish while the virtualized picker tree rebuilds.
                // FlaUI also wraps the transient UIA_TIMEOUT COMException in TimeoutException.
                await Task.Delay(100, TestContext.Current.CancellationToken);
            }
        }

        return FocusVerdict.Unknown;
    }

    private async Task OpenPickerAsync()
    {
        await fixture.OpenHomeAsync();
        fixture.MoveWindowAsideForNativeInput();
        fixture.RaiseWindowInZOrder();
        await fixture.ScrollHomeTileIntoViewAsync("HomeIndex");
        var trigger = await fixture.WaitForElementAsync(window =>
        {
            var candidate = window.FindFirstDescendant(fixture.CF.ByAutomationId("HomeIndex"));
            return candidate is { IsOffscreen: false, IsEnabled: true } && fixture.IsRenderedAtCenter(candidate)
                ? candidate
                : null;
        }, TimeSpan.FromSeconds(30));
        trigger.Should().NotBeNull("the Home index tile opens the perek picker");

        // The physical click is the activation gesture itself: input-driven
        // activation beats the foreground lock that blocks SetForegroundWindow.
        // Coverage by a foreign window is outside interference, so input is
        // withheld while the target is covered. Once delivered, however, the
        // picker either opens or the test fails: retrying the gesture would
        // hide a real activation defect.
        var delivered = false;
        for (var attempt = 0; attempt < 8 && !delivered; attempt++)
        {
            delivered = fixture.TryInjectedActivationClick(trigger!);
            if (!delivered)
            {
                await Task.Delay(250, TestContext.Current.CancellationToken);
            }
        }

        if (!delivered)
        {
            throw new ExternalInterferenceException("the opening click never reached the window — foreign coverage persisted through the retry budget");
        }

        var cancel = await fixture.WaitForVisibleAsync("PerekPickerCancel", TimeSpan.FromSeconds(10));
        cancel.Should().NotBeNull(
            "a physical click on the Home index tile opens the perek picker — focused element: {0}; foreground: {1}",
            DescribeFocused(), ForegroundWindowInfo.Describe());
    }

    /// <summary>
    /// Escape is an input delivery like any other — theft can eat it. The
    /// close is idempotent and Escape with nothing left to peel is a no-op,
    /// so redelivery is safe; a press that demonstrably reached the app
    /// without closing the picker is a genuine dismissal failure.
    /// </summary>
    private async Task ClosePickerWithEscapeAsync()
    {
        for (var attempt = 0; attempt < 6; attempt++)
        {
            AssertAppProcessAlive();
            if (!PopupStillOpen())
            {
                return;
            }

            await EnsurePopupForegroundAsync();
            WindowsInputInjection.PressKey(VirtualKeyShort.ESCAPE);

            var theft = false;
            var deadline = DateTime.UtcNow.AddMilliseconds(1500);
            while (DateTime.UtcNow < deadline)
            {
                if (!PopupStillOpen())
                {
                    return;
                }

                if (!AppIsForeground())
                {
                    theft = true;
                    break;
                }

                await Task.Delay(120, TestContext.Current.CancellationToken);
            }

            theft.Should().BeTrue(
                "Escape demonstrably reached the foregrounded picker yet the popup stayed open — the dismissal contract is broken");
        }

        PopupStillOpen().Should().BeFalse("the picker closes under Escape once delivery succeeds");
    }

    private bool PopupStillOpen()
    {
        // Probe several realized peers: virtualization and layout can clip one
        // actionable control while the modal itself is still open. Hidden
        // copies of the same picker in cached pages remain offscreen, while an
        // open copy always exposes at least one of its list/action peers.
        var condition = new OrCondition(PopupOpenProbeIds.Select(id => fixture.CF.ByAutomationId(id)));
        var elements = fixture.MainWindow.FindAllDescendants(condition);
        return elements.Any(element =>
        {
            try
            {
                return !element.IsOffscreen;
            }
            catch (COMException)
            {
                return false;
            }
        });
    }

    private void AssertAppProcessAlive()
    {
        var process = fixture.TargetAppProcess;
        process.Refresh();
        if (process.HasExited)
        {
            throw new Xunit.Sdk.XunitException(
                $"the BibleOnSite process exited during the popup keyboard exercise (exit code 0x{process.ExitCode:X8}) — a crash is a product failure, not outside desktop interference");
        }
    }

    private string DescribeAppProcessState()
    {
        try
        {
            var process = fixture.TargetAppProcess;
            return process.HasExited
                ? $"exited(code=0x{process.ExitCode:X8})"
                : "running";
        }
        catch (Exception exception) when (exception is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            return $"unreadable({exception.GetType().Name}: {exception.Message})";
        }
    }

    private bool AppIsForeground() => ForegroundWindowInfo.OwnerProcessId() == fixture.App.ProcessId;

    private AutomationElement? FocusInsidePopup()
    {
        var focused = FocusedElement();
        return focused is not null && IsAppOwned(focused) && IsWithinAutomationId(focused, "PerekPickerPopup")
            ? focused
            : null;
    }

    private bool IsAppOwned(AutomationElement element)
    {
        try
        {
            return element.Properties.ProcessId.ValueOrDefault == fixture.App.ProcessId;
        }
        catch (Exception exception) when (HitTestDiagnostics.IsAutomationPropertyFailure(exception))
        {
            return false;
        }
    }

    private string DescribeFocused()
    {
        var focused = FocusedElement();
        if (focused is null)
        {
            return "<none>";
        }

        // The ancestry chain decides whether an unfamiliar peer sits inside
        // the popup or already escaped onto the page behind it. The process
        // id separates a genuine in-app escape from a stale foreign focus
        // publication after desktop interference.
        var processId = SafeRead(() => focused.Properties.ProcessId.ValueOrDefault.ToString()) ?? "?";
        var chain = new List<string>();
        try
        {
            for (AutomationElement? node = focused; node is not null && chain.Count < 9; node = node.Parent)
            {
                var id = SafeAutomationId(node) ?? "?";
                var type = SafeRead(() => node.ControlType.ToString()) ?? "?";
                var name = SafeRead(() => node.Name) ?? string.Empty;
                chain.Add($"{type}#{id}\"{(name.Length > 24 ? name[..24] : name)}\"");
            }
        }
        catch (COMException)
        {
            chain.Add("<broken peer>");
        }

        return $"pid={processId} " + string.Join(" <- ", chain);
    }

    private static string? SafeRead(Func<string> read)
    {
        try
        {
            return read();
        }
        catch (COMException)
        {
            return null;
        }
        catch (TimeoutException)
        {
            return null;
        }
        catch (FlaUI.Core.Exceptions.PropertyNotSupportedException)
        {
            return null;
        }
    }

    private void CaptureScreenshot(string name)
    {
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);
        using var capture = Capture.Element(fixture.MainWindow);
        capture.ToFile(Path.Join(artifacts, name));
    }

    private AutomationElement? FocusedElement()
    {
        try
        {
            return fixture.Automation.FocusedElement();
        }
        catch (COMException)
        {
            // A disappearing peer is an inconclusive focus read, not a verdict.
            return null;
        }
        catch (TimeoutException)
        {
            // FlaUI wraps the transient UIA_TIMEOUT COMException in TimeoutException.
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
        catch (COMException)
        {
            // A peer can vanish mid-walk while the tree mutates.
            return false;
        }

        return false;
    }

    private static string? SafeAutomationId(AutomationElement element)
    {
        try
        {
            return element.AutomationId;
        }
        catch (FlaUI.Core.Exceptions.PropertyNotSupportedException)
        {
            // Native WinUI panes without an explicit id do not support the property.
            return null;
        }
        catch (COMException)
        {
            return null;
        }
    }
}
