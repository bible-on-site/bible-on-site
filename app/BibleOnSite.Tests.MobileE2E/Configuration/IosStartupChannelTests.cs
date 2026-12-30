using BibleOnSite.Tests.MobileE2E.Pages;
using BibleOnSite.Tests.MobileE2E.Platforms;
using OpenQA.Selenium;
using OpenQA.Selenium.Appium;
using OpenQA.Selenium.Appium.Android;
using Xunit;

namespace BibleOnSite.Tests.MobileE2E.Configuration;

// Issue #3379: a slow iOS terminate left WebDriverAgent's automation session
// bound to the dead process. The relaunch reported success and snapshot
// lookups resolved the new app's tree, while every live attribute read
// faulted — the reader looked loaded and enabled but hittable polled false
// forever. Startup now proves the live channel and relaunches once to re-pin.
[Trait("Category", "Unit")]
public sealed class IosStartupChannelTests
{
    private readonly List<string> _log = [];
    private readonly string _artifacts = Path.Join(Path.GetTempPath(), $"e2e-{Guid.NewGuid():N}");

    [Fact]
    public void StaleAutomationChannelRepinsWithOneAdditionalLaunch()
    {
        var executor = new ChannelExecutor("iOS") { Faulted = true };
        var session = CreateIosSession(executor);
        var test = new ChannelDeviceTest(new ListOutput(_log), session, clock: executor.Clock);

        test.ConnectNow();

        Assert.Equal(2, session.Acquisitions);
        Assert.Equal(2, executor.Launches);
        Assert.Equal(2, executor.Terminations);
        Assert.Single(executor.Commands, command => command == "actions");
        Assert.NotNull(test.StartupPage);
        Assert.Contains(_log, line => line.Contains("stayed bound to the terminated process"));
        Assert.DoesNotContain(_log, line => line.Contains("still faults"));
    }

    [Fact]
    public void HealthyChannelKeepsTheSingleStartupAcquire()
    {
        var executor = new ChannelExecutor("iOS");
        var session = CreateIosSession(executor);
        var test = new ChannelDeviceTest(new ListOutput(_log), session, clock: executor.Clock);

        test.ConnectNow();

        Assert.Equal(1, session.Acquisitions);
        Assert.Equal(1, executor.Launches);
        Assert.Equal(new[] { "HomeDailyPerek", "PerekSource" }, executor.Locators);
        Assert.Equal("home-1", Assert.Single(executor.HittableIds));
        AssertTappedHomeAt(executor, 201);
        Assert.DoesNotContain(_log, line => line.Contains("stayed bound"));
    }

    [Fact]
    public void SlowFirstHomeLookupOverlapsReaderReadiness()
    {
        var executor = new ChannelExecutor("iOS") { FirstHomeLookupCost = TimeSpan.FromSeconds(30) };
        var session = CreateIosSession(executor);
        TimeSpan WaitForReaderReady(TimeSpan budget)
        {
            // The app's independent startup settles fifteen seconds into the
            // first Home observation. A probe invoked before that observation
            // waits; one invoked after the slow lookup observes it complete.
            var readyAt = executor.FirstHomeLookupStartedAt?.AddSeconds(15)
                ?? executor.Clock.GetUtcNow().AddSeconds(15);
            if (executor.Clock.GetUtcNow() < readyAt)
            {
                executor.Clock.Advance(readyAt - executor.Clock.GetUtcNow());
            }
            return budget;
        }
        var test = new ChannelDeviceTest(new ListOutput(_log), session, instrumented: true,
            clock: executor.Clock, waitForReaderReady: WaitForReaderReady);

        test.ConnectNow();

        Assert.Equal(1, session.Acquisitions);
        Assert.Equal(new[] { "HomeDailyPerek", "PerekSource" }, executor.Locators);
        Assert.Equal("home-1", Assert.Single(executor.HittableIds));
        AssertTappedHomeAt(executor, 201);
    }

    [Fact]
    public void AnExhaustedStartupBudgetKeepsTheDeadlineFailure()
    {
        var executor = new ChannelExecutor("iOS")
        {
            FirstHomeLookupCost = TimeSpan.FromSeconds(43),
            HittableCost = TimeSpan.FromMilliseconds(2500),
        };
        var session = CreateIosSession(executor);
        var readinessProbes = 0;
        TimeSpan WaitForReaderReady(TimeSpan budget)
        {
            readinessProbes++;
            return budget;
        }
        var test = new ChannelDeviceTest(new ListOutput(_log), session, instrumented: true,
            clock: executor.Clock, waitForReaderReady: WaitForReaderReady);

        Assert.Throws<WebDriverTimeoutException>(test.ConnectNow);

        Assert.Equal("home-1", Assert.Single(executor.HittableIds));
        Assert.Equal(0, readinessProbes);
        Assert.Empty(executor.Taps);
    }

    [Fact]
    public void AStaleHomeHandleRefreshesTheTapFrameWithoutRecoveringTheSession()
    {
        var executor = new ChannelExecutor("iOS") { StaleFirstHomeHandle = true, StallStaleRead = true };
        var session = CreateIosSession(executor);
        var test = new ChannelDeviceTest(new ListOutput(_log), session, clock: executor.Clock);

        test.ConnectNow();

        Assert.Equal(1, session.Acquisitions);
        Assert.Equal(new[] { "HomeDailyPerek", "HomeDailyPerek", "PerekSource" }, executor.Locators);
        Assert.Equal(new[] { "home-1", "home-2" }, executor.HittableIds);
        AssertTappedHomeAt(executor, 211);
    }

    [Fact]
    public void ExpiredStartupBudgetDoesNotUseTheAcceptedTapFrame()
    {
        var executor = new ChannelExecutor("iOS");
        using var driver = new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" });
        var page = new PerekPage(driver, new IosPlatformAdapter());
        var frame = Assert.IsType<System.Drawing.Rectangle>(page.WaitForIosHomeTapTarget(
            DateTime.UtcNow.AddSeconds(45), TimeSpan.FromSeconds(5)));

        Assert.Throws<WebDriverTimeoutException>(() => page.OpenIosStartupReader(frame, DateTime.UtcNow));

        Assert.Equal("HomeDailyPerek", Assert.Single(executor.Locators));
        Assert.Empty(executor.Taps);
    }

    private static void AssertTappedHomeAt(ChannelExecutor executor, int x)
    {
        Assert.DoesNotContain(DriverCommand.GetElementRect, executor.Commands);
        var sequence = Assert.Single(executor.Taps);
        var actions = Assert.IsAssignableFrom<IEnumerable<object>>(sequence["actions"]);
        var move = Assert.IsType<Dictionary<string, object>>(actions.First());
        Assert.Equal("viewport", move["origin"]);
        Assert.Equal(x, move["x"]);
        Assert.Equal(465, move["y"]);
    }

    [Fact]
    public void ChannelRepairCarriesAFreshLaunchIdentity()
    {
        var executor = new ChannelExecutor("iOS") { Faulted = true };
        var session = CreateIosSession(executor);
        var test = new ChannelDeviceTest(new ListOutput(_log), session, instrumented: true, clock: executor.Clock);

        test.ConnectNow();

        var first = Assert.IsAssignableFrom<IReadOnlyDictionary<string, string>>(session.Environments[0]);
        var second = Assert.IsAssignableFrom<IReadOnlyDictionary<string, string>>(session.Environments[1]);
        Assert.True(Guid.TryParseExact(first[ReaderStartupReadiness.LaunchIdEnvironmentVariable], "D", out _));
        Assert.True(Guid.TryParseExact(second[ReaderStartupReadiness.LaunchIdEnvironmentVariable], "D", out _));
        Assert.NotEqual(first[ReaderStartupReadiness.LaunchIdEnvironmentVariable],
            second[ReaderStartupReadiness.LaunchIdEnvironmentVariable]);
        Assert.Equal(2, executor.Launches);
        // Re-pinning only works through a real process replacement: the
        // recovery acquire must not be eligible for the environment-matching
        // soft reset (#4557), which would re-navigate the very process whose
        // binding is stale.
        Assert.Equal(1, session.Invalidations);
    }

    [Fact]
    public void FreshProcessReconnectInvalidatesBeforeAcquiring()
    {
        var executor = new ChannelExecutor("iOS");
        var session = CreateIosSession(executor);
        var test = new ChannelDeviceTest(new ListOutput(_log), session, clock: executor.Clock);

        test.ReconnectFreshNow();

        // Relaunch-semantic scenarios prove persistence or cold-start
        // recomposition only when the process actually restarts: invalidating
        // after the acquire would leave the environment-matching soft reset
        // re-navigating the very process under test.
        Assert.Equal(1, session.Invalidations);
        Assert.Equal(1, Assert.Single(session.InvalidationsAtAcquire));
    }

    [Fact]
    public void ChannelStillFaultingAfterRepairFailsTheConnect()
    {
        var executor = new ChannelExecutor("iOS") { Faulted = true, StaysFaulted = true };
        var session = CreateIosSession(executor);
        var test = new ChannelDeviceTest(new ListOutput(_log), session, clock: executor.Clock);

        // Snapshot-only scenarios must not report green on a reader nothing
        // can tap; the connect fails once the bounded repair is exhausted.
        var failure = Assert.ThrowsAny<Xunit.Sdk.XunitException>(test.ConnectNow);

        Assert.Equal(2, session.Acquisitions);
        Assert.Equal(2, executor.Launches);
        Assert.Contains("still faults through a second launch", failure.Message);
        Assert.DoesNotContain("actions", executor.Commands);
    }

    [Fact]
    public void LandscapeStartupStillRepairsTheFaultedChannel()
    {
        var executor = new ChannelExecutor("iOS") { Faulted = true, Orientation = "LANDSCAPE" };
        var session = CreateIosSession(executor);
        var test = new ChannelDeviceTest(new ListOutput(_log), session, clock: executor.Clock);

        test.ConnectNow();

        Assert.Equal(2, session.Acquisitions);
        Assert.Contains(executor.Commands, command => command == "setOrientation");
        Assert.Equal(2, executor.Launches);
    }

    [Fact]
    public void AndroidStartupNeverProbesTheLiveAttributeChannel()
    {
        var executor = new ChannelExecutor("Android");
        var session = new ChannelSession(_artifacts,
            new AndroidDriver(executor, new AppiumOptions { PlatformName = "Android" }),
            new AndroidPlatformAdapter());
        var test = new ChannelDeviceTest(new ListOutput(_log), session, clock: executor.Clock);

        test.ConnectNow();

        Assert.Equal(1, session.Acquisitions);
        Assert.DoesNotContain(executor.Commands, command => command == DriverCommand.GetElementAttribute);
        Assert.DoesNotContain(_log, line => line.Contains("stayed bound"));
    }

    private ChannelSession CreateIosSession(ChannelExecutor executor) => new(_artifacts,
        new IosSnapshotDriver(executor, new AppiumOptions { PlatformName = "iOS" }),
        new IosPlatformAdapter());

    private sealed class ChannelSession(string artifacts, AppiumDriver driver, MobilePlatformAdapter adapter)
        : IMobileDeviceSession
    {
        public MobilePlatformAdapter Adapter { get; } = adapter;
        public MobileTestConfiguration Configuration { get; } = new(
            adapter is IosPlatformAdapter ? MobilePlatform.IOS : MobilePlatform.Android,
            "/test/app", "unit-device", artifacts, new Uri("http://127.0.0.1:4723"));
        public AppiumDriver? Driver => _driver;
        public bool LastAcquireSoftReset => false;
        public int Invalidations { get; private set; }
        public void InvalidateProcessEnvironment() => Invalidations++;
        private readonly AppiumDriver _driver = driver;
        public List<IReadOnlyDictionary<string, string>?> Environments { get; } = [];
        public List<int> InvalidationsAtAcquire { get; } = [];
        public int Acquisitions => Environments.Count;
        public void Acquire(IReadOnlyDictionary<string, string>? environment)
        {
            Environments.Add(environment);
            InvalidationsAtAcquire.Add(Invalidations);
            Adapter.RestartApp(_driver, environment);
        }
    }

    private sealed class ChannelDeviceTest(ITestOutputHelper output, IMobileDeviceSession session,
        TimeProvider clock, bool instrumented = false, Func<TimeSpan, TimeSpan>? waitForReaderReady = null)
        : MobileDeviceTest(output, session)
    {
        protected override bool InstrumentedStartup => instrumented;
        protected override TimeProvider Clock => clock;
        protected override TimeSpan WaitForReaderReady(string launchId, TimeSpan budget)
        {
            Assert.True(Guid.TryParseExact(launchId, "D", out _),
                "an instrumented launch carries a canonical launch id");
            return waitForReaderReady?.Invoke(budget) ?? budget;
        }
        protected override TimeSpan LiveChannelProbe => TimeSpan.FromMilliseconds(700);
        public PerekPage StartupPage => Page;
        public void ConnectNow() => Connect();
        public void ReconnectFreshNow() => ReconnectWithFreshProcess();
    }

    private sealed class ListOutput(List<string> lines) : ITestOutputHelper
    {
        public string Output => string.Join("\n", lines);
        public void Write(string message) => lines.Add(message);
        public void Write(string format, params object[] args) => lines.Add(string.Format(format, args));
        public void WriteLine(string message) => lines.Add(message);
        public void WriteLine(string format, params object[] args) => lines.Add(string.Format(format, args));
    }

    private sealed class ChannelClock : TimeProvider
    {
        private DateTimeOffset _now = DateTimeOffset.UnixEpoch;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan duration) => _now += duration;
    }

    // Home and the reader remain visible in snapshots. Only the live Home
    // tap is faulted until the automation session is re-pinned.
    private sealed class ChannelExecutor(string platformName) : ICommandExecutor
    {
        public ChannelClock Clock { get; } = new();
        public bool Faulted { get; set; }
        public bool StaysFaulted { get; init; }
        public bool StaleFirstHomeHandle { get; init; }
        public bool StallStaleRead { get; init; }
        public TimeSpan FirstHomeLookupCost { get; init; }
        public TimeSpan HittableCost { get; init; }
        public DateTimeOffset? FirstHomeLookupStartedAt { get; private set; }
        public string Orientation { get; set; } = "PORTRAIT";
        public List<string> Commands { get; } = [];
        public List<string> Locators { get; } = [];
        public List<string> HittableIds { get; } = [];
        public List<Dictionary<string, object>> Taps { get; } = [];
        public int Launches { get; private set; }
        public int Terminations { get; private set; }
        private int _homeLookups;
        private readonly Dictionary<string, CommandInfo> _commands = [];
        public bool TryAddCommand(string name, CommandInfo? info) =>
            info != null && _commands.TryAdd(name, info);
        public void Dispose() => _commands.Clear();
        public Response Execute(Command command) => ExecuteAsync(command).GetAwaiter().GetResult();
        public Task<Response> ExecuteAsync(Command command)
        {
            Commands.Add(command.Name);
            Clock.Advance(TimeSpan.FromMilliseconds(100));
            object? value = null;
            var status = WebDriverResult.Success;
            if (command.Name == DriverCommand.NewSession)
            {
                value = new Dictionary<string, object> { ["platformName"] = platformName };
            }
            else if (command.Name == "terminateApp")
            {
                Terminations++;
                value = true;
            }
            else if (command.Name == DriverCommand.ExecuteScript)
            {
                Assert.Equal("mobile: launchApp", command.Parameters["script"]);
                // The incident's stale binding survives the launch that created
                // it; only the recovery launch re-pins the automation session.
                Launches++;
                if (Launches > 1 && !StaysFaulted)
                {
                    Faulted = false;
                }
            }
            else if (command.Name == DriverCommand.FindElements)
            {
                var locator = (string)command.Parameters["value"]!;
                Locators.Add(locator);
                var home = locator == "HomeDailyPerek";
                if (home)
                {
                    FirstHomeLookupStartedAt ??= Clock.GetUtcNow();
                    Clock.Advance(FirstHomeLookupCost);
                    _homeLookups++;
                }
                value = platformName == "iOS"
                    ? new object[]
                    {
                        new Dictionary<string, object>
                        {
                            ["element-6066-11e4-a52e-4f735466cecf"] = home ? $"home-{_homeLookups}" : "source",
                            ["displayed"] = true,
                            ["text"] = "מלכים ב ז",
                            ["enabled"] = true,
                            ["rect"] = home ? new Dictionary<string, object>
                            {
                                ["x"] = StaleFirstHomeHandle && _homeLookups > 1 ? 32 : 22,
                                ["y"] = 345, ["width"] = 358, ["height"] = 241
                            } : new Dictionary<string, object>
                            {
                                ["x"] = 52, ["y"] = 68, ["width"] = 238, ["height"] = 44
                            }
                        }
                    }
                    : new object[]
                    {
                        new Dictionary<string, object>
                        {
                            ["element-6066-11e4-a52e-4f735466cecf"] = "source"
                        }
                    };
            }
            else if (command.Name == DriverCommand.GetElementAttribute && (string)command.Parameters["name"]! == "hittable")
            {
                var id = (string)command.Parameters["id"]!;
                HittableIds.Add(id);
                Clock.Advance(HittableCost);
                if (StaleFirstHomeHandle && id == "home-1")
                {
                    if (StallStaleRead)
                    {
                        // With the retry poll's own 200ms sleep, this host stall exhausts a wall-clock 700ms probe.
                        Thread.Sleep(600);
                    }
                    status = WebDriverResult.ObsoleteElement;
                    value = new Dictionary<string, object> { ["message"] = "The Home tile was replaced." };
                }
                else
                {
                    value = Faulted ? "false" : "true";
                }
            }
            else if (command.Name == DriverCommand.Actions)
            {
                Taps.AddRange(((IEnumerable<object>)command.Parameters["actions"]!).Cast<Dictionary<string, object>>());
            }
            else if (command.Name == DriverCommand.GetElementText)
            {
                value = "מלכים ב ז";
            }
            else if (command.Name == DriverCommand.IsElementDisplayed || command.Name == DriverCommand.IsElementEnabled)
            {
                value = true;
            }
            else if (command.Name == DriverCommand.GetElementRect)
            {
                value = new Dictionary<string, object>
                {
                    ["x"] = 52, ["y"] = 68, ["width"] = 238, ["height"] = 44
                };
            }
            else if (command.Name == DriverCommand.GetWindowRect)
            {
                value = new Dictionary<string, object>
                {
                    ["x"] = 0, ["y"] = 0, ["width"] = 402, ["height"] = 874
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
            return Task.FromResult(new Response("channel-session", value, status));
        }
    }
}
