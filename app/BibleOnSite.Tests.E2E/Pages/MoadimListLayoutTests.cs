using System.Net;
using System.Net.Sockets;
using System.Text;
using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;

namespace BibleOnSite.Tests.E2E.Pages;

public sealed class MoadimCatalogueFixture : AppFixture, IAsyncLifetime
{
    private readonly HttpListener _server = new();
    private readonly Task _serve;
    private readonly string _endpoint;
    private readonly DirectoryInfo _cacheDirectory;

    public MoadimCatalogueFixture()
    {
        using var reserve = new TcpListener(IPAddress.Loopback, 0);
        reserve.Start();
        var port = ((IPEndPoint)reserve.LocalEndpoint).Port;
        reserve.Stop();
        _endpoint = $"http://127.0.0.1:{port}/";
        _server.Prefixes.Add(_endpoint);
        _cacheDirectory = Directory.CreateTempSubdirectory("bible-moadim-e2e-");
        _server.Start();
        _serve = ServeCatalogueAsync();
    }

    protected override bool RequiresApi => false;

    protected override IEnumerable<KeyValuePair<string, string>> LaunchEnvironment =>
        [
            new("BIBLE_E2E_API_URL", _endpoint),
            new("BIBLE_E2E_MOADIM_CACHE_DIRECTORY", _cacheDirectory.FullName),
        ];

    internal bool HasIsolatedCatalogueCache =>
        File.Exists(Path.Join(_cacheDirectory.FullName, "moadim_cache.json"));

    public new async ValueTask DisposeAsync()
    {
        try
        {
            await base.DisposeAsync();
        }
        finally
        {
            _server.Close();
            _cacheDirectory.Delete(recursive: true);
            await _serve;
        }
    }

    private async Task ServeCatalogueAsync()
    {
        const string response = """
            {"data":{"moadim":[
                {"id":1,"slug":"rosh-hashana","name":"ראש השנה","hebrewMonth":"תשרי","annualOrder":1,"published":true},
                {"id":2,"slug":"yom-kippur","name":"יום כיפור","hebrewMonth":"תשרי","annualOrder":2,"published":true},
                {"id":3,"slug":"sukkot","name":"סוכות","hebrewMonth":"תשרי","annualOrder":3,"published":true},
                {"id":4,"slug":"chanuka","name":"חנוכה","hebrewMonth":"כסלו","annualOrder":4,"published":true}
            ]}}
            """;
        var payload = Encoding.UTF8.GetBytes(response);
        while (_server.IsListening)
        {
            HttpListenerContext context;
            try
            {
                context = await _server.GetContextAsync();
            }
            catch (HttpListenerException) when (!_server.IsListening)
            {
                return;
            }
            catch (ObjectDisposedException)
            {
                return;
            }

            using var reader = new StreamReader(context.Request.InputStream);
            var request = await reader.ReadToEndAsync();
            var body = request.Contains("GetMoadim", StringComparison.Ordinal) ? payload : "{}"u8.ToArray();
            using var reply = context.Response;
            reply.ContentType = "application/json";
            reply.ContentLength64 = body.Length;
            await reply.OutputStream.WriteAsync(body);
        }
    }
}

[CollectionDefinition("Moadim catalogue", DisableParallelization = true)]
public sealed class MoadimCatalogueCollection : ICollectionFixture<MoadimCatalogueFixture>;

[Collection("Moadim catalogue")]
public sealed class MoadimListLayoutTests(MoadimCatalogueFixture fixture)
{
    [Fact]
    public async Task MoadimCatalogue_ResizesFromThreeRtlColumnsToOne()
    {
        var scale = fixture.WindowScale();
        var desktopWidth = fixture.Automation.GetDesktop().BoundingRectangle.Width / scale;
        var wideWidth = Math.Min(1320, desktopWidth - 60);
        wideWidth.Should().BeGreaterThan(1180);
        await fixture.ResizeLogicalAsync(wideWidth, 840);
        fixture.MoveWindowAsideForNativeInput();
        fixture.RaiseWindowInZOrder();
        await fixture.OpenHomeTileAsync("HomeMoadim");

        var wide = await WaitForLayoutAsync(wide: true);
        (await fixture.WaitForElementAsync(window => fixture.HasIsolatedCatalogueCache ? window : null))
            .Should().NotBeNull("the synthetic catalogue is saved in the fixture's isolated directory");
        var list = await fixture.WaitForVisibleAsync("MoadimList");
        list.Should().NotBeNull();
        (list!.BoundingRectangle.Width / scale).Should().BeInRange(1120, 1162);
        wide[0].BoundingRectangle.Left.Should().BeGreaterThan(wide[1].BoundingRectangle.Left);
        wide[1].BoundingRectangle.Left.Should().BeGreaterThan(wide[2].BoundingRectangle.Left);
        CaptureScreenshot("2766-moadim-wide.png");

        await fixture.ResizeLogicalAsync(620, 840);
        fixture.MoveWindowAsideForNativeInput();
        fixture.RaiseWindowInZOrder();
        var narrow = await WaitForLayoutAsync(wide: false);
        narrow[0].BoundingRectangle.Top.Should().BeLessThan(narrow[1].BoundingRectangle.Top);
        narrow[1].BoundingRectangle.Top.Should().BeLessThan(narrow[2].BoundingRectangle.Top);
        CaptureScreenshot("2766-moadim-narrow.png");
    }

    private async Task<AutomationElement[]> WaitForLayoutAsync(bool wide)
    {
        AutomationElement[] entries = [];
        var result = await fixture.WaitForElementAsync(window =>
        {
            var visibleNames = window.FindAllDescendants(fixture.CF.ByAutomationId("MoedName"))
                .Where(element => !element.IsOffscreen).ToArray();
            entries = new[] { "ראש השנה", "יום כיפור", "סוכות" }
                .Select(name => visibleNames.FirstOrDefault(element => element.Name == name))
                .OfType<AutomationElement>().ToArray();
            if (entries.Length != 3)
            {
                return null;
            }

            var bounds = entries.Select(element => element.BoundingRectangle).ToArray();
            return (wide ? bounds.All(rect => rect.Top == bounds[0].Top)
                : bounds.All(rect => rect.Left == bounds[0].Left) && bounds.Select(rect => rect.Top).Distinct().Count() == 3)
                ? entries[0] : null;
        }, TimeSpan.FromSeconds(20));
        result.Should().NotBeNull("three items in the same month should reflow with the Windows viewport");
        return entries;
    }

    private void CaptureScreenshot(string name)
    {
        var directory = Path.Join(AppContext.BaseDirectory, "artifacts");
        Directory.CreateDirectory(directory);
        using var capture = Capture.Element(fixture.MainWindow);
        capture.ToFile(Path.Join(directory, name));
    }
}
