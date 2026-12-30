using System.Drawing;
using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Input;
using FlaUI.Core.WindowsAPI;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>
/// #4328/#4262 D-4: a horizontal touch or pen swipe pages the Windows reader's
/// flat carousel in Hebrew logical order - left advances and right returns -
/// while a mouse drag does not.
/// </summary>
[Collection("Offline reader")]
public sealed class WindowsSwipeNavigationTests(OfflineReaderFixture fixture)
{
    private const string Start = "בראשית י";
    private const string Next = "בראשית יא";

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task HorizontalSwipe_PagesTheReaderInHebrewOrder(bool pen)
    {
        await fixture.OpenHomeAsync();
        await fixture.OpenChapterFromHomeAsync(Start, Start);
        (await fixture.WaitForRealizedPasukAsync(Start)).Should().NotBeNull(
            "the swipe starts only after the chapter's manipulation surface has realized");
        fixture.MoveWindowAsideForNativeInput();

        await SwipeAsync(pen, direction: -1);
        await ShouldShowAsync(Next, "a swipe to the left advances");

        await SwipeAsync(pen, direction: 1);
        await ShouldShowAsync(Start, "a swipe to the right returns");
    }

    [Fact]
    public async Task VerticalTouchDragScrolls_AndMouseDragStaysOnTheChapter()
    {
        await fixture.OpenHomeAsync();
        await fixture.OpenChapterFromHomeAsync(Start, Start);
        fixture.MoveWindowAsideForNativeInput();
        fixture.RaiseWindowInZOrder();
        var window = fixture.MainWindow.BoundingRectangle;
        var center = new Point(window.Left + (window.Width / 2), window.Top + (window.Height / 2));

        await WindowsInputInjection.MouseDragAsync(center, new Point(center.X + (window.Width / 4), center.Y));
        await Task.Delay(TimeSpan.FromSeconds(1), TestContext.Current.CancellationToken);
        await ShouldShowAsync(Start, "a mouse drag does not page");

        var text = await fixture.WaitForElementAsync(
            root => root.FindAllDescendants(fixture.CF.ByAutomationId("PasukText"))
                .FirstOrDefault(element => !element.IsOffscreen),
            TimeSpan.FromSeconds(10));
        text.Should().NotBeNull("the chapter text is on screen");
        var top = text!.BoundingRectangle.Top;

        await WindowsInputInjection.TouchSwipeAsync(center, new Point(center.X, center.Y - (window.Height / 4)));
        var scrolled = await fixture.WaitForElementAsync(
            _ => text.IsOffscreen || text.BoundingRectangle.Top < top ? text : null,
            TimeSpan.FromSeconds(10));
        scrolled.Should().NotBeNull("a vertical drag scrolls the text");
        await ShouldShowAsync(Start, "a vertical drag does not page");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task HorizontalSwipeOverText_DoesNotActivateTheRowUnderIt(bool pen)
    {
        await fixture.OpenHomeAsync();
        await fixture.OpenChapterFromHomeAsync(Start, Start);
        fixture.MoveWindowAsideForNativeInput();
        fixture.RaiseWindowInZOrder();
        var text = await fixture.WaitForElementAsync(
            root => root.FindAllDescendants(fixture.CF.ByAutomationId("PasukText"))
                .FirstOrDefault(element => !element.IsOffscreen),
            TimeSpan.FromSeconds(10));
        fixture.Click(text!, MouseButton.Right);
        var count = await fixture.WaitForVisibleAsync("SelectionCountLabel", TimeSpan.FromSeconds(5));
        count.Should().NotBeNull("right-click selects the first verse");

        await SwipeAsync(pen, direction: 1);
        await Task.Delay(TimeSpan.FromSeconds(1), TestContext.Current.CancellationToken);

        fixture.FindByAutomationId("SelectionCountLabel")?.Name.Should().Be("1",
            "a swipe must not also tap the verse it started on");
        WindowsInputInjection.PressKey(VirtualKeyShort.ESCAPE);
    }

    private async Task SwipeAsync(bool pen, int direction)
    {
        fixture.RaiseWindowInZOrder();
        var window = fixture.MainWindow.BoundingRectangle;
        var distance = window.Width / 4;
        var from = new Point(window.Left + (window.Width / 2) - (direction * distance / 2), window.Top + (window.Height / 2));
        var to = new Point(from.X + (direction * distance), from.Y);
        if (pen)
        {
            await WindowsInputInjection.PenSwipeAsync(from, to);
        }
        else
        {
            await WindowsInputInjection.TouchSwipeAsync(from, to);
        }
    }

    private async Task ShouldShowAsync(string source, string because)
    {
        var shown = await fixture.WaitForElementAsync(
            window => window.FindAllDescendants(fixture.CF.ByAutomationId("PerekSource"))
                .FirstOrDefault(element => !element.IsOffscreen && element.Name == source),
            TimeSpan.FromSeconds(10));
        shown.Should().NotBeNull(because);
    }
}
