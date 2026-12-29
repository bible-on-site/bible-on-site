using BibleOnSite.Tests.MobileE2E.Pages;
using BibleOnSite.Tests.MobileE2E.Platforms;
using OpenQA.Selenium;
using OpenQA.Selenium.Appium;
using Xunit;

namespace BibleOnSite.Tests.MobileE2E.Configuration;

[Trait("Category", "Unit")]
public sealed class AndroidAccessibilityFlakeTests
{
    private const string RootAccessibilityTimeoutMessage =
        "Timed out after 10155ms waiting for the root AccessibilityNodeInfo in the active window. " +
        "Make sure the active window is not constantly hogging the main UI thread (e.g. the application " +
        "is being idle long enough), so the accessibility manager could do its work";

    [Fact]
    public void WaitForHomeRetriesUiAutomator2RootAccessibilityTimeoutWithinExistingDeadline()
    {
        var executor = new AccessibilityFlakeExecutor(failFirstFindElementsWithRootTimeout: true);
        using var driver = new AndroidTimedDriver(executor, new AppiumOptions { PlatformName = "Android" });
        var page = new PerekPage(driver, new AndroidPlatformAdapter());

        page.WaitForHome(TimeSpan.FromSeconds(5));

        Assert.Equal(2, executor.FindElementsCount);
    }

    [Fact]
    public void AndroidTimedDriverTranslatesRootAccessibilityTimeoutToWebDriverTimeoutException()
    {
        var executor = new AccessibilityFlakeExecutor(failAllFindElementsWithRootTimeout: true);
        using var driver = new AndroidTimedDriver(executor, new AppiumOptions { PlatformName = "Android" });

        var thrown = Assert.Throws<WebDriverTimeoutException>(
            () => driver.FindElements(By.Id("com.tanah.daily929:id/HomeDailyCard")));

        Assert.Contains("waiting for the root AccessibilityNodeInfo in the active window", thrown.Message);
        Assert.IsType<UnknownErrorException>(thrown.InnerException);
    }

    [Fact]
    public void AndroidTimedDriverDoesNotTranslateUnrelatedOrDeadSessionUnknownErrors()
    {
        Assert.False(AndroidTimedDriver.IsTransientAccessibilityRootTimeout(
            new UnknownErrorException("An unknown server-side error occurred while processing the command.")));
        Assert.False(AndroidTimedDriver.IsTransientAccessibilityRootTimeout(
            new UnknownErrorException(
                "Could not proxy command to the remote server. Original error: socket hang up; " +
                RootAccessibilityTimeoutMessage)));
    }

    [Fact]
    public void ScrollPickerAwayFromRetriesTransientRootAccessibilityTimeoutWithoutReflicking()
    {
        var executor = new AccessibilityFlakeExecutor(
            failFirstFindElementsWithRootTimeout: true,
            elementText: "א");
        using var driver = new AndroidTimedDriver(executor, new AppiumOptions { PlatformName = "Android" });
        var page = new PerekPage(driver, new AndroidPlatformAdapter());
        var flicks = 0;

        page.ScrollPickerAwayFrom("קיט", () => flicks++);

        Assert.Equal(1, flicks);
        Assert.Equal(2, executor.FindElementsCount);
    }

    [Fact]
    public void RenderedElementsOnAndroidRetriesStaleElementSnapshotAndReturnsFreshRows()
    {
        var executor = new AccessibilityFlakeExecutor(
            staleDisplayedAttempts: 1,
            elementText: "קיט");
        using var driver = new AndroidTimedDriver(executor, new AppiumOptions { PlatformName = "Android" });
        var page = new PerekPage(driver, new AndroidPlatformAdapter());

        var rows = page.RenderedElements("PickerPerekItem");

        var row = Assert.Single(rows);
        Assert.Equal("קיט", row.Text);
        Assert.Equal(2, executor.FindElementsCount);
    }

    [Fact]
    public void RenderedElementsOnAndroidPropagatesStaleElementAfterBoundedRetries()
    {
        var executor = new AccessibilityFlakeExecutor(
            staleDisplayedAttempts: 10,
            elementText: "קיט");
        using var driver = new AndroidTimedDriver(executor, new AppiumOptions { PlatformName = "Android" });
        var page = new PerekPage(driver, new AndroidPlatformAdapter());

        Assert.Throws<StaleElementReferenceException>(() => page.RenderedElements("PickerPerekItem"));
        Assert.Equal(3, executor.FindElementsCount);
    }

    [Fact]
    public void RenderedElementsOnAndroidStopsRetryingOnceDeadlineElapses()
    {
        var executor = new AccessibilityFlakeExecutor(
            staleDisplayedAttempts: 1,
            elementText: "קיט");
        using var driver = new AndroidTimedDriver(executor, new AppiumOptions { PlatformName = "Android" });
        var page = new PerekPage(driver, new AndroidPlatformAdapter());
        var elapsedDeadline = DateTime.UtcNow.AddSeconds(-1);

        Assert.Throws<StaleElementReferenceException>(
            () => page.RenderedElements("PickerPerekItem", elapsedDeadline));
        Assert.Equal(1, executor.FindElementsCount);
    }

    private sealed class AccessibilityFlakeExecutor(
        bool failFirstFindElementsWithRootTimeout = false,
        bool failAllFindElementsWithRootTimeout = false,
        int staleDisplayedAttempts = 0,
        string elementText = "היום") : ICommandExecutor
    {
        private readonly Dictionary<string, CommandInfo> _commands = [];
        private int _displayedCalls;

        public int FindElementsCount { get; private set; }

        public bool TryAddCommand(string name, CommandInfo? info) =>
            info != null && _commands.TryAdd(name, info);

        public void Dispose() => _commands.Clear();

        public Response Execute(Command command) => ExecuteAsync(command).GetAwaiter().GetResult();

        public Task<Response> ExecuteAsync(Command command)
        {
            if (command.Name == DriverCommand.NewSession)
            {
                return Task.FromResult(new Response("android-flake-session",
                    new Dictionary<string, object> { ["platformName"] = "Android" },
                    WebDriverResult.Success));
            }

            if (command.Name == DriverCommand.FindElements)
            {
                FindElementsCount++;
                if (failAllFindElementsWithRootTimeout
                    || (failFirstFindElementsWithRootTimeout && FindElementsCount == 1))
                {
                    return Task.FromResult(ErrorResponse(WebDriverResult.UnknownError, "unknown error", RootAccessibilityTimeoutMessage));
                }

                return Task.FromResult(new Response("android-flake-session",
                    new object[]
                    {
                        new Dictionary<string, object>
                        {
                            ["element-6066-11e4-a52e-4f735466cecf"] = $"wire-element-{FindElementsCount}",
                        },
                    },
                    WebDriverResult.Success));
            }

            if (command.Name == DriverCommand.IsElementDisplayed)
            {
                _displayedCalls++;
                if (_displayedCalls <= staleDisplayedAttempts)
                {
                    return Task.FromResult(ErrorResponse(WebDriverResult.ObsoleteElement, "stale element reference",
                        "Cached elements 'By.AndroidPredicate: resource-id == 'com.tanah.daily929:id/PickerPerekItem'' do not exist in DOM anymore"));
                }

                return Task.FromResult(new Response("android-flake-session", true, WebDriverResult.Success));
            }

            if (command.Name == DriverCommand.IsElementEnabled)
            {
                return Task.FromResult(new Response("android-flake-session", true, WebDriverResult.Success));
            }

            if (command.Name == DriverCommand.GetElementText)
            {
                return Task.FromResult(new Response("android-flake-session", elementText, WebDriverResult.Success));
            }

            if (command.Name == DriverCommand.GetElementRect)
            {
                return Task.FromResult(new Response("android-flake-session",
                    new Dictionary<string, object> { ["x"] = 20, ["y"] = 100, ["width"] = 200, ["height"] = 60 },
                    WebDriverResult.Success));
            }

            if (command.Name == DriverCommand.GetWindowRect)
            {
                return Task.FromResult(new Response("android-flake-session",
                    new Dictionary<string, object> { ["x"] = 0, ["y"] = 0, ["width"] = 1080, ["height"] = 2400 },
                    WebDriverResult.Success));
            }

            return Task.FromResult(new Response("android-flake-session", null, WebDriverResult.Success));
        }

        private static Response ErrorResponse(WebDriverResult status, string error, string message) =>
            new("android-flake-session",
                new Dictionary<string, object>
                {
                    ["error"] = error,
                    ["message"] = message,
                },
                status);
    }
}
