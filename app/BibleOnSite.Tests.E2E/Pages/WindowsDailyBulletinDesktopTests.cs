using System.Drawing;
using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;
using FlaUI.Core.Definitions;
using FlaUI.Core.Patterns;
using FlaUI.Core.WindowsAPI;

namespace BibleOnSite.Tests.E2E.Pages;

[Collection("Offline reader")]
public sealed class WindowsDailyBulletinDesktopTests(OfflineReaderFixture fixture)
{
    private const string TelegramCard = "DailyBulletinCard-telegram";
    private const string WhatsAppCard = "DailyBulletinCard-whatsapp";
    private const string EmailCard = "DailyBulletinCard-email";
    private readonly List<(IWindowPattern Window, WindowVisualState PreviousState)> _minimized = [];

    [Fact]
    public async Task DailyBulletin_AlignsRtlCardsWideAndStacksAtSnappedWidth()
    {
        try
        {
            await VerifyDesktopLayoutAsync();
        }
        finally
        {
            foreach (var (window, state) in _minimized)
            {
                window.SetWindowVisualState(state);
            }
        }
    }

    private async Task VerifyDesktopLayoutAsync()
    {
        var scale = fixture.WindowScale();
        var desktop = fixture.Automation.GetDesktop().BoundingRectangle;
        var wideWidth = Math.Min(1320, desktop.Width / scale - 60);
        var height = Math.Min(840, desktop.Height / scale - 40);
        wideWidth.Should().BeGreaterThan(1000, "the window must exceed the wide content cap");
        await PositionWindowAsync(wideWidth, height);
        await fixture.OpenHomeTileAsync("HomeBulletin");

        var telegram = await CardBoundsAsync(TelegramCard);
        var whatsApp = await CardBoundsAsync(WhatsAppCard);
        var email = await CardBoundsAsync(EmailCard);
        var row = Rectangle.Union(Rectangle.Union(telegram, whatsApp), email);
        (row.Width / scale).Should().BeApproximately(960, 4);
        (CenterX(row) / scale).Should().BeApproximately(CenterX(fixture.MainWindow.BoundingRectangle) / scale, 12);
        telegram.Left.Should().BeGreaterThan(whatsApp.Right);
        whatsApp.Left.Should().BeGreaterThan(email.Right);

        foreach (var card in new[] { whatsApp, email })
        {
            (card.Width / scale).Should().BeApproximately(telegram.Width / scale, 2);
            (card.Top / scale).Should().BeApproximately(telegram.Top / scale, 2);
            (card.Bottom / scale).Should().BeApproximately(telegram.Bottom / scale, 2);
        }

        var telegramJoin = await JoinButtonAsync("BulletinJoinTelegram");
        var whatsAppJoin = await JoinButtonAsync("BulletinJoinWhatsapp");
        var emailJoin = await JoinButtonAsync("BulletinJoinEmail");
        foreach (var join in new[] { whatsAppJoin, emailJoin })
        {
            (join.BoundingRectangle.Bottom / scale)
                .Should().BeApproximately(telegramJoin.BoundingRectangle.Bottom / scale, 2);
        }

        CaptureScreenshot("2766-daily-bulletin-wide.png");

        // A deterministic snapped-width viewport, independent of the monitor's Snap presets.
        await PositionWindowAsync(620, height);
        telegram = await CardBoundsAsync(TelegramCard);
        whatsApp = await CardBoundsAsync(WhatsAppCard);
        whatsApp.Top.Should().BeGreaterThan(telegram.Bottom);
        AssertStackCard(telegram, scale);
        AssertStackCard(whatsApp, scale);
        CaptureScreenshot("2766-daily-bulletin-snapped.png");

        fixture.ActivateWindow();
        telegramJoin.Focus();
        await AssertJoinFocusAsync("BulletinJoinTelegram");
        WindowsInputInjection.PressKey(VirtualKeyShort.TAB);
        await AssertJoinFocusAsync("BulletinJoinWhatsapp");
        WindowsInputInjection.PressKey(VirtualKeyShort.TAB);
        await AssertJoinFocusAsync("BulletinJoinEmail");
        AssertStackCard(await CardBoundsAsync(EmailCard), scale);
    }

    private async Task PositionWindowAsync(double width, double height)
    {
        await fixture.ResizeLogicalAsync(width, height);
        var desktop = fixture.Automation.GetDesktop();
        var screen = desktop.BoundingRectangle;
        var widthInPixels = fixture.MainWindow.BoundingRectangle.Width;
        fixture.MainWindow.Patterns.Transform.Pattern.Move(screen.Right - widthInPixels - 24, screen.Top + 8);
        var appBounds = fixture.MainWindow.BoundingRectangle;
        var windowsToMinimize = desktop.FindAllChildren()
            .Where(element => element.Properties.ProcessId.ValueOrDefault != fixture.App.ProcessId &&
                !element.Properties.IsOffscreen.ValueOrDefault &&
                appBounds.IntersectsWith(element.Properties.BoundingRectangle.ValueOrDefault))
            .Select(element => element.Patterns.Window.TryGetPattern(out var window) ? window : null)
            .OfType<IWindowPattern>()
            .Where(window => window.CanMinimize.ValueOrDefault)
            .Select(window => (Window: window, State: window.WindowVisualState.Value))
            .Where(candidate => candidate.State != WindowVisualState.Minimized);
        foreach (var (window, state) in windowsToMinimize)
        {
            window.SetWindowVisualState(WindowVisualState.Minimized);
            _minimized.Add((window, state));
        }
        fixture.RaiseWindowInZOrder();
    }

    private async Task<Rectangle> CardBoundsAsync(string id)
    {
        var card = await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId(id))
            .FirstOrDefault(candidate => !candidate.IsOffscreen && candidate.BoundingRectangle.Width > 0 &&
                fixture.HasCenterInsideWindow(candidate) && fixture.IsRenderedAtCenter(candidate)));
        card.Should().NotBeNull($"{id} must have a realized and rendered Grid child");
        return card!.BoundingRectangle;
    }

    private async Task<AutomationElement> JoinButtonAsync(string id)
    {
        var join = await fixture.WaitForVisibleAsync(id);
        join.Should().NotBeNull($"{id} must be reachable");
        join!.Patterns.Invoke.IsSupported.Should().BeTrue($"{id} is a native invokable button");
        join.Properties.IsKeyboardFocusable.Value.Should().BeTrue($"{id} accepts keyboard focus");
        return join;
    }

    private async Task AssertJoinFocusAsync(string id)
    {
        var join = await fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId(id))
            .FirstOrDefault(candidate => candidate.Properties.HasKeyboardFocus.ValueOrDefault));
        join.Should().NotBeNull($"keyboard focus should have reached {id}");
    }

    private void AssertStackCard(Rectangle card, double scale)
    {
        var window = fixture.MainWindow.BoundingRectangle;
        (card.Width / scale).Should().BeApproximately(420, 4);
        (CenterX(card) / scale).Should().BeApproximately(CenterX(window) / scale, 12);
        card.Left.Should().BeGreaterThan(window.Left);
        card.Right.Should().BeLessThan(window.Right);
    }

    private static double CenterX(Rectangle bounds) => bounds.Left + bounds.Width / 2.0;

    private void CaptureScreenshot(string filename)
    {
        fixture.RaiseWindowInZOrder();
        var directory = Path.GetFullPath(Path.Join(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".artifacts"));
        Directory.CreateDirectory(directory);
        using var capture = Capture.Element(fixture.MainWindow);
        capture.ToFile(Path.Join(directory, filename));
    }
}
