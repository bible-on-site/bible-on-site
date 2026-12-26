using System.Net;
using System.Net.Sockets;
using System.Text.Json;
using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;
using FlaUI.Core.Definitions;

namespace BibleOnSite.Tests.E2E.Pages;

[CollectionDefinition("Tanahpedia and preferences desktop", DisableParallelization = true)]
public sealed class WindowsTanahpediaPreferencesCollection : ICollectionFixture<WindowsTanahpediaPreferencesFixture>;

public sealed class WindowsTanahpediaPreferencesFixture : AppFixture, IAsyncLifetime
{
    internal static string AmbiguousTitle => "אישים בעלי שם זהה בסיפורי התנ\"ך";
    internal static string SecondTitle => "אישים הנזכרים בספר שמואל ובספר מלכים";
    internal static string ThirdTitle => "משפחות הנזכרות בספר דברי הימים";
    internal static string Qualifier => "בן משפחת המלוכה שחי בירושלים בימי הבית הראשון ושמו מופיע ברשימת ראשי המשפחות בספר דברי הימים";
    private readonly HttpListener _listener = new();
    private Task? _serve;

    protected override bool RequiresApi => false;
    protected override IEnumerable<KeyValuePair<string, string>> LaunchEnvironment =>
        [new("BIBLE_E2E_API_URL", _listener.Prefixes.Single()), new("BIBLE_E2E_ISOLATED_PREFERENCES", "1")];

    public new async ValueTask InitializeAsync()
    {
        using var portProbe = new TcpListener(IPAddress.Loopback, 0);
        portProbe.Start();
        var port = ((IPEndPoint)portProbe.LocalEndpoint).Port;
        portProbe.Stop();
        _listener.Prefixes.Add($"http://localhost:{port}/");
        _listener.Start();
        _serve = ServeAsync();
        await base.InitializeAsync();
    }

    public new async ValueTask DisposeAsync()
    {
        try
        {
            await base.DisposeAsync();
        }
        finally
        {
            _listener.Close();
            if (_serve is not null)
            {
                await _serve;
            }
        }
    }

    private async Task ServeAsync()
    {
        while (_listener.IsListening)
        {
            HttpListenerContext context;
            try
            {
                context = await _listener.GetContextAsync();
            }
            catch (Exception ex) when ((ex is HttpListenerException or ObjectDisposedException) && !_listener.IsListening)
            {
                return;
            }

            using var response = context.Response;
            if (context.Request.HttpMethod != "POST")
            {
                response.StatusCode = 405;
                continue;
            }

            using var request = await JsonDocument.ParseAsync(context.Request.InputStream);
            var operation = request.RootElement.TryGetProperty("operationName", out var name) ? name.GetString() : null;
            object data = operation switch
            {
                "TanahpediaTodayEntities" => new
                {
                    tanahpediaTodayEntities = new[]
                    {
                        new
                        {
                            entityId = "1", entityType = "PERSON", entityName = "דוד",
                            linkedEntries = new object[]
                            {
                                new { id = "1", uniqueName = "ambiguous", title = AmbiguousTitle },
                                new { id = "2", uniqueName = "second", title = SecondTitle },
                                new { id = "3", uniqueName = "third", title = ThirdTitle },
                            },
                        },
                        new
                        {
                            entityId = "2", entityType = "PERSON", entityName = "יהונתן",
                            linkedEntries = Array.Empty<object>(),
                        },
                    },
                },
                "TanahpediaEntry" => new { tanahpediaEntry = (object?)null },
                "TanahpediaSynonymTargets" => new
                {
                    tanahpediaSynonymTargets = new[]
                    {
                        new { entryId = "2", uniqueName = "second", title = "דוד", label = (string?)Qualifier },
                        new { entryId = "3", uniqueName = "third", title = "דוד נוסף", label = (string?)null },
                    },
                },
                "TanahpediaCategoryCounts" => new { tanahpediaCategoryCounts = Array.Empty<object>() },
                "TanahpediaRecentEntries" => new { tanahpediaRecentEntries = Array.Empty<object>() },
                _ => new { },
            };
            var body = JsonSerializer.SerializeToUtf8Bytes(new { data });
            response.ContentType = "application/json";
            response.ContentLength64 = body.Length;
            await response.OutputStream.WriteAsync(body);
        }
    }
}

[Collection("Tanahpedia and preferences desktop")]
public sealed class WindowsTanahpediaPreferencesTests(WindowsTanahpediaPreferencesFixture fixture)
{
    [Fact]
    public async Task WindowsTanahpedia_WrapsTodayLinksAndQualifiedChoices()
    {
        await fixture.OpenHomeAsync();
        await fixture.ResizeLogicalAsync(500, 700);
        fixture.MoveWindowAsideForNativeInput();
        await fixture.OpenHomeTileAsync("HomeTanahpedia");

        var first = await FindButtonAsync(WindowsTanahpediaPreferencesFixture.AmbiguousTitle, byId: false);
        var second = await FindButtonAsync(WindowsTanahpediaPreferencesFixture.SecondTitle, byId: false);
        var third = await FindButtonAsync(WindowsTanahpediaPreferencesFixture.ThirdTitle, byId: false);
        third.BoundingRectangle.Top.Should().BeGreaterThan(first.BoundingRectangle.Top);
        foreach (var link in new[] { first, second, third })
        {
            fixture.MainWindow.BoundingRectangle.Contains(link.BoundingRectangle).Should().BeTrue(link.Name);
        }
        CaptureScreenshot("2766-tanahpedia-today-narrow.png");

        first.AsButton().Invoke();
        var choice = await FindButtonAsync($"דוד - {WindowsTanahpediaPreferencesFixture.Qualifier}", byId: false);
        _ = await FindButtonAsync("דוד נוסף", byId: false);
        var narrowHeight = choice.BoundingRectangle.Height;
        CaptureScreenshot("2766-tanahpedia-chooser-narrow.png");

        var scale = fixture.WindowScale();
        var desktopWidth = fixture.Automation.GetDesktop().BoundingRectangle.Width / scale;
        await fixture.ResizeLogicalAsync(Math.Min(1320, desktopWidth - 60), 700);
        fixture.MoveWindowAsideForNativeInput();
        fixture.MainWindow.BoundingRectangle.Width.Should().BeGreaterThan((int)(1040 * scale));
        var column = await FindVisibleAsync("TanahpediaChooserColumn", byId: true);
        (column.BoundingRectangle.Width / scale).Should().BeInRange(956, 964);
        choice.BoundingRectangle.Height.Should().BeLessThan(narrowHeight);
        CaptureScreenshot("2766-tanahpedia-chooser-wide.png");
    }

    [Fact]
    public async Task WindowsPreferences_CategoryButtonNamesIncludeCurrentValues()
    {
        await fixture.OpenHomeAsync();
        fixture.MoveWindowAsideForNativeInput();
        await fixture.OpenHomeTileAsync("HomePreferences");

        foreach (var (id, expected) in new[]
        {
            ("SettingsDisplayRow", "תצוגה, גודל גופן "),
            ("SettingsPerekRow", "על הפרק, "),
            ("SettingsBookmarksRow", "סימניות, אין סימניות"),
            ("SettingsPacksRow", "חבילות הרחבה, פירושים: "),
            ("RecitationSettingsRow", "קריינות, מהירות "),
            ("SettingsSoundRow", "שמע, קריינות "),
            ("SettingsSupportRow", "תמיכה, ייצוא לוגים לתמיכה"),
        })
        {
            var button = await FindButtonAsync(id, byId: true);
            button.Name.Should().StartWith(expected);
            button.Name.TrimEnd().Should().NotEndWith(",");
        }
        CaptureScreenshot("2766-preferences-category-names.png");
    }

    private async Task<AutomationElement> FindButtonAsync(string value, bool byId)
    {
        var element = await FindVisibleAsync(value, byId);
        element.ControlType.Should().Be(ControlType.Button);
        return element;
    }

    private async Task<AutomationElement> FindVisibleAsync(string value, bool byId)
    {
        var condition = byId ? fixture.CF.ByAutomationId(value) : fixture.CF.ByName(value);
        var element = await fixture.WaitForElementAsync(
            window => window.FindAllDescendants(condition).FirstOrDefault(candidate =>
                !candidate.IsOffscreen && candidate.BoundingRectangle.Width > 0 &&
                (byId || candidate.ControlType == ControlType.Button)),
            TimeSpan.FromSeconds(15));
        element.Should().NotBeNull($"{value} must be rendered");
        return element!;
    }

    private void CaptureScreenshot(string name)
    {
        fixture.AssertForeground();
        var artifacts = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(artifacts);
        using var capture = Capture.Element(fixture.MainWindow);
        capture.ToFile(Path.Join(artifacts, name));
    }
}
