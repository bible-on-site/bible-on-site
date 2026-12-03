using System.Drawing;
using BibleOnSite.Tests.MobileE2E.Pages;
using BibleOnSite.Tests.MobileE2E.Platforms;
using OpenQA.Selenium;
using OpenQA.Selenium.Appium;
using Xunit;

namespace BibleOnSite.Tests.MobileE2E.Configuration;

// The telemetry buffers are process-wide; dumping in parallel would let one
// case consume another's entries. Not the device collection — it creates a
// real session fixture.
[CollectionDefinition("Telemetry", DisableParallelization = true)]
public sealed class TelemetryCollection;

[Trait("Category", "Unit")]
[Collection("Telemetry")]
public sealed class DriverTelemetryTests
{
    [Fact]
    public void WindowSizeIsReadFromTheDeviceOncePerDriver()
    {
        var executor = new Executor();
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        Assert.Equal(100, DriverTelemetry.WindowSize(driver).Width);
        Assert.Equal(100, DriverTelemetry.WindowSize(driver).Height);
        Assert.Single(executor.Commands, command => command == DriverCommand.GetWindowRect);
    }

    [Fact]
    public void SetOrientationInvalidatesTheWindowAndTracksTheOrientation()
    {
        var executor = new Executor();
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        DriverTelemetry.WindowSize(driver);
        driver.Orientation = ScreenOrientation.Landscape;
        // The orientation write is observed, so the next read does not re-query.
        Assert.Equal(ScreenOrientation.Landscape, DriverTelemetry.Orientation(driver));
        Assert.Single(executor.Commands, command => command == "setOrientation");
        Assert.DoesNotContain("getOrientation", executor.Commands);
        // Rotating resizes the window, so the next read must hit the device again.
        Assert.Equal(200, DriverTelemetry.WindowSize(driver).Width);
        Assert.Equal(2, executor.Commands.Count(command => command == DriverCommand.GetWindowRect));
    }

    [Fact]
    public void EnsurePortraitQueriesTheOrientationAtMostOncePerDriver()
    {
        var executor = new Executor();
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        MobilePlatformAdapter.EnsurePortrait(driver);
        MobilePlatformAdapter.EnsurePortrait(driver);
        Assert.Single(executor.Commands, command => command == "getOrientation");
        Assert.DoesNotContain("setOrientation", executor.Commands);
    }

    [Fact]
    public void EnsurePortraitStillRotatesAnUncachedLandscapeDriver()
    {
        var executor = new Executor { Orientation = "LANDSCAPE" };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        MobilePlatformAdapter.EnsurePortrait(driver);
        MobilePlatformAdapter.EnsurePortrait(driver);
        Assert.Single(executor.Commands, command => command == "getOrientation");
        Assert.Single(executor.Commands, command => command == "setOrientation");
        Assert.Equal("PORTRAIT", executor.Orientation);
    }

    [Theory]
    [InlineData(402, 874, "PORTRAIT", 0, 0, 1)]
    [InlineData(874, 402, "LANDSCAPE", 0, 1, 2)]
    [InlineData(874, 874, "LANDSCAPE", 1, 1, 2)]
    [InlineData(0, 874, "PORTRAIT", 1, 0, 2)]
    public void StartupPortraitSharesUsableViewportAndStillCorrectsLandscape(int width, int height,
        string orientation, int orientationReads, int rotations, int viewportReads)
    {
        var portrait = new Size(402, 874);
        var executor = new Executor
        {
            Orientation = orientation,
            FirstViewport = new Size(width, height),
            LaterViewport = portrait,
        };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });

        MobilePlatformAdapter.EnsurePortrait(driver, useViewportWhenUnknown: true);

        Assert.Equal(portrait, DriverTelemetry.WindowSize(driver));
        Assert.Equal(ScreenOrientation.Portrait, DriverTelemetry.Orientation(driver));
        Assert.Equal(orientationReads, executor.Commands.Count(command => command == "getOrientation"));
        Assert.Equal(rotations, executor.Commands.Count(command => command == "setOrientation"));
        Assert.Equal(viewportReads, executor.Commands.Count(command => command == DriverCommand.GetWindowRect));
    }

    [Fact]
    public void StartupViewportCommandFailureEscapesWithoutASecondNativeRequest()
    {
        var failure = new WebDriverTimeoutException(
            "The driver did not receive any response from the 'getWindowRect' command within 120000 ms");
        var executor = new Executor { ViewportFailure = failure };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });

        Assert.Same(failure, Assert.Throws<WebDriverTimeoutException>(() =>
            MobilePlatformAdapter.EnsurePortrait(driver, useViewportWhenUnknown: true)));
        Assert.Single(executor.Commands, command => command == DriverCommand.GetWindowRect);
        Assert.DoesNotContain("getOrientation", executor.Commands);
        Assert.DoesNotContain("setOrientation", executor.Commands);
    }

    [Fact]
    public void DriverCommandsAccumulateIntoTheScenarioProfile()
    {
        var executor = new Executor();
        DriverTelemetry.Reset();
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        DriverTelemetry.WindowSize(driver);
        driver.FindElements(MobileBy.AccessibilityId("PasukText"));
        var dump = DriverTelemetry.Dump();
        Assert.Contains(DriverCommand.GetWindowRect, dump);
        Assert.Contains(DriverCommand.FindElements, dump);
    }

    [Fact]
    public void HittableFromTheLookupFeedsCanTapWithoutARoundTrip()
    {
        var executor = new Executor { Hittable = true };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());
        var element = page.WaitFor("SearchResultTitle", new IosPlatformAdapter().CanTap);
        Assert.NotNull(element);
        Assert.DoesNotContain(executor.Commands, command => command == DriverCommand.GetElementAttribute);
    }

    [Fact]
    public void MissingHittableInTheLookupFallsBackToTheLiveAttributeRead()
    {
        // Strip the key entirely so the poll's CanTap must ask the driver.
        var executor = new Executor { StripHittable = true };
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());
        page.WaitFor("SearchResultTitle", new IosPlatformAdapter().CanTap);
        Assert.Single(executor.Commands, command => command == DriverCommand.GetElementAttribute);
    }

    private sealed class Executor : ICommandExecutor
    {
        public List<string> Commands { get; } = [];
        public string Orientation { get; set; } = "PORTRAIT";
        public bool StripHittable { get; set; }
        public bool Hittable { get; set; }
        public Size FirstViewport { get; init; } = new(100, 100);
        public Size LaterViewport { get; init; } = new(200, 100);
        public WebDriverException? ViewportFailure { get; init; }
        private int _windowReads;
        public Dictionary<string, CommandInfo?> Registered { get; } = [];
        public bool TryAddCommand(string name, CommandInfo? info) => Registered.TryAdd(name, info);
        public void Dispose() { /* The fake owns no resources. */ }
        public Task<Response> ExecuteAsync(Command command) => Task.FromResult(Execute(command));
        public Response Execute(Command command)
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
                var element = new Dictionary<string, object>
                {
                    ["element-6066-11e4-a52e-4f735466cecf"] = "el",
                    ["displayed"] = true,
                    ["text"] = "el",
                    ["enabled"] = true,
                    ["rect"] = new Dictionary<string, object>
                    {
                        ["x"] = 1,
                        ["y"] = 1,
                        ["width"] = 10,
                        ["height"] = 10
                    }
                };
                if (!StripHittable)
                {
                    element["hittable"] = Hittable;
                }
                value = new object[] { element };
            }
            else if (command.Name == DriverCommand.GetElementAttribute)
            {
                value = "true";
            }
            else if (command.Name == DriverCommand.GetWindowRect)
            {
                if (ViewportFailure is { } failure)
                {
                    throw failure;
                }
                var bounds = _windowReads++ == 0 ? FirstViewport : LaterViewport;
                value = new Dictionary<string, object>
                {
                    ["x"] = 0, ["y"] = 0, ["width"] = bounds.Width, ["height"] = bounds.Height,
                };
            }
            else if (command.Name == "getOrientation")
            {
                value = Orientation;
            }
            else if (command.Name == "setOrientation")
            {
                Orientation = (string)command.Parameters["orientation"]!;
            }
            return new Response("telemetry-session", value, status);
        }
    }
}
