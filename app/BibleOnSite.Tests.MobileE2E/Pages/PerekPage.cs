using System.Drawing;
using System.Text;
using System.Text.RegularExpressions;
using BibleOnSite.Tests.MobileE2E.Platforms;
using OpenQA.Selenium;
using OpenQA.Selenium.Appium;
using OpenQA.Selenium.Interactions;
using Xunit;

namespace BibleOnSite.Tests.MobileE2E.Pages;

public sealed class PerekPage(AppiumDriver driver, MobilePlatformAdapter platform, TimeProvider? clock = null)
{
    private DateTime UtcNow => (clock ?? TimeProvider.System).GetUtcNow().UtcDateTime;

    public void WaitForStartup() => WaitForStartup(TimeSpan.FromSeconds(45));

    public void WaitForHome(TimeSpan timeout) => WaitFor("HomeDailyPerek", element => element.Enabled, timeout);

    public void WaitForStartup(TimeSpan remaining)
    {
        var deadline = UtcNow.Add(remaining);
        Tap("HomeDailyPerek", _ => true, remaining);
        WaitForReaderStartup(deadline);
    }

    internal void OpenDailyPerekFromHome()
    {
        const string tileId = "HomeDailyPerek";
        ScrollToVisible(tileId);
        if (driver is not IosSnapshotDriver)
        {
            WaitForStartup();
            return;
        }

        // On return from the parasha the Home scroll position is retained.
        // WDA marks a partially exposed card hittable even when its center
        // would tap the fixed header. Recheck the settled center after a drag.
        var deadline = UtcNow.AddSeconds(45);
        var surface = platform.AutomationId("HomeScrollView");
        var tile = platform.AutomationId(tileId);
        const int maxCorrections = 3;
        for (var attempt = 0; attempt <= maxCorrections && UtcNow < deadline; attempt++)
        {
            var viewport = WaitForVisibleMatch(surface, _ => true, deadline - UtcNow).Frame;
            var target = WaitForVisibleMatch(tile, platform.CanTap, deadline - UtcNow, requireStableFrame: true).Frame;
            var centerY = target.Top + target.Height / 2;
            if (viewport.Contains(target.Left + target.Width / 2, centerY))
            {
                OpenIosStartupReader(target, deadline);
                return;
            }
            if (UtcNow >= deadline || attempt == maxCorrections) { break; }
            if (centerY < viewport.Top) { platform.ScrollPageUp(driver); }
            else { platform.ScrollPageDown(driver); }
        }
        throw new WebDriverTimeoutException("The daily chapter tap point stayed outside the Home scroll view.");
    }

    internal Rectangle? WaitForIosHomeTapTarget(DateTime deadline, TimeSpan probeWindow)
    {
        var locator = platform.AutomationId("HomeDailyPerek");
        var home = WaitForVisibleMatch(locator, element => element.Enabled, deadline - UtcNow);
        var remaining = RemainingIosStartupTime(deadline);
        try
        {
            // Probe the live channel on the snapshot that already established
            // visibility. Re-query only if that observation becomes invalid.
            return WaitForVisibleMatch(locator, platform.CanTap,
                probeWindow < remaining ? probeWindow : remaining, home).Frame;
        }
        catch (WebDriverException exception) when (!DeviceSessionDeath.Matches(exception)
            && !DeviceTransportLoss.Matches(exception))
        {
            return null;
        }
    }

    internal void OpenIosStartupReader(Rectangle homeFrame, DateTime deadline)
    {
        _ = RemainingIosStartupTime(deadline);
        driver.PerformActions([IosPlatformAdapter.CreateTapSequence(homeFrame.Location, homeFrame.Size)]);
        WaitForReaderStartup(deadline);
    }

    private void WaitForReaderStartup(DateTime deadline) =>
        WaitFor("PerekSource", element => !string.IsNullOrWhiteSpace(element.Text), deadline - UtcNow);

    private TimeSpan RemainingIosStartupTime(DateTime deadline)
    {
        var remaining = deadline - UtcNow;
        return remaining > TimeSpan.Zero ? remaining
            : throw new WebDriverTimeoutException("The iOS startup deadline elapsed before opening the reader.");
    }

    public void ReturnHome() => TapReaderControl("TopBarHomeButton");

    public void OpenReaderSearch()
    {
        TapReaderControl("PerekSource", "PerekSearchInput");
    }

    public void OpenReaderPreferences()
    {
        TapReaderControl("ReaderMenuButton");
        Tap("ReaderPreferences");
    }

    public void ScrollReaderToStart()
    {
        const string scrollToStart = "ReaderScrollToStart";
        TapReaderControl("ReaderMenuButton", scrollToStart);
        Tap(scrollToStart);
    }

    // Only a nonempty, fully readable set of other chapters proves the
    // previous position was abandoned. Android recycles rows during a flick.
    public void ScrollPickerAwayFrom(string chapter, Action flick)
    {
        var deadline = UtcNow.AddSeconds(20);
        flick();
        while (UtcNow < deadline)
        {
            bool? present = null;
            try
            {
                var rows = RenderedElements("PickerPerekItem", deadline);
                if (rows.Count > 0 && rows.All(row => row.Text.Length > 0))
                {
                    present = rows.Any(row => row.Text == chapter);
                }
            }
            catch (StaleElementReferenceException)
            {
                // Discard this entire partial read. Never retry a failed gesture.
            }
            catch (WebDriverTimeoutException exception) when (!DeviceSessionDeath.Matches(exception))
            {
                // Retry transient observation timeouts within this deadline without re-flicking.
            }
            if (present == false)
            {
                return;
            }
            if (present == true)
            {
                flick();
            }
            else
            {
                Thread.Sleep(200);
            }
        }
        throw new WebDriverTimeoutException($"No complete picker snapshot showed '{chapter}' scrolled away.");
    }

    public void OpenPerekPicker()
    {
        const string picker = "PerekPickerPopup";
        TapReaderControl("TextButton", picker);
        WaitFor(picker);
    }

    public void SelectPerek(string group, string sefer, string perek)
    {
        OpenPerekPicker();
        Tap("PickerGroupItem", element => element.Text == group);
        Tap("PickerSeferItem", element => element.Text == sefer);
        Tap("PickerPerekItem", element => element.Text == perek);
        Tap("PerekPickerConfirm");
        WaitForHidden("PerekPickerPopup");
        WaitFor("PerekSource", element => element.Text == $"{sefer} {perek}");
    }

    public void SwipeToAdjacentPerek(bool next)
    {
        var window = DriverTelemetry.WindowSize(driver);
        var left = window.Width / 5;
        var right = window.Width * 4 / 5;
        var middle = window.Height / 2;
        Drag(next ? left : right, middle, next ? right : left, middle);
    }

    public void TapReaderControl(string automationId) => TapReaderControl(automationId, null);

    private void TapReaderControl(string automationId, string? openedAutomationId)
    {
        var controlLocator = platform.AutomationId(automationId);
        var openedLocator = openedAutomationId is null ? null : platform.AutomationId(openedAutomationId);
        var quickTap = TimeSpan.FromSeconds(2);
        var deadline = UtcNow.Add(quickTap);
        try
        {
            TapControl(quickTap);
            if (openedLocator is not null)
            {
                WaitFor(openedLocator, _ => true, deadline - UtcNow);
            }
        }
        catch (WebDriverTimeoutException exception) when (!DeviceSessionDeath.Matches(exception))
        {
            // A successful tap may take another native frame to replace the toolbar.
            if (openedLocator is not null && FindVisible(openedLocator).Any()) { return; }
            RevealReaderControls();
            TapControl(TimeSpan.FromSeconds(5), openedLocator);
        }

        void TapControl(TimeSpan timeout, By? recoveryDestination = null)
        {
            if (openedLocator is not null && driver is IosSnapshotDriver)
            {
                // Keep the iOS tap to a single fresh control snapshot. A second
                // destination query can spend the entire tap window as chrome hides.
                var frame = WaitForVisibleMatch(controlLocator, element => element.Enabled, timeout).Frame;
                driver.PerformActions([IosPlatformAdapter.CreateTapSequence(frame.Location, frame.Size)]);
                return;
            }

            Tap(controlLocator, _ => true, timeout, recoveryDestination);
        }
    }

    public void RevealReaderControls()
    {
        var window = DriverTelemetry.WindowSize(driver);
        Drag(window.Width / 2, window.Height / 2, window.Width / 2, window.Height * 44 / 100);
    }

    internal void Drag(int startX, int startY, int endX, int endY)
    {
        var finger = new PointerInputDevice(PointerKind.Touch, "reader-drag");
        var gesture = new ActionSequence(finger, 0);
        gesture.AddAction(finger.CreatePointerMove(CoordinateOrigin.Viewport, startX, startY, TimeSpan.Zero));
        gesture.AddAction(finger.CreatePointerDown(MouseButton.Left));
        gesture.AddAction(finger.CreatePointerMove(CoordinateOrigin.Viewport, endX, endY, TimeSpan.FromMilliseconds(600)));
        gesture.AddAction(finger.CreatePointerUp(MouseButton.Left));
        driver.PerformActions([gesture]);
    }

    public AppiumElement WaitFor(string automationId) => WaitFor(automationId, _ => true);

    public AppiumElement WaitFor(string automationId, Func<AppiumElement, bool> condition) =>
        WaitFor(platform.AutomationId(automationId), condition);

    public AppiumElement WaitFor(string automationId, Func<AppiumElement, bool> condition, TimeSpan timeout) =>
        WaitFor(platform.AutomationId(automationId), condition, timeout);

    public AppiumElement WaitFor(By locator) => WaitFor(locator, _ => true);

    public AppiumElement WaitFor(By locator, Func<AppiumElement, bool> condition) =>
        WaitFor(locator, condition, TimeSpan.FromSeconds(45));

    private AppiumElement WaitFor(By locator, Func<AppiumElement, bool> condition, TimeSpan timeout) =>
        WaitForVisibleMatch(locator, condition, timeout).Element;

    private VisibleMatch WaitForVisibleMatch(By locator, Func<AppiumElement, bool> condition, TimeSpan timeout,
        VisibleMatch? initial = null, By? openedLocator = null, bool requireStableFrame = false)
    {
        if (timeout < TimeSpan.Zero)
        {
            throw new WebDriverTimeoutException($"The deadline to find a visible element matching {locator} " +
                $"elapsed {timeout.Negate().TotalSeconds:0.###} seconds before the wait began.");
        }
        var deadline = UtcNow.Add(timeout);
        while (UtcNow < deadline)
        {
            try
            {
                if (FindOpenedDestination() is { } alreadyOpen)
                {
                    return alreadyOpen;
                }
                if (openedLocator is not null && UtcNow >= deadline)
                {
                    break;
                }

                VisibleMatch? element;
                if (initial is { } observation)
                {
                    initial = null;
                    element = condition(observation.ConditionElement) ? observation : null;
                }
                else
                {
                    element = FindVisible(locator, condition).FirstOrDefault();
                }
                if (element != null && requireStableFrame)
                {
                    element = ObserveStableFrame(locator, condition, deadline, element);
                }
                if (element != null)
                {
                    if (openedLocator is null)
                    {
                        return element;
                    }
                    // A slow control lookup may have started before the destination appeared.
                    if (UtcNow < deadline && FindOpenedDestination() is { } openedDuringLookup)
                    {
                        return openedDuringLookup;
                    }
                    if (UtcNow < deadline)
                    {
                        return element;
                    }
                }
            }
            catch (StaleElementReferenceException)
            {
                // The carousel can replace its native views between lookup and inspection.
            }
            catch (WebDriverTimeoutException exception) when (!DeviceSessionDeath.Matches(exception))
            {
                // An observation timeout can retry within this deadline.
                // Appium's session-ending proxy timeout must reach recovery.
            }
            Thread.Sleep(200);
        }
        throw new WebDriverTimeoutException($"No visible element matching {locator} met the condition within {timeout.TotalSeconds} seconds.");

        VisibleMatch? FindOpenedDestination() =>
            openedLocator is not null && FindVisible(openedLocator).FirstOrDefault() is { } destination
                ? destination with { DestinationAlreadyOpen = true }
                : null;
    }

    public string Source => WaitForText("PerekSource");
    public string FirstPasuk => WaitForText("PasukText");

    // WDA can keep a displayed row behind the floating title after a drag.
    // Use the current title frame because scrolling can also hide the toolbar.
    internal string? FirstPasukBelowToolbar()
    {
        if (driver is not IosSnapshotDriver)
        {
            return FirstPasuk;
        }
        var toolbarBottom = FindVisible(platform.AutomationId("PerekSource")).FirstOrDefault()?.Frame.Bottom ?? 0;
        return FindVisible(platform.AutomationId("PasukText"))
            .Where(row => row.Frame.Bottom > toolbarBottom)
            .MinBy(row => row.Frame.Top)?.ConditionElement.Text;
    }

    private string WaitForText(string automationId)
    {
        string text = string.Empty;
        // Capture the accepted observation. Reading the returned live element
        // again can race collection recycling after a scroll on iOS.
        WaitFor(automationId, element =>
        {
            text = element.Text;
            return !string.IsNullOrWhiteSpace(text);
        });
        return text;
    }

    /// <summary>
    /// Waits until no element matching the automation id is displayed with its
    /// center inside the viewport. Dismissed flyout content leaves the
    /// accessibility tree entirely on iOS, but a closing animation or a stale
    /// snapshot can keep a copy around briefly.
    /// </summary>
    public void WaitForHidden(string automationId) =>
        WaitForHidden(automationId, TimeSpan.FromSeconds(30));

    /// <inheritdoc cref="WaitForHidden(string)"/>
    public void WaitForHidden(string automationId, TimeSpan timeout)
    {
        var locator = platform.AutomationId(automationId);
        var deadline = DateTime.UtcNow.Add(timeout);
        while (DateTime.UtcNow < deadline)
        {
            try
            {
                var visible = FindVisible(locator).Any();
                if (!visible)
                {
                    return;
                }
            }
            catch (StaleElementReferenceException)
            {
                // The carousel can replace its native views between lookup and inspection.
            }
            catch (WebDriverTimeoutException exception) when (!DeviceSessionDeath.Matches(exception))
            {
                // Only observation timeouts retry; dead sessions escape.
            }
            Thread.Sleep(200);
        }
        throw new WebDriverTimeoutException($"Element matching {locator} stayed visible for {timeout.TotalSeconds} seconds.");
    }

    /// <summary>
    /// Returns the element's frame once two consecutive snapshots agree. A
    /// rotation or a carousel re-snap moves the frame over several layout
    /// passes; measuring during the transition races the assertion.
    /// </summary>
    public (Point Location, Size Size) WaitForStableFrame(string automationId) =>
        WaitForStableFrame(automationId, _ => true);

    /// <inheritdoc cref="WaitForStableFrame(string)"/>
    /// <param name="condition">The accepted candidate's own poll supplies the
    /// frame — on iOS it is the lookup's snapshot, so no live rect request
    /// follows the wait and a recycled view cannot stale the read.</param>
    public (Point Location, Size Size) WaitForStableFrame(string automationId, Func<AppiumElement, bool> condition)
    {
        var locator = platform.AutomationId(automationId);
        var timeout = TimeSpan.FromSeconds(45);
        var match = ObserveStableFrame(locator, condition, UtcNow.Add(timeout));
        if (match is null)
        {
            throw new WebDriverTimeoutException($"The frame of {locator} did not stabilize within {timeout.TotalSeconds} seconds.");
        }
        return (match.Frame.Location, match.Frame.Size);
    }

    private VisibleMatch? ObserveStableFrame(By locator, Func<AppiumElement, bool>? condition, DateTime deadline,
        VisibleMatch? initial = null)
    {
        var frame = initial?.Frame;
        var delay = TimeSpan.FromMilliseconds(250);
        var nextPoll = initial is null ? UtcNow : UtcNow + delay;
        while (UtcNow < deadline)
        {
            var remainingUntilPoll = nextPoll - UtcNow;
            if (remainingUntilPoll > TimeSpan.Zero)
            {
                if (nextPoll >= deadline) { break; }
                Thread.Sleep(remainingUntilPoll);
            }
            try
            {
                var match = FindVisible(locator, condition).FirstOrDefault();
                if (match != null && match.Frame == frame)
                {
                    return match;
                }
                if (match is null && initial != null) { return null; }
                frame = match?.Frame;
            }
            catch (StaleElementReferenceException)
            {
                // The carousel can replace its native views between lookup and inspection.
                frame = null;
            }
            catch (WebDriverTimeoutException exception) when (!DeviceSessionDeath.Matches(exception))
            {
                // A straggler lookup retries within the budget.
                frame = null;
            }
            nextPoll = UtcNow + delay;
        }
        return null;
    }

    public void Tap(string automationId) => Tap(automationId, _ => true);

    public void Tap(string automationId, Func<AppiumElement, bool> condition) =>
        Tap(automationId, condition, TimeSpan.FromSeconds(45));

    // Home's native scroll view can still be moving after a drag; a tap during
    // that motion only stops the scroll, so Home tile taps wait for a settled frame.
    public void Tap(string automationId, Func<AppiumElement, bool> condition, TimeSpan timeout) =>
        Tap(platform.AutomationId(automationId), element => condition(element) && platform.CanTap(element), timeout,
            requireStableFrame: automationId.StartsWith("Home", StringComparison.Ordinal));

    public void DismissPerushimSheet() => DismissPerushimSheet(TimeSpan.FromSeconds(5));

    internal void DismissPerushimSheet(TimeSpan hiddenTimeout)
    {
        By[] markers =
        [
            platform.AutomationId("PerushimContentViewport"),
            platform.AutomationId("PerushCheckBox"),
            platform.AutomationId("PerushimEmptyState")
        ];
        var deadline = DateTime.UtcNow.AddSeconds(45);
        // Let a closing sheet finish its animation before choosing a
        // dismissal action, since another tap could leave the reader.
        // Transient lookup failures can use the rest of the observation window.
        var initialTimeout = RemainingTime(hiddenTimeout);
        var settleTime = TimeSpan.FromMilliseconds(Math.Min(350, initialTimeout.TotalMilliseconds));
        if (WaitForDetached(markers, initialTimeout, settleTime))
        {
            return;
        }
        // On iOS the sheet covers the dock. The reader's Back button
        // dismisses the active sheet before navigating away.
        var dismissButton = platform is IosPlatformAdapter ? "TopBarBackButton" : "PerushimChevronButton";
        for (var taps = 0; taps < 3 && DateTime.UtcNow < deadline; taps++)
        {
            Tap(dismissButton, _ => true, RemainingTime(TimeSpan.FromSeconds(10)));
            var timeout = RemainingTime(hiddenTimeout);
            if (WaitForDetached(markers, timeout, timeout))
            {
                return;
            }
        }
        throw new WebDriverTimeoutException("The perushim sheet remained attached after dismissal.");

        TimeSpan RemainingTime(TimeSpan maximum)
        {
            var remaining = deadline - DateTime.UtcNow;
            return remaining < maximum ? remaining : maximum;
        }
    }

    private bool WaitForDetached(IReadOnlyList<By> locators, TimeSpan timeout, TimeSpan settleTime)
    {
        if (timeout <= TimeSpan.Zero)
        {
            return false;
        }
        var start = DateTime.UtcNow;
        var deadline = start.Add(timeout);
        var settledAt = start.Add(settleTime);
        Exception? observationError = null;
        while (true)
        {
            try
            {
                if (!locators.Any(IsPresent))
                {
                    return true;
                }
                if (DateTime.UtcNow >= settledAt)
                {
                    return false;
                }
                observationError = null;
            }
            catch (StaleElementReferenceException exception)
            {
                observationError = exception;
            }
            catch (WebDriverTimeoutException exception) when (!DeviceSessionDeath.Matches(exception))
            {
                observationError = exception;
            }
            var remaining = deadline - DateTime.UtcNow;
            if (remaining <= TimeSpan.Zero)
            {
                break;
            }
            Thread.Sleep(TimeSpan.FromMilliseconds(Math.Min(200, remaining.TotalMilliseconds)));
        }
        if (observationError != null)
        {
            // An inconclusive poll cannot authorize another toggle.
            throw new InvalidOperationException("Could not verify that the perushim sheet was dismissed.", observationError);
        }
        return false;
    }

    public void Tap(By locator) => Tap(locator, platform.CanTap, TimeSpan.FromSeconds(45));

    private void Tap(By locator, Func<AppiumElement, bool> condition, TimeSpan timeout, By? openedLocator = null,
        bool requireStableFrame = false)
    {
        // platform.Tap reads the live frame for the gesture, so a view
        // recycled between the accepting poll and that read resolves again
        // — inside this one budget, never a fresh wait per attempt (#3421).
        var deadline = UtcNow.Add(timeout);
        for (var attempt = 0; attempt < 3; attempt++)
        {
            var remaining = deadline - UtcNow;
            try
            {
                var match = WaitForVisibleMatch(locator, condition,
                    remaining > TimeSpan.Zero ? remaining : TimeSpan.Zero, openedLocator: openedLocator,
                    requireStableFrame: requireStableFrame);
                if (!match.DestinationAlreadyOpen)
                {
                    platform.Tap(driver, match.Element);
                }
                return;
            }
            catch (StaleElementReferenceException) when (attempt < 2 && remaining > TimeSpan.Zero)
            {
                // The collection is mid-recycle; the next lookup sees a fresh tree.
            }
        }
    }

    /// <summary>
    /// Captures a live property inside the wait's own poll — the same pattern
    /// WaitForText uses for text. Reading the returned element after the wait
    /// races view recycling on iOS; the poll already retries staleness, and on
    /// iOS its snapshot answers text/enabled/displayed/rect without another
    /// device round-trip.
    /// </summary>
    public T WaitForObservation<T>(string automationId, Func<AppiumElement, T> observe) =>
        WaitForObservation(automationId, observe, TimeSpan.FromSeconds(45));

    /// <inheritdoc cref="WaitForObservation{T}(string, Func{AppiumElement, T})"/>
    public T WaitForObservation<T>(string automationId, Func<AppiumElement, T> observe, TimeSpan timeout)
    {
        T observed = default!;
        WaitFor(automationId, element =>
        {
            observed = observe(element);
            return true;
        }, timeout);
        return observed;
    }

    /// <summary>
    /// Waits until an element matching the automation id exists in the
    /// accessibility tree, wherever it sits relative to the viewport. An
    /// element taller than the viewport can never satisfy a center-in-viewport
    /// wait even when its top edge is on screen, and displayed-only lookups
    /// report it not visible for the same reason (#3735).
    /// </summary>
    public void WaitForPresent(string automationId) =>
        WaitForPresent(automationId, TimeSpan.FromSeconds(45));

    /// <inheritdoc cref="WaitForPresent(string)"/>
    public void WaitForPresent(string automationId, TimeSpan timeout)
    {
        var locator = platform.AutomationId(automationId);
        var deadline = DateTime.UtcNow.Add(timeout);
        while (DateTime.UtcNow < deadline)
        {
            try
            {
                if (IsPresent(locator))
                {
                    return;
                }
            }
            catch (StaleElementReferenceException)
            {
                // A snapshot can reference a node the page just recycled.
            }
            catch (WebDriverTimeoutException exception) when (!DeviceSessionDeath.Matches(exception))
            {
                // An observation timeout can retry within this deadline.
            }
            Thread.Sleep(200);
        }
        throw new WebDriverTimeoutException($"No element matching {locator} appeared in the accessibility tree within {timeout.TotalSeconds} seconds.");
    }

    private bool IsPresent(By locator) => driver is IosSnapshotDriver snapshots
        ? snapshots.FindSnapshots(locator).Count != 0
        : driver.FindElements(locator).Count != 0;

    /// <summary>
    /// Scrolls the page's own scroll surface until the element's center is
    /// inside the viewport. Deep settings sections (e.g. הסתר שם השם under
    /// תצוגה preferences) never render on a short viewport, so a plain WaitFor
    /// cannot reach them.
    /// </summary>
    public AppiumElement ScrollToVisible(string automationId)
    {
        var locator = platform.AutomationId(automationId);
        var deadline = UtcNow.AddSeconds(45);
        var seekDirection = new ScrollSeekDirection();
        bool Sweep() => seekDirection.Next(ScrollSurfaceSignature(driver.PageSource));
        var nativeSeek = true;
        for (var attempt = 0; attempt < 12 && UtcNow < deadline; attempt++)
        {
            try
            {
                var visible = FindVisible(locator, null, out var singleTarget).FirstOrDefault();
                if (visible != null)
                {
                    return visible.Element;
                }
                if (nativeSeek)
                {
                    nativeSeek = false;
                    if (platform.TryScrollToVisible(driver, automationId))
                    {
                        continue;
                    }
                }
                if (platform is IosPlatformAdapter)
                {
                    // A fixed header can hide a tile entirely inside the screen.
                    // Aim and drag against the same fresh scroll viewport.
                    var viewport = IosPlatformAdapter.ScrollViewport(driver);
                    var down = singleTarget is { } target && OffscreenTargetDirection(target, viewport) is bool aim
                        ? seekDirection.Aim(aim)
                        : Sweep();
                    IosPlatformAdapter.ScrollPage(driver, down, viewport);
                }
                else if (Sweep())
                {
                    platform.ScrollPageDown(driver);
                }
                else
                {
                    platform.ScrollPageUp(driver);
                }
            }
            catch (StaleElementReferenceException)
            {
                // A snapshot can reference a node the page just recycled.
            }
            catch (WebDriverTimeoutException exception) when (!DeviceSessionDeath.Matches(exception))
            {
                // An observation timeout can retry within this deadline.
            }
        }
        var found = FindVisible(locator).FirstOrDefault();
        if (found != null)
        {
            return found.Element;
        }
        throw new WebDriverTimeoutException($"Scrolling the page never revealed a visible element matching {locator} within 45 seconds.");
    }

    // A single scroll step can carry the target across the viewport — the
    // injected drag releases with fling inertia — and a fully offscreen node
    // is absent from the source tree, so a downward-only seek never recovers
    // an overshot element (#3746's merge-queue ejection). A scroll that
    // leaves the page untouched reached its edge, so the sweep reverses
    // there. The comparison cannot use the raw source: an edge bounce or a
    // mid-gesture read shifts geometry, so the signature is the ordered
    // resource-id/text sequence — identical while parked at an edge however
    // the bounds jitter, different as soon as a scroll moved real content
    // (run 46019602214 parked downward forever on unequal raw sources).
    // Android's overscroll stretch can also alternate which edge row is
    // attached to the tree, so consecutive signatures still differ while the
    // scroll position cycles at the edge (run 46579946122). Treat any repeat
    // of a signature seen since the last turn as no net progress and reverse.
    // Real scrolling through these finite settings surfaces does not return
    // to an earlier visible-node sequence. Android identifies nodes by
    // resource-id/text, iOS by type/name/label.
    internal static string ScrollSurfaceSignature(string surface)
    {
        var signature = new StringBuilder(surface.Length / 8);
        foreach (Match match in SurfaceNodePattern.Matches(surface))
        {
            signature.Append(match.Groups[1].Value).Append('|');
        }
        return signature.ToString();
    }

    private static readonly Regex SurfaceNodePattern =
        new("(?:resource-id|text|type|name|label)=\"([^\"]*)\"", RegexOptions.Compiled);

    /// <summary>
    /// A long commentary hit can land several screens below its heading. Scroll
    /// back to verify the selected commentary before testing reader history.
    /// </summary>
    public AppiumElement ScrollBackTo(string automationId, string text)
    {
        var locator = platform.AutomationIdWithText(automationId, text);
        Func<AppiumElement, bool> condition = element => element.Text == text;
        var deadline = DateTime.UtcNow.AddSeconds(45);
        AppiumElement? reader = null;
        Rectangle? lastHeading = null;
        for (var attempt = 0; attempt < 20 && DateTime.UtcNow < deadline; attempt++)
        {
            try
            {
                var window = DriverTelemetry.WindowSize(driver);
                var remaining = deadline - DateTime.UtcNow;
                if (remaining <= TimeSpan.Zero) { break; }
                reader ??= WaitFor("PasukimCollection", element => element.Size.Width >= window.Width / 2, remaining);
                NativeElementMatch? target = null;
                if (driver is IosSnapshotDriver snapshots)
                {
                    target = snapshots.FindSnapshots(locator).FirstOrDefault(match =>
                        match.Snapshot.Width > 0 && match.Snapshot.Height > 0
                        && match.Snapshot.X + match.Snapshot.Width / 2 >= 0
                        && match.Snapshot.X + match.Snapshot.Width / 2 < window.Width
                        && condition(match.ConditionElement));
                    lastHeading = target is null ? null : new Rectangle(
                        Convert.ToInt32(target.Snapshot.X), Convert.ToInt32(target.Snapshot.Y),
                        Convert.ToInt32(target.Snapshot.Width), Convert.ToInt32(target.Snapshot.Height));
                }
                else
                {
                    var visible = FindVisible(locator, condition).FirstOrDefault();
                    if (visible != null) { return visible.Element; }
                }
                // Keep the container handle, but read its live frame for every
                // gesture. The heading snapshot only plans direction/distance.
                var frame = MobilePlatformAdapter.ReadFrame(reader);
                var bounds = new Rectangle(frame.Location, frame.Size);
                var viewport = Rectangle.Intersect(bounds, new Rectangle(Point.Empty, window));
                if (target != null && target.Snapshot.IsVisibleIn(window) && lastHeading is { } heading
                    && viewport.Contains(heading.X + heading.Width / 2, heading.Y + heading.Height / 2))
                {
                    return target.Element;
                }
                driver.PerformActions([ReaderScrollActions.ReturnToHeading(bounds, window, lastHeading)]);
            }
            catch (StaleElementReferenceException)
            {
                reader = null;
            }
            catch (WebDriverTimeoutException exception) when (!DeviceSessionDeath.Matches(exception))
            {
                // A straggler command during scroll churn retries the whole
                // iteration instead of ending the return budget early.
            }
        }
        throw new WebDriverTimeoutException($"The selected heading {automationId} was not found within the reader's 45-second return budget; last frame: {lastHeading}.");
    }

    public void AssertBottomNavigationLayout()
    {
        var window = DriverTelemetry.WindowSize(driver);
        var commentary = WaitForStableFrame("PerushimChevronButton", element => element.Enabled);
        var articles = WaitForStableFrame("ArticlesButton", element => element.Enabled);
        var reading = WaitForStableFrame("ReadingTabButton", element => element.Enabled);
        var picker = WaitForStableFrame("TextButton", element => element.Enabled);
        foreach (var (location, size) in new[] { commentary, articles, reading, picker })
        {
            Assert.True(size.Width >= platform.Layout.MinimumButtonExtent);
            Assert.True(size.Height >= platform.Layout.MinimumButtonExtent);
            Assert.True(HasVisibleCenter(location, size, window), "The control's tap target must be inside the viewport.");
            Assert.InRange(location.X, 0, window.Width - size.Width);
            Assert.InRange(location.Y, 0, window.Height - size.Height);
        }
        Assert.InRange(commentary.Size.Width - commentary.Size.Height, -2, 2);
        Assert.InRange(picker.Size.Width - picker.Size.Height, -2, 2);
        Assert.InRange(commentary.Size.Width - picker.Size.Width, -2, 2);
        Assert.True(commentary.Location.X + commentary.Size.Width <= articles.Location.X
            && articles.Location.X + articles.Size.Width <= reading.Location.X
            && reading.Location.X + reading.Size.Width <= picker.Location.X,
            "The dock actions have separate tap targets in RTL order.");
        // The central surface is 1.75 squares wide, including its inner border and padding.
        var tabSpan = reading.Location.X + reading.Size.Width - articles.Location.X;
        Assert.InRange(tabSpan / (double)picker.Size.Width, 1.6, 1.72);
    }

    // Every element read is a WDA round-trip on iOS; hundreds of displayed/
    // text/rect/label calls ran about five minutes inside a shard's 15-minute
    // wall clock. The snapshot driver carries text, visibility and frames for
    // every match in a single lookup response, and there a labeled cell's text
    // is its accessibility description. Share that single-scan read so tests
    // never fall back to per-element property queries on the live elements.
    public IReadOnlyList<(AppiumElement Element, string Text, (System.Drawing.Point Location, System.Drawing.Size Size) Frame)>
        RenderedElements(string automationId) =>
        RenderedElements(automationId, element => element.Text);

    /// <inheritdoc cref="RenderedElements(string)"/>
    public IReadOnlyList<(AppiumElement Element, string Text, (System.Drawing.Point Location, System.Drawing.Size Size) Frame)>
        RenderedElements(string automationId, DateTime deadline) =>
        RenderedElements(platform.AutomationId(automationId), element => element.Text, deadline);

    public (AppiumElement Element, (Point Location, Size Size) Frame)? FirstVisibleElement(
        string automationId, Func<AppiumElement, bool> condition)
    {
        var match = FindVisible(platform.AutomationId(automationId), condition).FirstOrDefault();
        return match is null ? null : (match.Element, (match.Frame.Location, match.Frame.Size));
    }

    /// <summary>
    /// Same single-scan read as <see cref="RenderedElements(string)"/>, but
    /// callers choose how the Android fallback extracts text (the snapshot
    /// path on iOS always carries the announced label).
    /// </summary>
    public IReadOnlyList<(AppiumElement Element, string Text, (System.Drawing.Point Location, System.Drawing.Size Size) Frame)>
        RenderedElements(string automationId, Func<AppiumElement, string> text) =>
        RenderedElements(platform.AutomationId(automationId), text);

    /// <inheritdoc cref="RenderedElements(string)"/>
    public IReadOnlyList<(AppiumElement Element, string Text, (System.Drawing.Point Location, System.Drawing.Size Size) Frame)>
        RenderedElements(By locator) =>
        RenderedElements(locator, element => element.Text);

    /// <inheritdoc cref="RenderedElements(string, Func{AppiumElement, string})"/>
    public IReadOnlyList<(AppiumElement Element, string Text, (System.Drawing.Point Location, System.Drawing.Size Size) Frame)>
        RenderedElements(By locator, Func<AppiumElement, string> text) =>
        RenderedElements(locator, text, null);

    private IReadOnlyList<(AppiumElement Element, string Text, (System.Drawing.Point Location, System.Drawing.Size Size) Frame)>
        RenderedElements(By locator, Func<AppiumElement, string> text, DateTime? deadline)
    {
        if (driver is IosSnapshotDriver snapshots)
        {
            return snapshots.FindSnapshots(locator)
                .Where(match => match.Snapshot.Displayed)
                .Select(match => (match.Element, match.Snapshot.Text.Trim(),
                    (new System.Drawing.Point(Convert.ToInt32(match.Snapshot.X),
                        Convert.ToInt32(match.Snapshot.Y)),
                     new System.Drawing.Size(Convert.ToInt32(match.Snapshot.Width),
                        Convert.ToInt32(match.Snapshot.Height)))))
                .ToArray();
        }
        const int maxAttempts = 3;
        for (var attempt = 1; attempt < maxAttempts; attempt++)
        {
            try
            {
                return ReadRenderedElements();
            }
            catch (StaleElementReferenceException) when (deadline is null || UtcNow < deadline.Value)
            {
                // Android RecyclerView rows can recycle between FindElements and
                // per-element attribute reads; discard the torn snapshot and re-read
                // while the caller's deadline still has budget.
            }
        }
        return ReadRenderedElements();

        (AppiumElement Element, string Text, (Point Location, Size Size) Frame)[] ReadRenderedElements() =>
            driver!.FindElements(locator)
                .Where(element => element.Displayed)
                .Select(element => (element, text(element).Trim(),
                    MobilePlatformAdapter.ReadFrame(element)))
                .ToArray();
    }

    /// <summary>
    /// The announced label/description of the first visible match, captured
    /// inside the poll's snapshot — unlike <c>WaitFor(...).Text</c> or a later
    /// GetAttribute call, this costs no extra device round-trip on iOS.
    /// </summary>
    public string WaitForSpoken(string automationId) =>
        WaitForSpoken(automationId, _ => true);

    /// <inheritdoc cref="WaitForSpoken(string)"/>
    public string WaitForSpoken(string automationId, Func<string, bool> accept) =>
        WaitForSpoken(automationId, accept, TimeSpan.FromSeconds(45));

    private string WaitForSpoken(string automationId, Func<string, bool> accept, TimeSpan timeout)
    {
        var locator = platform.AutomationId(automationId);
        var deadline = DateTime.UtcNow.Add(timeout);
        while (DateTime.UtcNow < deadline)
        {
            try
            {
                // FindVisible applies the same center-in-viewport rule as
                // WaitFor, and on iOS the condition element answers Text from
                // the poll's own snapshot — no second attribute request.
                var spoken = FindVisible(locator)
                    .Select(match => driver is IosSnapshotDriver
                        ? match.ConditionElement.Text.Trim()
                        : (platform.SemanticDescription(match.Element) ?? match.Element.Text).Trim())
                    .FirstOrDefault(accept);
                if (spoken != null)
                {
                    return spoken;
                }
            }
            catch (StaleElementReferenceException)
            {
                // The carousel can replace its native views between lookup and inspection.
            }
            catch (WebDriverTimeoutException exception) when (!DeviceSessionDeath.Matches(exception))
            {
                // Only observation timeouts retry; dead sessions escape.
            }
            Thread.Sleep(200);
        }
        throw new WebDriverTimeoutException($"No visible element matching {locator} announced an accepted text within {timeout.TotalSeconds} seconds.");
    }

    private sealed record VisibleMatch(AppiumElement Element, AppiumElement ConditionElement, Rectangle Frame,
        bool DestinationAlreadyOpen = false);

    private IEnumerable<VisibleMatch> FindVisible(By locator, Func<AppiumElement, bool>? condition = null) =>
        FindVisible(locator, condition, out _);

    private IEnumerable<VisibleMatch> FindVisible(By locator, Func<AppiumElement, bool>? condition,
        out NativeElementSnapshot? singleTarget)
    {
        singleTarget = null;
        if (driver is IosSnapshotDriver snapshots)
        {
            var matches = snapshots.FindSnapshots(locator);
            if (matches.Count == 0)
            {
                return [];
            }
            // Reject wrong text/disabled state before another device request.
            // The viewport is fresh for this poll, read only when a candidate
            // can satisfy the condition, and shared by candidates in the poll.
            Size? window = null;
            // WDA retains offscreen nodes. Their identifiers can stay constant
            // while their frames move, so an unchanged page signature can
            // reverse an in-progress sweep before it reaches the target.
            singleTarget = matches.Count == 1 ? matches[0].Snapshot : null;
            return matches.Where(match => match.Snapshot.Displayed
                    && match.Snapshot.Width > 0 && match.Snapshot.Height > 0
                    && (condition == null || condition(match.ConditionElement)))
                .Where(match => match.Snapshot.IsVisibleIn(Window()))
                .Select(match => new VisibleMatch(match.Element, match.ConditionElement,
                    new Rectangle(Convert.ToInt32(match.Snapshot.X), Convert.ToInt32(match.Snapshot.Y),
                        Convert.ToInt32(match.Snapshot.Width), Convert.ToInt32(match.Snapshot.Height))));

            Size Window()
            {
                window ??= DriverTelemetry.WindowSize(driver);
                return window.Value;
            }
        }
        // Android also reads the viewport once per lookup, lazily, so an empty
        // result does not request it and every new poll observes rotations.
        Size? viewport = null;
        return Enumerate();

        IEnumerable<VisibleMatch> Enumerate()
        {
            foreach (var element in driver.FindElements(locator))
            {
                if (!element.Displayed)
                {
                    continue;
                }
                // The accepting poll's frame observation is kept on the match
                // so callers never re-read a live rect after the wait.
                var frame = new Rectangle(element.Location, element.Size);
                if (!HasVisibleCenter(frame.Location, frame.Size, Viewport())
                    || (condition != null && !condition(element)))
                {
                    continue;
                }
                yield return new VisibleMatch(element, element, frame);
            }
        }

        Size Viewport()
        {
            viewport ??= DriverTelemetry.WindowSize(driver);
            return viewport.Value;
        }
    }

    private static bool? OffscreenTargetDirection(NativeElementSnapshot target, Rectangle viewport)
    {
        var centerX = target.X + target.Width / 2;
        if (target.Width <= 0 || target.Height <= 0 || viewport.Height <= 0 ||
            centerX < viewport.Left || centerX >= viewport.Right)
        {
            return null;
        }
        // Target coordinates are finite on decode. A clipped target can be
        // hidden by an overlay, so only a wholly offscreen frame sets direction.
        if (target.Y + target.Height <= viewport.Top)
        {
            return false;
        }
        return target.Y >= viewport.Bottom ? true : null;
    }

    private static bool HasVisibleCenter(Point location, Size size, Size window)
    {
        var x = location.X + size.Width / 2.0;
        var y = location.Y + size.Height / 2.0;
        // Native trees can contain preloaded, offscreen carousel pages marked
        // displayed. Require the element's center to be in the actual viewport.
        return size.Width > 0 && size.Height > 0
            && x >= 0 && x < window.Width && y >= 0 && y < window.Height;
    }
}
