using System.Drawing;
using System.Text.Json;
using BibleOnSite.Tests.MobileE2E.Platforms;
using BibleOnSite.Tests.MobileE2E.Pages;
using OpenQA.Selenium;
using OpenQA.Selenium.Appium;
using Xunit;

namespace BibleOnSite.Tests.MobileE2E.Configuration;

[Trait("Category", "Unit")]
public sealed class NativeSnapshotTests
{
    private static Dictionary<string, object> Entry(string id, bool displayed = true, double x = 0, double y = 0,
        double width = 20, double height = 20) => new()
    {
        ["element-6066-11e4-a52e-4f735466cecf"] = id,
        ["displayed"] = displayed,
        ["text"] = id,
        ["enabled"] = displayed,
        ["rect"] = new Dictionary<string, object>
        {
            ["x"] = x,
            ["y"] = y,
            ["width"] = width,
            ["height"] = height
        }
    };

    [Fact]
    public void EachLookupReturnsItsOwnNativeStateInOneCommand()
    {
        var executor = new SnapshotExecutor([Entry("first"), Entry("next", false)]);
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var first = Assert.Single(driver.FindSnapshots(MobileBy.AccessibilityId("PerekSource")));
        var next = Assert.Single(driver.FindSnapshots(MobileBy.AccessibilityId("PerekSource")));
        Assert.True(first.Snapshot.IsVisibleIn(new(100, 100)));
        Assert.False(next.Snapshot.IsVisibleIn(new(100, 100)));
        Assert.Equal("first", first.Snapshot.Id);
        Assert.Equal("next", next.Snapshot.Id);
        Assert.Equal(2, executor.Lookups);
        Assert.Equal("accessibility id", executor.LastParameters!["using"]);
        Assert.Equal("PerekSource", executor.LastParameters["value"]);
        Assert.DoesNotContain(DriverCommand.IsElementDisplayed, executor.Commands);
        Assert.DoesNotContain(DriverCommand.GetElementRect, executor.Commands);
    }

    [Theory]
    [InlineData(true, @"name == 'PasukText' AND (value == 'it\'s \\ here' OR label == 'it\'s \\ here')")]
    [InlineData(false, "name == 'PasukText' AND visible == 1")]
    public void NarrowedLookupsAreFilteredOnTheDeviceWithEscapedLiterals(bool byText, string predicate)
    {
        var executor = new SnapshotExecutor([Entry("target")]);
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var adapter = new IosPlatformAdapter();
        driver.FindSnapshots(byText
            ? adapter.AutomationIdWithText("PasukText", @"it's \ here")
            : adapter.DisplayedAutomationId("PasukText"));
        Assert.Equal("-ios predicate string", executor.LastParameters!["using"]);
        Assert.Equal(predicate, executor.LastParameters["value"]);
    }

    [Fact]
    public void AndroidNarrowedLookupsKeepTheResourceIdLocator()
    {
        var adapter = new AndroidPlatformAdapter();
        Assert.Equal(adapter.AutomationId("PasukText"), adapter.AutomationIdWithText("PasukText", "text"));
        Assert.Equal(adapter.AutomationId("PasukText"), adapter.DisplayedAutomationId("PasukText"));
    }

    [Fact]
    public void AndroidTargetedSeekRewindsBeforeSearchingByResourceId()
    {
        var arguments = AndroidPlatformAdapter.ScrollToVisibleArguments("FontFactorSlider");
        Assert.Equal("id", arguments["strategy"]);
        Assert.Equal("com.tanah.daily929:id/FontFactorSlider", arguments["selector"]);
        Assert.Equal(true, arguments["fromStart"]);
        Assert.Equal(8, arguments["maxSwipes"]);
    }

    [Fact]
    public void PageLookupsByIdUseThePlainAccessibilityId()
    {
        var executor = new SnapshotExecutor([Entry("ready")]);
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        new PerekPage(driver, new IosPlatformAdapter()).WaitFor("PerekSource");
        Assert.Equal("accessibility id", executor.LastParameters!["using"]);
        Assert.Equal("PerekSource", executor.LastParameters["value"]);
    }

    [Fact]
    public void PollConditionsUseFreshTextButTheReturnedElementStaysLive()
    {
        var executor = new SnapshotExecutor([Entry("ready")]);
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());
        var element = page.WaitFor("PerekSource", candidate => candidate.Text == "ready" && candidate.Enabled);
        Assert.DoesNotContain(DriverCommand.GetElementText, executor.Commands);
        Assert.DoesNotContain(DriverCommand.IsElementEnabled, executor.Commands);
        Assert.Equal("live text after lookup", element.Text);
        Assert.False(element.Enabled);
        Assert.Single(executor.Commands, command => command == DriverCommand.GetElementText);
        Assert.Single(executor.Commands, command => command == DriverCommand.IsElementEnabled);
    }

    [Theory]
    [InlineData("PerekSource", false)]
    [InlineData("PasukText", false)]
    [InlineData("PerekSource", true)]
    [InlineData("PasukText", true)]
    public void ReaderTextUsesTheAcceptedSnapshotEvenWhenItsNativeElementHasBeenReplaced(string automationId, bool startsEmpty)
    {
        var ready = Entry("captured text");
        var executor = new SnapshotExecutor(startsEmpty ? [Entry(" "), ready] : [ready])
        {
            StaleOnText = true
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());

        Assert.Equal("captured text", automationId == "PerekSource" ? page.Source : page.FirstPasuk);
        Assert.Equal(startsEmpty ? 2 : 1, executor.Lookups);
        Assert.Equal(automationId, executor.LastParameters!["value"]);
        Assert.DoesNotContain(DriverCommand.GetElementText, executor.Commands);
    }

    [Theory]
    [InlineData(true, 75, "ב והארץ")]
    [InlineData(false, 75, "א בראשית")]
    [InlineData(true, 134, "א בראשית")]
    [InlineData(true, 110, "א בראשית")]
    public void FirstPasukBelowToolbarUsesTheTopUncoveredSnapshot(bool showToolbar, int firstY, string expected)
    {
        // The failed iOS capture retained א at y=75..110 behind the title
        // at y=72..124. A partially exposed row must still count as visible.
        var executor = new SnapshotExecutor([])
        {
            WindowWidth = 402,
            WindowHeight = 874,
            StaleOnText = true,
            Respond = criteria => criteria switch
            {
                "PerekSource" => new object[] { Entry("source", displayed: showToolbar, x: 70, y: 72, width: 204, height: 52) },
                "PasukText" => new object[]
                {
                    Entry("offscreen", x: 440, y: 132),
                    Entry("א בראשית", x: 22, y: firstY, width: 358, height: 35),
                    Entry("ג ויאמר", x: 22, y: 241, width: 358, height: 35),
                    Entry("ב והארץ", x: 22, y: Math.Max(141, firstY + 42), width: 358, height: 69)
                },
                _ => Array.Empty<object>()
            }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());
        Assert.Equal(expected, page.FirstPasukBelowToolbar());
        Assert.Equal(2, executor.Lookups);
        Assert.DoesNotContain(DriverCommand.GetElementText, executor.Commands);
        Assert.DoesNotContain(DriverCommand.GetElementRect, executor.Commands);
    }

    [Fact]
    public void CoveredPasukAloneIsNotEvidenceOfScroll()
    {
        var executor = new SnapshotExecutor([])
        {
            Respond = criteria => criteria switch
            {
                "PerekSource" => new object[] { Entry("source", y: 20, height: 40) },
                "PasukText" => new object[] { Entry("א בראשית", y: 25, height: 20) },
                _ => Array.Empty<object>()
            }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        Assert.Null(new PerekPage(driver, new IosPlatformAdapter()).FirstPasukBelowToolbar());
    }

    [Theory]
    [InlineData("PerekSource", "בראשית א")]
    [InlineData("PasukText", "א בראשית ברא")]
    public void ReaderTextUsesTheCurrentSnapshotWhenTheNativeElementIsRecycled(string automationId, string text)
    {
        var executor = new SnapshotExecutor([Entry(text), Entry(text + " fresh")]) { StaleOnText = true };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());
        string Read() => automationId == "PerekSource" ? page.Source : page.FirstPasuk;

        Assert.Equal(text, Read());
        Assert.Equal(text + " fresh", Read());
        Assert.Equal(2, executor.Lookups);
        Assert.DoesNotContain(DriverCommand.GetElementText, executor.Commands);
    }

    [Fact]
    public void ReadOnlySearchGeometryNeedsNoNativeHitTestOrPropertyRequests()
    {
        var executor = new SnapshotExecutor([Entry("search input", x: 10, y: 20)]);
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var match = Assert.Single(new PerekPage(driver, new IosPlatformAdapter()).RenderedElements("PerekSearchInput"));
        Assert.Equal("search input", match.Text);
        Assert.Equal(new Point(10, 20), match.Frame.Location);
        Assert.Equal(1, executor.Lookups);
        Assert.DoesNotContain(DriverCommand.GetElementAttribute, executor.Commands);
        Assert.DoesNotContain(DriverCommand.GetElementRect, executor.Commands);
        Assert.DoesNotContain(DriverCommand.GetElementText, executor.Commands);
    }

    [Fact]
    public void RejectedTextDoesNotRequestAViewportButTheAcceptedPollDoes()
    {
        var executor = new SnapshotExecutor([Entry("loading"), Entry("ready")]);
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());
        page.WaitFor("PerekSource", candidate => candidate.Text == "ready");
        Assert.Equal(2, executor.Lookups);
        Assert.Single(executor.Commands, command => command == DriverCommand.GetWindowRect);
    }

    [Theory]
    [InlineData(-13, 1)]
    [InlineData(345, 0)]
    public void DailyPerekTapUsesTheSettledCenterInsideTheHomeScrollView(int tileY, int expectedDrags)
    {
        // WDA reports the tile as hittable when its last 15 points are exposed,
        // but its center (201,100) lies in the fixed header above the y=199 clip.
        var clipped = Entry("tile", x: 22, y: tileY, width: 358, height: 227);
        var revealed = Entry("tile", x: 22, y: 345, width: 358, height: 227);
        clipped["hittable"] = revealed["hittable"] = true;
        SnapshotExecutor? executor = null;
        executor = new SnapshotExecutor([])
        {
            WindowWidth = 402,
            WindowHeight = 874,
            Respond = id => id switch
            {
                "HomeDailyPerek" => new object[] { executor!.Actions.Count == 0 ? clipped : revealed },
                "HomeScrollView" => new object[] { Entry("home", y: 199, width: 402, height: 641) },
                "PerekSource" => new object[] { Entry("daily") },
                _ => Array.Empty<object>()
            }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        new PerekPage(driver, new IosPlatformAdapter()).OpenDailyPerekFromHome();

        Assert.Equal(expectedDrags + 1, executor.Actions.Count);
        if (expectedDrags != 0)
        {
            var drag = JsonSerializer.SerializeToElement(executor.Actions[0]).GetProperty("actions")[0].GetProperty("actions");
            Assert.True(drag[0].GetProperty("y").GetInt32() < drag[2].GetProperty("y").GetInt32());
        }
        var tap = JsonSerializer.SerializeToElement(executor.Actions[^1]).GetProperty("actions")[0].GetProperty("actions");
        Assert.Equal(201, tap[0].GetProperty("x").GetInt32());
        Assert.Equal(458, tap[0].GetProperty("y").GetInt32());
        Assert.Equal("PerekSource", executor.LastParameters!["value"]);
    }

    [Fact]
    public void DailyPerekNeverTapsAStuckCardThroughTheFixedHeader()
    {
        var tile = Entry("tile", x: 22, y: -13, width: 358, height: 227);
        tile["hittable"] = true;
        var executor = new SnapshotExecutor([])
        {
            WindowWidth = 402,
            WindowHeight = 874,
            Respond = id => id switch
            {
                "HomeDailyPerek" => new object[] { tile },
                "HomeScrollView" => new object[] { Entry("home", y: 199, width: 402, height: 641) },
                "PerekSource" => throw new InvalidOperationException("The card was never exposed."),
                _ => Array.Empty<object>()
            }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());
        Assert.Throws<WebDriverTimeoutException>(page.OpenDailyPerekFromHome);
        Assert.Equal(3, executor.Actions.Count);
        Assert.All(executor.Actions, action =>
        {
            var drag = JsonSerializer.SerializeToElement(action).GetProperty("actions")[0].GetProperty("actions");
            Assert.True(drag[0].GetProperty("y").GetInt32() < drag[2].GetProperty("y").GetInt32());
        });
    }

    [Fact]
    public void TimedOutLookupRetriesWithinThePollDeadline()
    {
        var executor = new SnapshotExecutor([Entry("ready")]) { TimeoutOnLookup = 1 };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());
        Assert.NotNull(page.WaitFor("PerekSource"));
        Assert.Equal(2, executor.Lookups);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    public void ExpiredStartupBudgetCannotStartAnotherNativeLookup(int milliseconds)
    {
        var executor = new SnapshotExecutor([Entry("ready")]);
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());

        Assert.Throws<WebDriverTimeoutException>(() =>
            page.WaitForStartup(TimeSpan.FromMilliseconds(milliseconds)));

        Assert.Equal(0, executor.Lookups);
    }

    // Merge-queue run 47570178471: the Home tap overran the startup deadline,
    // so the reader wait received the elapsed remainder as a negative timeout.
    [Fact]
    public void ElapsedWaitDeadlineReportsHowLongAgoItPassed()
    {
        var executor = new SnapshotExecutor([Entry("ready")]);
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());

        var failure = Assert.Throws<WebDriverTimeoutException>(() =>
            page.WaitFor("PerekSource", _ => true, TimeSpan.FromSeconds(-13.333357)));

        Assert.Equal("The deadline to find a visible element matching ByAccessibilityId(PerekSource) " +
            "elapsed 13.333 seconds before the wait began.", failure.Message);
        Assert.Equal(0, executor.Lookups);
    }

    [Theory]
    [InlineData("visible")]
    [InlineData("hidden")]
    [InlineData("frame")]
    [InlineData("scroll")]
    [InlineData("spoken")]
    public void DeadSessionTimeoutEscapesEveryPagePollWithoutAnotherLookup(string operation)
    {
        const string message = "The driver did not receive any response from the 'findElements' command within 120000 ms";
        var executor = new SnapshotExecutor(operation == "hidden" ? [] : [Entry("heading")])
        {
            TimeoutOnLookup = 1, TimeoutMessage = message
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());
        var failure = Assert.Throws<WebDriverTimeoutException>(() =>
        {
            switch (operation)
            {
                case "hidden": page.WaitForHidden("FlyoutPreferences"); break;
                case "frame": page.WaitForStableFrame("PasukimCollection"); break;
                case "scroll": page.ScrollBackTo("PasukText", "heading"); break;
                case "spoken": page.WaitForSpoken("PerekSource"); break;
                default: page.WaitForStartup(); break;
            }
        });
        Assert.Contains(message, failure.Message);
        Assert.True(DeviceSessionDeath.Matches(failure));
        Assert.Equal(1, executor.Lookups);
    }

    [Fact]
    public void HiddenWaitRetriesAfterACommandTimeout()
    {
        var executor = new SnapshotExecutor([]) { TimeoutOnLookup = 1 };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());
        page.WaitForHidden("FlyoutPreferences");
        Assert.Equal(2, executor.Lookups);
    }

    [Fact]
    public void FirstVisibleElementFiltersHittabilityFromTheSameSnapshot()
    {
        var blocked = Entry("blocked");
        blocked["hittable"] = false;
        var tappable = Entry("tappable");
        tappable["hittable"] = true;
        var executor = new SnapshotExecutor([]) { Respond = _ => new object[] { blocked, tappable } };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var adapter = new IosPlatformAdapter();
        var row = new PerekPage(driver, adapter).FirstVisibleElement("PerushCheckBox", adapter.CanTap);
        Assert.Equal("tappable", row?.Element.Id);
        Assert.DoesNotContain(DriverCommand.IsElementEnabled, executor.Commands);
        Assert.DoesNotContain(DriverCommand.GetElementAttribute, executor.Commands);
    }

    [Fact]
    public void ScrollReturnRetriesAHeadingLookupStraggler()
    {
        var executor = new SnapshotExecutor(
            [Entry("collection", width: 100), Entry("collection", width: 100), Entry("heading", y: 40)])
        {
            TimeoutOnLookup = 2,
            FrameWidth = 100
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());
        Assert.NotNull(page.ScrollBackTo("PasukText", "heading"));
        Assert.Equal(3, executor.Lookups);
    }

    [Fact]
    public void TouchGeometryReadsTheCurrentFrameOnceInsteadOfReusingLookupBounds()
    {
        var executor = new SnapshotExecutor([Entry("ready", x: 1)]);
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var match = Assert.Single(driver.FindSnapshots(MobileBy.AccessibilityId("PerekSource")));
        var first = MobilePlatformAdapter.ReadFrame(match.Element);
        Assert.Equal(new Point(10, 20), first.Location);
        Assert.Equal(new Size(30, 40), first.Size);
        executor.FrameX = 50;
        Assert.Equal(50, MobilePlatformAdapter.ReadFrame(match.Element).Location.X);
        Assert.Equal(2, executor.Commands.Count(command => command == DriverCommand.GetElementRect));
    }

    [Fact]
    public void ConditionsDoNotRetainValuesAcrossLookups()
    {
        var executor = new SnapshotExecutor([Entry("first"), Entry("next", false)]);
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var first = Assert.Single(driver.FindSnapshots(MobileBy.AccessibilityId("PerekSource")));
        var next = Assert.Single(driver.FindSnapshots(MobileBy.AccessibilityId("PerekSource")));
        Assert.Equal("first", first.ConditionElement.Text);
        Assert.True(first.ConditionElement.Enabled);
        Assert.True(first.ConditionElement.Displayed);
        Assert.Equal("next", next.ConditionElement.Text);
        Assert.False(next.ConditionElement.Enabled);
        Assert.False(next.ConditionElement.Displayed);
        Assert.DoesNotContain(DriverCommand.IsElementDisplayed, executor.Commands);
        Assert.False(first.Element.Displayed);
        Assert.Single(executor.Commands, command => command == DriverCommand.IsElementDisplayed);
    }

    [Fact]
    public void EmptyNativeTextIsValidButMissingTextIsRejected()
    {
        var entry = Entry("empty");
        entry["text"] = null!;
        Assert.Equal(string.Empty, Assert.Single(NativeElementSnapshot.Decode(new object[] { entry })).Text);
        entry.Remove("text");
        Assert.Throws<WebDriverException>(() => NativeElementSnapshot.Decode(new object[] { entry }));
    }

    [Fact]
    public void NativeStaleErrorsKeepTheSdkExceptionType()
    {
        var executor = new SnapshotExecutor([]) { Stale = true };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        Assert.Throws<StaleElementReferenceException>(() => driver.FindSnapshots(By.XPath("//*")));
    }

    [Theory]
    [InlineData(-205, 20, false, false, false, null)]
    [InlineData(-630, 34, false, false, false, -169)]
    [InlineData(120, 20, false, true, false, null)]
    [InlineData(-205, 20, true, true, true, null)]
    [InlineData(-205, 0, false, true, true, null)]
    [InlineData(-10, 20, false, true, true, null)]
    public void PageSeekUsesAnUnambiguousOffscreenTargetSnapshot(
        int targetY, int targetHeight, bool ambiguous, bool down, bool readsPageSource, int? nextOffscreenY)
    {
        const string automationId = "FontFactorSlider";
        var first = Entry("target", displayed: false, y: targetY, height: targetHeight);
        var targetLookups = 0;
        var executor = new SnapshotExecutor([])
        {
            PageSource = """<XCUIElementTypeScrollView name="DisplaySettings" />""",
            Respond = criteria =>
            {
                if (!Equals(criteria, automationId))
                {
                    return new object[] { Entry("scrollview", width: 100, height: 100) };
                }
                if (++targetLookups == 1)
                {
                    return ambiguous ? new object[] { first, Entry("other", displayed: false, y: 120) }
                        : new object[] { first };
                }
                if (targetLookups == 2 && nextOffscreenY is int y)
                {
                    return new object[] { Entry("target", displayed: false, y: y, height: targetHeight) };
                }
                return new object[] { Entry("target", y: 40) };
            }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());

        Assert.Equal("target", page.ScrollToVisible(automationId).Id);
        var gestures = nextOffscreenY.HasValue ? 2 : 1;
        Assert.Equal(gestures + 1, targetLookups);
        Assert.Equal(gestures, executor.Actions.Count);
        Assert.Equal(readsPageSource, executor.Commands.Contains(DriverCommand.GetPageSource));
        Assert.All(executor.Actions, action =>
        {
            var moves = JsonSerializer.SerializeToElement(action)
                .GetProperty("actions")[0].GetProperty("actions");
            var startY = moves[0].GetProperty("y").GetInt32();
            var endY = moves[2].GetProperty("y").GetInt32();
            Assert.True(down ? startY > endY : startY < endY);
        });
    }

    [Fact]
    public void HomeTileUnderTheFixedHeaderScrollsUpFromOneSurfaceSnapshot()
    {
        // The tile still overlaps the screen, but ends at y=120 above the scroll view's y=199.
        const string tile = "HomeDailyPerek";
        var observations = 0;
        var executor = new SnapshotExecutor([])
        {
            WindowWidth = 402,
            WindowHeight = 874,
            PageSource = "<AppiumAUT/>",
            Respond = criteria => Equals(criteria, tile)
                ? new object[] { ++observations == 1
                    ? Entry("tile", displayed: false, x: 22, y: -106, width: 358, height: 226)
                    : Entry("tile", x: 22, y: 345, width: 358, height: 226) }
                : new object[] { Entry("scroller", y: 199, width: 402, height: 641) }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });

        var result = new PerekPage(driver, new IosPlatformAdapter()).ScrollToVisible(tile);

        Assert.Equal("tile", result.Id);
        var moves = JsonSerializer.SerializeToElement(Assert.Single(executor.Actions))
            .GetProperty("actions")[0].GetProperty("actions");
        Assert.Equal(298, moves[0].GetProperty("y").GetInt32());
        Assert.Equal(599, moves[2].GetProperty("y").GetInt32());
        Assert.Equal(3, executor.Lookups); // hidden tile, surface, visible tile
        Assert.DoesNotContain(DriverCommand.GetPageSource, executor.Commands);
        Assert.DoesNotContain(DriverCommand.GetElementRect, executor.Commands);
    }

    [Theory]
    [InlineData(true, 72, 48)]
    [InlineData(false, 32, 68)]
    public void IosPageDragUsesTheTallestVisibleSurfaceOrFallsBackToTheGestureBand(
        bool hasSurface, int startY, int endY)
    {
        var executor = new SnapshotExecutor([])
        {
            Respond = _ => hasSurface
                ? new object[]
                {
                    Entry("hidden", displayed: false, width: 100, height: 100),
                    Entry("adjacent", x: 101, width: 100, height: 100),
                    Entry("strip", width: 100, height: 15),
                    Entry("list", x: 10, y: 40, width: 60, height: 50)
                }
                : Array.Empty<object>()
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var adapter = new IosPlatformAdapter();
        if (hasSurface)
        {
            adapter.ScrollPageDown(driver);
        }
        else
        {
            adapter.ScrollPageUp(driver);
        }

        Assert.Equal(1, executor.Lookups);
        Assert.Equal("-ios predicate string", executor.LastParameters!["using"]);
        Assert.Equal("type IN {'XCUIElementTypeScrollView','XCUIElementTypeCollectionView','XCUIElementTypeTable'}",
            executor.LastParameters["value"]);
        Assert.DoesNotContain(DriverCommand.GetElementRect, executor.Commands);
        Assert.DoesNotContain(DriverCommand.IsElementDisplayed, executor.Commands);
        var moves = JsonSerializer.SerializeToElement(Assert.Single(executor.Actions))
            .GetProperty("actions")[0].GetProperty("actions");
        Assert.Equal(hasSurface ? 40 : 50, moves[0].GetProperty("x").GetInt32());
        Assert.Equal(startY, moves[0].GetProperty("y").GetInt32());
        Assert.Equal(endY, moves[2].GetProperty("y").GetInt32());
    }

    [Fact]
    public void ScrollToVisibleAcceptsAHomeTileWhoseFinalLookupEndsAfterTheDeadline()
    {
        const string automationId = "HomeDailyPerek";
        var now = DateTimeOffset.UnixEpoch;
        var targetLookups = 0;
        var executor = new SnapshotExecutor([])
        {
            PageSource = """<XCUIElementTypeScrollView name="HomeScrollView" />""",
            Respond = criteria =>
            {
                if (!Equals(criteria, automationId))
                {
                    return Array.Empty<object>();
                }
                targetLookups++;
                if (targetLookups <= 12)
                {
                    now += TimeSpan.FromSeconds(3);
                    return Array.Empty<object>();
                }
                if (targetLookups == 13)
                {
                    // The recovery lookup starts nine seconds before the deadline,
                    // but its slow response lands one second after it.
                    now += TimeSpan.FromSeconds(10);
                }
                return new object[] { Entry("tile", x: 22, y: 20, width: 50, height: 50) };
            }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter(), new SnapshotClock(() => now));

        Assert.Equal("tile", page.ScrollToVisible(automationId).Id);
        // Visibility returns the recovery match without another post-deadline poll.
        Assert.Equal(13, targetLookups);
    }

    [Fact]
    public void HomeTapWaitsForASettledFrameBeforeTapping()
    {
        var tile = Entry("tile", x: 22, y: 20, width: 50, height: 50);
        tile["hittable"] = true;
        var executor = new SnapshotExecutor([tile]);
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());

        page.Tap("HomeParasha");

        Assert.Equal(2, executor.Lookups);
        Assert.Single(executor.Commands, command => command == "actions");
    }

    [Fact]
    public void HomeTapReobservesAReplacedTileInsideTheSameTapBudget()
    {
        var moving = Entry("moving", x: 22, y: 20, width: 50, height: 50);
        moving["hittable"] = true;
        var settled = Entry("settled", x: 22, y: 20, width: 50, height: 50);
        settled["hittable"] = true;
        var targetLookups = 0;
        var executor = new SnapshotExecutor([])
        {
            Respond = _ => ++targetLookups switch
            {
                1 => new object[] { moving },
                2 => Array.Empty<object>(),
                _ => new object[] { settled }
            }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());

        page.Tap("HomeParasha");

        Assert.Equal(4, targetLookups);
        Assert.Single(executor.Commands, command => command == "actions");
    }

    [Fact]
    public void PreloadedOffscreenElementsAreExcludedEvenWhenDisplayed()
    {
        var snapshot = Assert.Single(NativeElementSnapshot.Decode(new object[] { Entry("outside", x: 200) }));
        Assert.False(snapshot.IsVisibleIn(new(100, 100)));
    }

    [Fact]
    public void VisibilityUsesTheCurrentViewportAfterRotation()
    {
        var snapshot = Assert.Single(NativeElementSnapshot.Decode(new object[] { Entry("rotated", x: 120) }));
        Assert.False(snapshot.IsVisibleIn(new(100, 200)));
        Assert.True(snapshot.IsVisibleIn(new(200, 100)));
    }

    [Fact]
    public void ZeroSizedFramesAreNeverVisible() =>
        Assert.False(new NativeElementSnapshot("empty", true, 0, 0, 0, 20, string.Empty, true).IsVisibleIn(new(100, 100)));

    [Fact]
    public void FractionalNativeCoordinatesArePreserved()
    {
        var entry = Entry("fractional", x: -10.25);
        var snapshot = Assert.Single(NativeElementSnapshot.Decode(new object[] { entry }));
        Assert.Equal(-10.25, snapshot.X);
        Assert.False(snapshot.IsVisibleIn(new(100, 100)));
    }

    [Theory]
    [InlineData("element-6066-11e4-a52e-4f735466cecf")]
    [InlineData("displayed")]
    [InlineData("rect")]
    [InlineData("text")]
    [InlineData("enabled")]
    public void IncompleteMetadataCannotBecomeASuccessfulVisibilityCheck(string missing)
    {
        var entry = Entry("incomplete");
        entry.Remove(missing);
        Assert.Throws<WebDriverException>(() => NativeElementSnapshot.Decode(new object[] { entry }));
    }

    [Fact]
    public void NonfiniteFramesFailInsteadOfHidingControls()
    {
        var entry = Entry("bad", x: double.NaN);
        Assert.Throws<WebDriverException>(() => NativeElementSnapshot.Decode(new object[] { entry }));
    }

    [Fact]
    public void AnEmptyLookupStaysEmpty() => Assert.Empty(NativeElementSnapshot.Decode(Array.Empty<object>()));

    [Fact]
    public void RealWireJsonUsesTheSameDecoderAsTheDriver()
    {
        var response = Response.FromJson("""
            {"value":[{"element-6066-11e4-a52e-4f735466cecf":"wire-id","displayed":true,"text":"wire text","enabled":true,"rect":{"x":1.25,"y":2,"width":20,"height":30}}]}
            """);
        var snapshot = Assert.Single(NativeElementSnapshot.Decode(response.Value));
        Assert.Equal("wire-id", snapshot.Id);
        Assert.Equal(1.25, snapshot.X);
        Assert.True(snapshot.IsVisibleIn(new(100, 100)));
    }

    [Fact]
    public void StableFramesComeFromThePollSnapshotWithoutARectRequest()
    {
        var executor = new SnapshotExecutor([Entry("collection", x: 10, y: 20, width: 80, height: 40)]);
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());
        var (location, size) = page.WaitForStableFrame("PasukimCollection");
        Assert.Equal(new Point(10, 20), location);
        Assert.Equal(new Size(80, 40), size);
        // Two consecutive identical snapshots prove the frame settled.
        Assert.Equal(2, executor.Lookups);
        Assert.DoesNotContain(DriverCommand.GetElementRect, executor.Commands);
    }

    [Fact]
    public void PollConditionsReadSnapshotGeometryWithoutARectRequest()
    {
        var executor = new SnapshotExecutor([Entry("collection", width: 80)]);
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());
        Assert.NotNull(page.WaitFor("PasukimCollection", element => element.Size.Width >= 50));
        Assert.DoesNotContain(DriverCommand.GetElementRect, executor.Commands);
    }

    [Fact]
    public void ObservationCapturesTheAttributeInsideThePoll()
    {
        var executor = new SnapshotExecutor([Entry("switch")]);
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());
        Assert.True(page.WaitForObservation("DivineNameMaskingSwitch",
            element => new IosPlatformAdapter().IsChecked(element)));
        Assert.Single(executor.Commands, command => command == DriverCommand.GetElementAttribute);
        Assert.Equal(1, executor.Lookups);
    }

    [Fact]
    public void PickerRecoveryLooksUpTheVisibleControlBeforeAnotherDestinationProbe()
    {
        var now = DateTimeOffset.UnixEpoch;
        var lookups = new List<string>();
        SnapshotExecutor? executor = null;
        executor = new SnapshotExecutor([])
        {
            Respond = criteria =>
            {
                lookups.Add((string)criteria!);
                if (executor!.Actions.Count == 0 && criteria is "TextButton")
                {
                    now += TimeSpan.FromSeconds(2);
                }
                if (executor.Actions.Count == 1 && criteria is "PerekPickerPopup")
                {
                    now += TimeSpan.FromSeconds(6);
                }
                return criteria switch
                {
                    "TextButton" when executor.Actions.Count == 1 => new object[] { Entry("picker") },
                    "PerekPickerPopup" when executor.Actions.Count == 2 => new object[] { Entry("popup") },
                    _ => Array.Empty<object>(),
                };
            },
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });

        new PerekPage(driver, new IosPlatformAdapter(), new SnapshotClock(() => now)).OpenPerekPicker();

        Assert.Equal(new[] { "TextButton", "PerekPickerPopup", "TextButton", "PerekPickerPopup" }, lookups);
        Assert.Equal(2, executor.Actions.Count);
    }

    [Fact]
    public void PickerScrollRetriesRecycledAndEmptyRowsWithoutRepeatingTheGesture()
    {
        var reads = 0;
        var gestures = 0;
        var loadingRow = Entry("loading");
        loadingRow["text"] = "";
        var executor = new SnapshotExecutor([])
        {
            Respond = _ => ++reads switch
            {
                1 => throw new StaleElementReferenceException("row recycled"),
                2 => Array.Empty<object>(),
                3 => new object[] { loadingRow },
                4 => new object[] { Entry("קיט") },
                _ => new object[] { Entry("קו"), Entry("קז") }
            }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());

        page.ScrollPickerAwayFrom("קיט", () => gestures++);

        Assert.Equal(5, reads);
        Assert.Equal(2, gestures);
        Assert.Throws<StaleElementReferenceException>(() =>
            page.ScrollPickerAwayFrom("קיט", () => throw new StaleElementReferenceException("gesture failed")));
    }

    [Fact]
    public void EmptyPickerCannotProveTheCurrentChapterScrolledAway()
    {
        var now = DateTimeOffset.UnixEpoch;
        var executor = new SnapshotExecutor([])
        {
            Respond = _ =>
            {
                now += TimeSpan.FromSeconds(21);
                return Array.Empty<object>();
            }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter(), new SnapshotClock(() => now));
        Assert.Throws<WebDriverTimeoutException>(() => page.ScrollPickerAwayFrom("קיט", () => { }));
    }

    private sealed class SnapshotClock(Func<DateTimeOffset> now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now();
    }

    [Theory]
    [InlineData(false, 2)]
    [InlineData(false, 4)]
    [InlineData(true, 3)]
    public void ScrollToStartTapsToolsUsingTheVisibleSnapshot(bool initiallyHidden, int expectedGestures)
    {
        SnapshotExecutor? executor = null;
        executor = new SnapshotExecutor([])
        {
            Respond = criteria => criteria switch
            {
                "ReaderMenuButton" => new object[]
                {
                    Entry("tools", displayed: !initiallyHidden || executor!.Actions.Count > 0,
                        x: 8, y: 72, width: 52, height: 52)
                },
                "ReaderScrollToStart" when executor!.Actions.Count >= expectedGestures - 1
                    => new object[] { Entry("scroll to start") },
                _ => Array.Empty<object>()
            }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        new PerekPage(driver, new IosPlatformAdapter()).ScrollReaderToStart();
        Assert.Equal(expectedGestures, executor.Actions.Count);
        // Only the action in the open sheet uses live hit-testing and geometry.
        Assert.Single(executor.Commands, command => command == DriverCommand.GetElementAttribute);
        Assert.Single(executor.Commands, command => command == DriverCommand.GetElementRect);
        var menuTouch = JsonSerializer.SerializeToElement(executor.Actions[^2]);
        var pointerMove = menuTouch.GetProperty("actions")[0].GetProperty("actions")[0];
        Assert.Equal(34, pointerMove.GetProperty("x").GetInt32());
        Assert.Equal(98, pointerMove.GetProperty("y").GetInt32());
    }

    [Fact]
    public void TapReresolvesATargetRecycledBeforeTheGesture()
    {
        var executor = new SnapshotExecutor([Entry("button")]) { StaleOnRect = 1 };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        new PerekPage(driver, new IosPlatformAdapter()).Tap("CircularMenuButton");
        Assert.Equal(2, executor.Lookups);
        Assert.Equal(2, executor.Commands.Count(command => command == DriverCommand.GetElementRect));
        Assert.Single(executor.Commands, command => command == "actions");
    }

    [Fact]
    public void DismissPerushimSheetDoesNotTapWhenTheSheetIsAlreadyHidden()
    {
        var executor = new SnapshotExecutor([]);
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        new PerekPage(driver, new IosPlatformAdapter()).DismissPerushimSheet();
        Assert.DoesNotContain("actions", executor.Commands);
        Assert.Equal(3, executor.Lookups);
        Assert.Equal("PerushimEmptyState", executor.LastParameters!["value"]);
    }

    [Fact]
    public void DismissPerushimSheetLetsAnInProgressCloseFinish()
    {
        System.Diagnostics.Stopwatch? animation = null;
        var executor = new SnapshotExecutor([])
        {
            Respond = criteria =>
            {
                animation ??= System.Diagnostics.Stopwatch.StartNew();
                return criteria is "PerushimContentViewport" && animation.ElapsedMilliseconds < 250
                    ? new object[] { Entry("closing sheet") }
                    : Array.Empty<object>();
            }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        new PerekPage(driver, new IosPlatformAdapter()).DismissPerushimSheet();
        Assert.DoesNotContain("actions", executor.Commands);
    }

    [Fact]
    public void DismissPerushimSheetRetriesAnInitialStaleObservationAfterSettling()
    {
        var firstObservation = true;
        var executor = new SnapshotExecutor([])
        {
            Respond = _ =>
            {
                if (firstObservation)
                {
                    firstObservation = false;
                    Thread.Sleep(400);
                    throw new StaleElementReferenceException("The sheet changed during the lookup.");
                }
                return Array.Empty<object>();
            }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        new PerekPage(driver, new IosPlatformAdapter()).DismissPerushimSheet();
        Assert.Equal(4, executor.Lookups);
        Assert.DoesNotContain("actions", executor.Commands);
    }

    [Fact]
    public void DismissPerushimSheetUsesBackWhenTheDockIsCoveredAndRetriesAfterTheFirstTapMisses()
    {
        SnapshotExecutor? executor = null;
        executor = new SnapshotExecutor([])
        {
            Respond = criteria => criteria switch
            {
                "TopBarBackButton" => new object[] { Entry("back") },
                "PerushimChevronButton" => throw new InvalidOperationException("The sheet covers the dock."),
                "PerushimEmptyState" => executor!.Commands.Count(command => command == "actions") < 2
                    ? new object[] { Entry("empty state", displayed: false, x: 200) }
                    : Array.Empty<object>(),
                _ => Array.Empty<object>()
            }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        new PerekPage(driver, new IosPlatformAdapter()).DismissPerushimSheet(TimeSpan.FromMilliseconds(300));
        Assert.Equal(2, executor.Commands.Count(command => command == "actions"));
    }

    [Fact]
    public void DismissPerushimSheetStopsAfterThreeMissedTaps()
    {
        var executor = new SnapshotExecutor([])
        {
            Respond = criteria => criteria switch
            {
                "TopBarBackButton" => new object[] { Entry("back") },
                "PerushimContentViewport" => new object[] { Entry("sheet") },
                _ => Array.Empty<object>()
            }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var failure = Assert.Throws<WebDriverTimeoutException>(() =>
            new PerekPage(driver, new IosPlatformAdapter()).DismissPerushimSheet(TimeSpan.FromMilliseconds(200)));
        Assert.Contains("remained attached", failure.Message);
        Assert.Equal(3, executor.Commands.Count(command => command == "actions"));
    }

    [Fact]
    public void DismissPerushimSheetDoesNotRetapWhenTheObservationFails()
    {
        SnapshotExecutor? executor = null;
        executor = new SnapshotExecutor([])
        {
            Respond = criteria => criteria switch
            {
                "TopBarBackButton" => new object[] { Entry("back") },
                "PerushimContentViewport" when !executor!.Commands.Contains("actions") =>
                    new object[] { Entry("sheet") },
                _ => throw new WebDriverTimeoutException("The element observation timed out.")
            }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var failure = Assert.Throws<InvalidOperationException>(() =>
            new PerekPage(driver, new IosPlatformAdapter()).DismissPerushimSheet(TimeSpan.FromMilliseconds(300)));
        Assert.IsType<WebDriverTimeoutException>(failure.InnerException);
        Assert.Single(executor.Commands, command => command == "actions");
    }

    [Fact]
    public void PresentWaitAcceptsAClippedAccessibilitySection()
    {
        // A clipped accessibility section is mounted but reports displayed=false
        // with a center below the window — the gate every WaitFor applies (#3737).
        var executor = new SnapshotExecutor([Entry("section", displayed: false, x: 200)]);
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        new PerekPage(driver, new IosPlatformAdapter()).WaitForPresent("CommentaryTextSection");
        Assert.Equal(1, executor.Lookups);
        Assert.Equal("accessibility id", executor.LastParameters!["using"]);
        Assert.Equal("CommentaryTextSection", executor.LastParameters!["value"]);
    }

    [Fact]
    public void BottomNavigationAssertionsReadEveryFrameFromThePollSnapshots()
    {
        var executor = new SnapshotExecutor([])
        {
            WindowWidth = 320,
            Respond = criteria => criteria switch
            {
                "PerushimChevronButton" => new object[] { Entry("commentary", x: 22, y: 10, width: 72, height: 72) },
                "ArticlesButton" => new object[] { Entry("articles", x: 106, y: 14, width: 58, height: 64) },
                "ReadingTabButton" => new object[] { Entry("reading", x: 166, y: 14, width: 58, height: 64) },
                "TextButton" => new object[] { Entry("picker", x: 236, y: 10, width: 72, height: 72) },
                _ => Array.Empty<object>()
            }
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        new PerekPage(driver, new IosPlatformAdapter()).AssertBottomNavigationLayout();
        Assert.Equal(8, executor.Lookups);
        Assert.DoesNotContain(DriverCommand.GetElementRect, executor.Commands);
        Assert.DoesNotContain(DriverCommand.IsElementEnabled, executor.Commands);
    }

    [Theory]
    [InlineData("PORTRAIT", 0)]
    [InlineData("LANDSCAPE", 1)]
    public void PortraitResetUsesTheActualOrientationAndAvoidsRedundantRotation(string initial, int rotations)
    {
        var executor = new SnapshotExecutor([]) { Orientation = initial };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        MobilePlatformAdapter.EnsurePortrait(driver);
        Assert.Equal(ScreenOrientation.Portrait, driver.Orientation);
        Assert.Equal(rotations, executor.Commands.Count(command => command == "setOrientation"));
    }

    private sealed class SnapshotExecutor(Dictionary<string, object>[] results) : ICommandExecutor
    {
        public List<string> Commands { get; } = [];
        public int Lookups { get; private set; }
        public Dictionary<string, object?>? LastParameters { get; private set; }
        public List<Dictionary<string, object?>> Actions { get; } = [];
        public string? PageSource { get; init; }
        public bool Stale { get; init; }
        public bool StaleOnText { get; init; }
        public int StaleOnRect { get; set; }
        public int TimeoutOnLookup { get; init; }
        public string TimeoutMessage { get; init; } = "The element observation timed out.";
        public Func<object?, object?>? Respond { get; init; }
        public string Orientation { get; set; } = "PORTRAIT";
        public int FrameX { get; set; } = 10;
        public int FrameWidth { get; set; } = 30;
        public int WindowWidth { get; init; } = 100;
        public int WindowHeight { get; init; } = 100;
        public bool TryAddCommand(string name, CommandInfo? info) => true;
        public void Dispose() { }
        public Response Execute(Command command) => ExecuteAsync(command).GetAwaiter().GetResult();
        public Task<Response> ExecuteAsync(Command command)
        {
            Commands.Add(command.Name);
            object? value = null;
            var status = WebDriverResult.Success;
            if (command.Name == DriverCommand.NewSession)
            {
                value = new Dictionary<string, object> { ["platformName"] = "iOS" };
            }
            else if (command.Name == DriverCommand.FindElements)
            {
                LastParameters = command.Parameters;
                Lookups++;
                if (Lookups == TimeoutOnLookup)
                {
                    status = WebDriverResult.Timeout;
                    value = new Dictionary<string, object>
                    {
                        ["message"] = TimeoutMessage
                    };
                }
                else if (Stale)
                {
                    status = WebDriverResult.ObsoleteElement;
                    value = new Dictionary<string, object> { ["message"] = "The native element changed." };
                }
                else
                {
                    value = Respond?.Invoke(command.Parameters["value"])
                        ?? (results.Length == 0
                            ? Array.Empty<object>()
                            : new object[] { results[(Lookups - 1) % results.Length] });
                }
            }
            else if (command.Name == DriverCommand.GetPageSource)
            {
                value = PageSource;
            }
            else if (command.Name == "actions")
            {
                Actions.Add(command.Parameters);
            }
            else if (command.Name == DriverCommand.GetElementRect)
            {
                if (StaleOnRect-- > 0)
                {
                    status = WebDriverResult.ObsoleteElement;
                    value = new Dictionary<string, object>
                    {
                        ["message"] = "The element was recycled before the gesture."
                    };
                }
                else
                {
                    value = new Dictionary<string, object> { ["x"] = FrameX, ["y"] = 20, ["width"] = FrameWidth, ["height"] = 40 };
                }
            }
            else if (command.Name == DriverCommand.GetElementAttribute)
            {
                value = command.Parameters["name"] as string == "value" ? "1" : "true";
            }
            else if (command.Name == DriverCommand.GetWindowRect)
            {
                value = new Dictionary<string, object> { ["x"] = 0, ["y"] = 0, ["width"] = WindowWidth, ["height"] = WindowHeight };
            }
            else if (command.Name == DriverCommand.GetElementText)
            {
                if (StaleOnText)
                {
                    status = WebDriverResult.ObsoleteElement;
                    value = new Dictionary<string, object> { ["message"] = "The native element was recycled after lookup." };
                }
                else
                {
                    value = "live text after lookup";
                }
            }
            else if (command.Name == DriverCommand.IsElementEnabled)
            {
                value = false;
            }
            else if (command.Name == DriverCommand.IsElementDisplayed)
            {
                value = false;
            }
            else if (command.Name == "getOrientation")
            {
                value = Orientation;
            }
            else if (command.Name == "setOrientation")
            {
                Orientation = (string)command.Parameters["orientation"]!;
            }
            return Task.FromResult(new Response("snapshot-session", value, status));
        }
    }
}
