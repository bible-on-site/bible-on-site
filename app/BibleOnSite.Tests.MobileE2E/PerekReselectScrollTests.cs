using System.Drawing;
using System.Globalization;
using System.Text.RegularExpressions;
using BibleOnSite.Tests.MobileE2E.Configuration;
using BibleOnSite.Tests.MobileE2E.Platforms;
using OpenQA.Selenium;
using OpenQA.Selenium.Appium;
using OpenQA.Selenium.Interactions;
using Xunit;

namespace BibleOnSite.Tests.MobileE2E;

// #2624: the scroll-to-start reader tool animates the currently visible
// reading unit's vertical content
// back to its start — same perek, same reader, no horizontal jump. The
// resolved surface must be the realized one of the unit on screen, both in
// the regular pasuk list and in תיקון קוראים.
[Collection("Mobile device")]
[Trait("Category", "MobileE2E")]
[Trait("Platform", "Shared")]
public sealed class PerekReselectScrollTests(ITestOutputHelper output, MobileDeviceSession session)
    : MobileDeviceTest(output, session)
{
    [Fact]
    public void ReaderScrollToStartReturnsTheActivePerekToItsHeading() => Scenario(() =>
    {
        // בראשית א is a long, deterministic perek — several screens of pesukim.
        NavigateToPerek("תורה", "בראשית", "א");
        var source = Page.Source;
        var listFrame = Page.WaitForStableFrame("PasukimCollection");
        var headingTop = Page.WaitForStableFrame("PerekHeader").Location.Y;

        Assert.StartsWith("א ", Page.FirstPasuk, StringComparison.Ordinal);
        Page.ScrollReaderToStart();
        AssertHeadingAtStart();

        ScrollReaderDown(listFrame);
        WaitForFirstPasukOffTop();

        Page.ScrollReaderToStart();

        AssertHeadingAtStart();
        Assert.StartsWith("א ", Page.FirstPasuk, StringComparison.Ordinal);
        Assert.Equal(source, Page.Source);

        void AssertHeadingAtStart()
        {
            var currentTop = Page.WaitForStableFrame("PerekHeader").Location.Y;
            Assert.InRange(currentTop, headingTop - 4, headingTop + 4);
        }
    });

    [Fact]
    public void ReaderScrollToStartAfterChapterChangeScrollsOnlyTheCurrentPerek() => Scenario(() =>
    {
        NavigateToPerek("תורה", "בראשית", "א");
        var previousFirstPasuk = Page.FirstPasuk;
        Assert.StartsWith("א ", previousFirstPasuk, StringComparison.Ordinal);
        ScrollReaderDown(Page.WaitForStableFrame("PasukimCollection"));
        WaitForFirstPasukOffTop();

        // The picker switches chapters on this reader, leaving the previously
        // scrolled list off screen. Wait for the new list's own text to appear.
        Page.SelectPerek("תורה", "בראשית", "ב");
        var currentFirstPasuk = string.Empty;
        Page.WaitFor("PasukText", element =>
        {
            currentFirstPasuk = element.Text;
            return currentFirstPasuk.StartsWith("א ", StringComparison.Ordinal) && currentFirstPasuk != previousFirstPasuk;
        });

        ScrollReaderDown(Page.WaitForStableFrame("PasukimCollection"));
        WaitForFirstPasukOffTop();

        Page.ScrollReaderToStart();

        Page.WaitForStableFrame("PerekHeader");
        Page.WaitFor("PasukText", element => element.Text == currentFirstPasuk);
        Assert.Equal("בראשית ב", Page.Source);
    });

    [Fact]
    public void ReaderScrollToStartInTikkunViewReturnsToTheStart() => Scenario(() =>
    {
        NavigateToPerek("תורה", "בראשית", "א");
        // The checkbox itself is input-transparent; its tap lands on the row's
        // gesture recognizer, which flips the flag and closes the dropdown.
        Page.TapReaderControl("ReaderMenuButton");
        Page.Tap("TikkunKorimCheckBox");

        ScrollTikkunDown();

        Page.ScrollReaderToStart();

        // The Debug build mirrors the live תיקון offset into the view's
        // accessibility description ("tsy:{dips}") — an exact position signal
        // instead of pixel equality, which a fading scrollbar can defeat.
        WaitForTikkun(TikkunReturnedToStart,
            "the scroll-to-start action must return the תיקון קוראים flow to its start");
        Assert.Equal("בראשית א", Page.Source);
    });

    // #3265: toggling niqqud/taamim repaints the flow on the unchanged marked
    // geometry — the scroll offset (and every base letter under it) cannot
    // move. A reflow on the stripped text would shrink the content and clamp
    // the offset, which the "tsy:{dips}" probe exposes exactly.
    [Fact]
    public void TogglingMarksKeepsTheTikkunScrollOffset() => Scenario(() =>
    {
        NavigateToPerek("תורה", "בראשית", "א");
        Page.TapReaderControl("ReaderMenuButton");
        Page.Tap("TikkunKorimCheckBox");

        ScrollTikkunDown();
        var offset = SettledTikkunOffset();
        Assert.True(offset > 200,
            $"the flow must be scrolled before the toggle (tsy={offset})");

        // The Debug build's render probe is published by the canvas pass
        // itself ("trv:{version};tmh:{0|1}"). Waiting for that semantic state
        // proves the repaint without repeated multi-second element screenshots.
        var shownProbe = WaitForTikkunRenderProbe(probe => !probe.MarksHidden,
            "the render probe must report the marked flow before the toggle");
        TapTikkun();

        var hiddenProbe = WaitForTikkunRenderProbe(
            probe => probe.MarksHidden && probe.Version != shownProbe.Version,
            "hiding marks must repaint the flow");
        Assert.Equal(offset, SettledTikkunOffset());

        TapTikkun();
        WaitForTikkunRenderProbe(
            probe => !probe.MarksHidden && probe.Version != hiddenProbe.Version,
            "restoring marks must repaint the flow");
        Assert.Equal(offset, SettledTikkunOffset());
    });

    private void NavigateToPerek(string group, string sefer, string perek)
    {
        Page.SelectPerek(group, sefer, perek);
        Assert.NotEmpty(Page.FirstPasuk);
    }

    /// <summary>
    /// Move the first pasuk fully out of the viewport, including when the
    /// chosen font and spacing wrap it across several lines.
    /// </summary>
    private void ScrollReaderDown((Point Location, Size Size) frame)
    {
        if (Configuration.Platform == MobilePlatform.IOS)
        {
            // Batched W3C drags can stop with the first verse still partially
            // under the toolbar. Use the same separate, viewport-clipped drags
            // as the reader's last-line tests, pausing at rest before release.
            var viewport = new Rectangle(frame.Location, frame.Size);
            IosPlatformAdapter.ScrollPage(Driver!, true, viewport);
            IosPlatformAdapter.ScrollPage(Driver!, true, viewport);
            return;
        }
        var x = frame.Location.X + frame.Size.Width / 2;
        var topY = frame.Location.Y + frame.Size.Height / 5;
        var bottomY = frame.Location.Y + frame.Size.Height * 4 / 5;
        var finger = new PointerInputDevice(PointerKind.Touch, "finger");
        var sequence = new ActionSequence(finger, 0);
        for (var i = 0; i < 3; i++)
        {
            sequence.AddAction(finger.CreatePointerMove(CoordinateOrigin.Viewport, x, bottomY, TimeSpan.Zero));
            sequence.AddAction(finger.CreatePointerDown(MouseButton.Left));
            sequence.AddAction(finger.CreatePointerMove(CoordinateOrigin.Viewport, x, topY, TimeSpan.FromMilliseconds(350)));
            sequence.AddAction(finger.CreatePointerUp(MouseButton.Left));
            if (i + 1 < 3)
            {
                sequence.AddAction(finger.CreatePause(TimeSpan.FromMilliseconds(100)));
            }
        }
        Driver!.PerformActions([sequence]);
    }

    /// <summary>
    /// Polls until the topmost rendered pasuk is no longer the first one —
    /// the scroll gestures actually moved the list before the tab reselect.
    /// </summary>
    private void WaitForFirstPasukOffTop()
    {
        var deadline = DateTime.UtcNow.AddSeconds(30);
        while (DateTime.UtcNow < deadline)
        {
            try
            {
                var first = Page.FirstPasukBelowToolbar();
                if (!string.IsNullOrWhiteSpace(first) && !first.StartsWith("א ", StringComparison.Ordinal))
                {
                    return;
                }
            }
            catch (StaleElementReferenceException)
            {
                // A recycled row needs a fresh title and verse snapshot.
            }
            catch (WebDriverTimeoutException exception) when (!DeviceSessionDeath.Matches(exception))
            {
                // A transient observation failure is not evidence of movement.
            }
            Thread.Sleep(250);
        }
        throw new WebDriverTimeoutException("The reader stayed on pasuk א after the scroll gestures.");
    }

    /// <summary>
    /// Scrolls the תיקון flow away from its start, verifying every attempt
    /// against the reported offset before trusting it: an injected drag can
    /// land while the flow is still laying out or while a child gesture
    /// recognizer settles, so the other injection path tries next whenever one
    /// did not move the view. UiAutomator2 reports a scrollable's children
    /// with viewport-clipped bounds — the flow view's top edge never leaves
    /// the viewport — so position evidence comes from the offset probe. Every
    /// gesture and probe re-resolves
    /// the scroll view inside the attempt: a view recycled mid-loop stales a
    /// held handle for every later read (#3421).
    /// </summary>
    private void ScrollTikkunDown()
    {
        var deadline = DateTime.UtcNow.AddSeconds(30);
        var attempt = 0;
        while (DateTime.UtcNow < deadline)
        {
            try
            {
                if (Configuration.Platform == MobilePlatform.Android && attempt % 2 == 0)
                {
                    // The driver-level scroll gesture drives the scrollable surface
                    // itself, independent of where its clipped child bounds sit.
                    // It returns false when the accessibility scroll action cannot
                    // move this surface — MauiScrollView does not answer it — in
                    // which case the injected drag takes over immediately.
                    var scrolled = Driver!.ExecuteScript("mobile: scrollGesture", new Dictionary<string, object>
                    {
                        ["elementId"] = Page.WaitFor("TikkunScrollView").Id,
                        ["direction"] = "down",
                        ["percent"] = 0.9,
                    });
                    if (scrolled is not bool ok || !ok)
                    {
                        ScrollReaderDown(Page.WaitForStableFrame("TikkunScrollView"));
                    }
                }
                else
                {
                    ScrollReaderDown(Page.WaitForStableFrame("TikkunScrollView"));
                }
            }
            catch (StaleElementReferenceException)
            {
                // The flow view was recycled between resolve and gesture; the
                // next attempt resolves it again.
            }
            var settled = DateTime.UtcNow.AddSeconds(4);
            while (DateTime.UtcNow < settled)
            {
                try
                {
                    if (TikkunMovedFromStart())
                    {
                        return;
                    }
                }
                catch (StaleElementReferenceException)
                {
                    // The probe re-resolves on the next poll.
                }
                catch (WebDriverTimeoutException exception) when (!DeviceSessionDeath.Matches(exception))
                {
                    // An observation timeout retries inside the same budget.
                }
                Thread.Sleep(250);
            }
            attempt++;
        }
        throw new WebDriverTimeoutException(
            "the תיקון קוראים content stayed at the top after the scroll gestures");
    }

    /// <summary>True once the תיקון flow reports a real offset.</summary>
    private bool TikkunMovedFromStart() => TikkunOffsetY() is { } offset && offset > 200;

    private bool TikkunReturnedToStart() => TikkunOffsetY() is { } offset && offset <= 2;

    /// <summary>
    /// Reads the תיקון offset once two consecutive samples agree — the probe
    /// value must be read after the scroll animation fully settles or a
    /// still-moving view looks like a geometry change (#3265).
    /// </summary>
    private int SettledTikkunOffset()
    {
        var deadline = DateTime.UtcNow.AddSeconds(8);
        var previous = TikkunOffsetY();
        while (DateTime.UtcNow < deadline)
        {
            Thread.Sleep(300);
            var current = TikkunOffsetY();
            if (current.HasValue && current == previous)
            {
                return current.Value;
            }
            previous = current;
        }
        throw new WebDriverTimeoutException("the תיקון קוראים offset probe did not report a settled value");
    }

    /// <summary>
    /// Reads the תיקון scroll offset that Debug builds mirror into the view's
    /// accessibility description as "tsy:{dips}" (#2624); null while the probe
    /// has not reported yet. The scroll view is
    /// resolved fresh for each read — a recycled handle reports null rather
    /// than wedging the probe loop.
    /// </summary>
    private int? TikkunOffsetY()
    {
        var raw = TikkunProbeText("TikkunScrollView", "tsy:");
        var match = Regex.Match(raw ?? string.Empty, @"tsy:(\d+)");
        return match.Success ? int.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture) : null;
    }

    private TikkunRenderProbe? ReadTikkunRenderProbe() =>
        ParseRenderProbe(TikkunProbeText("TikkunScrollView", "trv:"));

    private TikkunRenderProbe WaitForTikkunRenderProbe(Func<TikkunRenderProbe, bool> reached, string timeoutMessage)
    {
        TikkunRenderProbe? observed = null;
        WaitForTikkun(() =>
        {
            observed = ReadTikkunRenderProbe();
            return observed is { } probe && reached(probe);
        }, timeoutMessage);
        return observed!.Value;
    }

    internal static TikkunRenderProbe? ParseRenderProbe(string? raw)
    {
        var match = Regex.Match(raw ?? string.Empty, @"trv:(\d+);tmh:([01])");
        return match.Success
            ? new TikkunRenderProbe(
                int.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture),
                match.Groups[2].Value == "1")
            : null;
    }

    internal readonly record struct TikkunRenderProbe(int Version, bool MarksHidden);

    private string? TikkunProbeText(string automationId, string marker)
    {
        var names = Configuration.Platform == MobilePlatform.Android
            ? new[] { "contentDescription", "content-desc" }
            : new[] { "label", "value", "name" };
        try
        {
            // The probe reads inside the wait's own poll so a view recycled
            // between lookup and attribute read retries there instead of
            // staling the held handle (#3421). The iOS poll's snapshot text
            // already carries the label, so that check costs no round-trip.
            return Page.WaitForObservation(automationId, element =>
            {
                var text = element.Text;
                if (text.Contains(marker, StringComparison.Ordinal))
                {
                    return text;
                }
                foreach (var name in names)
                {
                    string? value;
                    try
                    {
                        value = element.GetAttribute(name);
                    }
                    catch (WebDriverException exception) when (exception is not StaleElementReferenceException)
                    {
                        // The attribute does not exist on this view — try the
                        // next; staleness escapes so the poll retries a fresh
                        // element instead of caching a dead read.
                        continue;
                    }
                    // Only the probe value matters — a different nonempty
                    // attribute must not shadow a later probe carrier.
                    if (!string.IsNullOrEmpty(value) && value.Contains(marker, StringComparison.Ordinal))
                    {
                        return value;
                    }
                }
                return null;
            }, TimeSpan.FromSeconds(5));
        }
        catch (WebDriverTimeoutException exception) when (!DeviceSessionDeath.Matches(exception))
        {
            return null;
        }
    }

    private void TapTikkun() =>
        // Page.Tap resolves the target right before the gesture and retries a
        // recycled view inside its own deadline instead of staling a handle.
        Page.Tap("TikkunScrollView");

    private static void WaitForTikkun(Func<bool> reached, string timeoutMessage)
    {
        var deadline = DateTime.UtcNow.AddSeconds(30);
        while (DateTime.UtcNow < deadline)
        {
            try
            {
                if (reached())
                {
                    return;
                }
            }
            catch (StaleElementReferenceException)
            {
                // A view recycled mid-probe re-resolves on the next poll.
            }
            catch (WebDriverTimeoutException exception) when (!DeviceSessionDeath.Matches(exception))
            {
                // An observation timeout retries inside the same budget.
            }
            Thread.Sleep(250);
        }
        throw new WebDriverTimeoutException(timeoutMessage);
    }
}
