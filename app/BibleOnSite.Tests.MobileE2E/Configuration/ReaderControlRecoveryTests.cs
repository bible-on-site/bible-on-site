using BibleOnSite.Tests.MobileE2E.Pages;
using BibleOnSite.Tests.MobileE2E.Platforms;
using OpenQA.Selenium;
using OpenQA.Selenium.Appium;
using OpenQA.Selenium.Appium.Android;
using Xunit;

namespace BibleOnSite.Tests.MobileE2E.Configuration;

[Trait("Category", "Unit")]
public sealed class ReaderControlRecoveryTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void SearchAcceptsALateOpeningWithoutTappingAgain(bool opensDuringControlLookup)
    {
        var executor = new ReaderExecutor(opensDuringControlLookup: opensDuringControlLookup);
        using var driver = new AndroidDriver(executor, new AppiumOptions { PlatformName = "Android" });
        new PerekPage(driver, new AndroidPlatformAdapter(), executor.Clock).OpenReaderSearch();

        Assert.True(executor.SearchOpen);
        Assert.Equal(1, executor.Drags);
        Assert.Equal(1, executor.Taps);
    }

    [Fact]
    public void SearchStillTapsTheRevealedControlWhenTheOriginalWasHidden()
    {
        var executor = new ReaderExecutor(controlStartsHidden: true);
        using var driver = new AndroidDriver(executor, new AppiumOptions { PlatformName = "Android" });
        new PerekPage(driver, new AndroidPlatformAdapter(), executor.Clock).OpenReaderSearch();

        Assert.True(executor.SearchOpen);
        Assert.Equal(1, executor.Drags);
        Assert.Equal(1, executor.Taps);
    }

    private sealed class ReaderClock : TimeProvider
    {
        private DateTimeOffset _now = DateTimeOffset.UnixEpoch;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan elapsed) => _now += elapsed;
    }

    private sealed class ReaderExecutor(bool opensDuringControlLookup = false, bool controlStartsHidden = false)
        : ICommandExecutor
    {
        private readonly Dictionary<string, CommandInfo?> _registeredCommands = new(StringComparer.Ordinal);
        public ReaderClock Clock { get; } = new();
        public int Drags { get; private set; }
        public int Taps { get; private set; }
        public bool SearchOpen { get; private set; }
        private int _controlLookups;

        public bool TryAddCommand(string name, CommandInfo? info) => _registeredCommands.TryAdd(name, info);
        public void Dispose() { /* The fake owns no resources. */ }
        public Response Execute(Command command) => ExecuteAsync(command).GetAwaiter().GetResult();
        public Task<Response> ExecuteAsync(Command command)
        {
            object? value = null;
            if (command.Name == DriverCommand.NewSession)
            {
                value = new Dictionary<string, object> { ["platformName"] = "Android" };
            }
            else if (command.Name == DriverCommand.FindElements)
            {
                value = FindElements((string)command.Parameters["value"]!);
            }
            else if (command.Name == DriverCommand.IsElementDisplayed)
            {
                value = true;
            }
            else if (command.Name == DriverCommand.GetElementRect || command.Name == DriverCommand.GetWindowRect)
            {
                value = new Dictionary<string, object> { ["x"] = 5, ["y"] = 5, ["width"] = 90, ["height"] = 90 };
            }
            else if (command.Name == DriverCommand.ClickElement)
            {
                Taps++;
                SearchOpen = controlStartsHidden;
            }
            else if (command.Name == "actions")
            {
                Drags++;
                SearchOpen = Taps > 0 && !opensDuringControlLookup;
            }
            return Task.FromResult(new Response("reader-controls-session", value, WebDriverResult.Success));
        }

        private object[] FindElements(string selector)
        {
            if (selector.EndsWith("PerekSearchInput", StringComparison.Ordinal))
            {
                return SearchOpen ? Match("search") : [];
            }

            if (++_controlLookups == 1)
            {
                // The first source read uses up the quick phase, as on the hosted emulator.
                Clock.Advance(TimeSpan.FromSeconds(2));
                return controlStartsHidden ? [] : Match("source");
            }

            Clock.Advance(TimeSpan.FromMilliseconds(100));
            if (opensDuringControlLookup && Drags > 0 && Taps == 1)
            {
                // This query began with the old source in its snapshot. A new read sees search.
                SearchOpen = true;
                return Match("source");
            }
            return SearchOpen ? [] : Match("source");
        }

        private static object[] Match(string id) =>
            [new Dictionary<string, object> { ["element-6066-11e4-a52e-4f735466cecf"] = id }];
    }
}
