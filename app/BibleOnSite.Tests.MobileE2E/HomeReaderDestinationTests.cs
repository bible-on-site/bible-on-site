using BibleOnSite.Tests.MobileE2E.Platforms;
using Xunit;

namespace BibleOnSite.Tests.MobileE2E;

// #3263: a new learning destination must activate its own division,
// including when the previous reader was a parasha.
[Collection("Mobile device")]
[Trait("Category", "MobileE2E")]
[Trait("Platform", "Shared")]
public sealed class HomeReaderDestinationTests(ITestOutputHelper output, MobileDeviceSession session)
    : MobileDeviceTest(output, session)
{
    private const string TodaysPerekOption = "PerekTodaysOption";
    private bool _restoreTodaysPerek;

    public override ValueTask DisposeAsync()
    {
        if (_restoreTodaysPerek)
        {
            if (Page.RenderedElements("HomePreferences").Count == 0)
            {
                Connect();
                Page.ReturnHome();
            }
            SelectHomePerekPreference(TodaysPerekOption);
        }
        return base.DisposeAsync();
    }

    [Fact]
    public void HomeTermsTileRemainsReachable() => Scenario(() =>
    {
        Page.ReturnHome();
        Page.ScrollToVisible("HomeTerms");
        SaveDiagnostics("HomeTermsTile", "visible");
    });

    [Fact]
    public void LastLearntPerekAppearsOnHomeAfterChangingThePreferenceAndRelaunching() => Scenario(() =>
    {
        Page.ReturnHome();
        SelectHomePerekPreference(TodaysPerekOption);
        Page.WaitForStartup();
        var todaysSource = Page.Source;
        var chapter = todaysSource == "בראשית א" ? "ב" : "א";
        var lastLearntSource = $"בראשית {chapter}";

        Page.SelectPerek("תורה", "בראשית", chapter);
        Page.ReturnHome();
        WaitForHomePerek(todaysSource);
        SaveDiagnostics("HomePerekBeforeChangingPreference", "passed");

        _restoreTodaysPerek = true;
        SelectHomePerekPreference("PerekLastLearntOption");
        WaitForHomePerek(lastLearntSource);
        SaveDiagnostics("HomeLastLearntPerekAfterChangingPreference", "passed");
        Page.WaitForStartup();
        Assert.Equal(lastLearntSource, Page.Source);

        // A real process replacement with the same app data proves the
        // preference and the last-learnt record live in storage, not memory.
        ReconnectWithFreshProcess();
        Assert.Equal(lastLearntSource, Page.Source);
        Page.ReturnHome();
        WaitForHomePerek(lastLearntSource);
        SaveDiagnostics("HomeLastLearntPerekAfterRelaunch", "passed");
    });

    private void WaitForHomePerek(string source)
    {
        // VoiceOver can group the labels inside the card into the card's announcement.
        if (Platform is IosPlatformAdapter)
        {
            Page.WaitFor("HomeDailyPerek", element => element.Enabled &&
                Platform.SemanticDescription(element)?.EndsWith($", {source}", StringComparison.Ordinal) == true);
        }
        else
        {
            Page.WaitFor("HomeDailySource", element => element.Text == source);
        }
    }

    private void SelectHomePerekPreference(string option)
    {
        Page.Tap("HomePreferences");
        Page.Tap("SettingsPerekRow");
        Page.Tap(option);
        Platform.GoBack(Driver!);
        Page.WaitFor("SettingsPerekRow");
        Platform.GoBack(Driver!);
        Page.WaitForHome(TimeSpan.FromSeconds(45));
    }

    [Fact]
    public void DailyPerekFromTheParashaReaderActivatesThePerekReader() => Scenario(() =>
    {
        Assert.NotEmpty(Page.FirstPasuk);

        // פרשה על הפרק → בראשית — a foreign-division reader is now active.
        Page.ReturnHome();
        Page.ScrollToVisible("HomeParasha");
        Page.Tap("HomeParasha");
        // A row can appear after the page transition. The iOS snapshot's Text
        // is the announced label, while Android puts it in the description.
        var parashaDeadline = DateTime.UtcNow.AddSeconds(45);
        Page.Tap("ParashaRow", element => (Platform is AndroidPlatformAdapter
            ? Platform.SemanticDescription(element) ?? element.Text
            : element.Text) == "בראשית", parashaDeadline - DateTime.UtcNow);
        Page.WaitFor("ParashaSource", element => !string.IsNullOrEmpty(element.Text), parashaDeadline - DateTime.UtcNow);
        SaveDiagnostics("ParashaReaderOpen", "passed");

        // The daily chapter opens the perek division with its own toolbar.
        Page.ReturnHome();
        Page.OpenDailyPerekFromHome();

        Page.WaitFor("PerekSource", element => !string.IsNullOrEmpty(element.Text));
        Assert.Empty(Page.RenderedElements("ParashaSource"));
        Assert.Empty(Page.RenderedElements("ParashaUnitHeading"));
        Assert.NotEmpty(Page.FirstPasuk);
        SaveDiagnostics("PerekReaderActive", "passed");
    });
}
