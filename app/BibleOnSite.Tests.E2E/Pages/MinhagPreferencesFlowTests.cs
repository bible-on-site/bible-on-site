using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>Isolated offline app instance so minhag evidence cannot mutate a developer's preferences.</summary>
public sealed class MinhagPreferencesFixture : AppFixture
{
    protected override bool RequiresApi => false;
    protected override IEnumerable<KeyValuePair<string, string>> LaunchEnvironment =>
        [new("BIBLE_E2E_ISOLATED_PREFERENCES", "1")];
}

[CollectionDefinition("Minhag preferences", DisableParallelization = true)]
public sealed class MinhagPreferencesCollection : ICollectionFixture<MinhagPreferencesFixture>;

/// <summary>Real Windows UI evidence for #3883. Artifacts are attached to the PR, never committed.</summary>
[Collection("Minhag preferences")]
public sealed class MinhagPreferencesFlowTests(MinhagPreferencesFixture fixture)
{
    [Fact]
    public async Task MinhagPickersAndAliyahMarkers_RenderInTheNativeReader()
    {
        await fixture.OpenHomeAsync();
        await ClickAsync("HomePreferences");
        await ClickAsync("SettingsPerekRow");
        (await WaitAsync("AliyahMinhagPicker")).Should().NotBeNull("the aliyah minhag picker is visible");
        (await WaitAsync("HaftaraMinhagPicker")).Should().NotBeNull("the Haftarah minhag picker is visible");
        CaptureScreenshot("3883-native-minhag-pickers.png");

        await ClickAsync("TitleBarBackButton");
        await ClickAsync("TitleBarBackButton");
        await fixture.OpenHomeTileAsync("HomeParasha");
        var bereshit = await fixture.WaitForElementAsync(
            window => window.FindAllDescendants(fixture.CF.ByAutomationId("ParashaName"))
                .FirstOrDefault(element => !element.IsOffscreen && element.Name == "בראשית"),
            TimeSpan.FromSeconds(15));
        bereshit.Should().NotBeNull("בראשית is listed");
        AppFixture.InvokeContainingRow(bereshit!);
        (await WaitAsync("ParashaAliyahMarker", TimeSpan.FromSeconds(20)))
            .Should().NotBeNull("the parasha reader renders aliyah division markers");
        CaptureScreenshot("3883-native-aliyah-markers.png");
    }

    private async Task<AutomationElement?> WaitAsync(string id, TimeSpan? timeout = null) =>
        await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId(id))
            .FirstOrDefault(element => !element.IsOffscreen), timeout ?? TimeSpan.FromSeconds(12));

    private async Task ClickAsync(string id)
    {
        var element = await WaitAsync(id, TimeSpan.FromSeconds(15));
        element.Should().NotBeNull($"{id} is rendered");
        element!.AsButton().Invoke();
    }

    private void CaptureScreenshot(string name)
    {
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);
        Capture.Element(fixture.MainWindow).ToFile(Path.Join(artifacts, name));
    }
}
