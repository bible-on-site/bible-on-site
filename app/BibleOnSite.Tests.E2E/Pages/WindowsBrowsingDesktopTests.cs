using System.Drawing;
using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.Definitions;
using FlaUI.Core.Input;
using FlaUI.Core.WindowsAPI;

namespace BibleOnSite.Tests.E2E.Pages;

[Collection(nameof(AppCollection))]
public sealed class WindowsBrowsingDesktopTests(AppFixture fixture)
{
    [Fact]
    public async Task CalendarPageKeys_MoveToTheNextPeriodAndBack()
    {
        await fixture.OpenHomeAsync();
        await fixture.OpenHomeTileAsync("HomeCalendar");
        var title = await WaitForPeriodTitleAsync(name => !string.IsNullOrWhiteSpace(name));
        title.Should().NotBeNull("the calendar starts on a named period");
        var initialPeriod = title!.Name;
        var today = await fixture.WaitForVisibleAsync("CalendarToday");
        today.Should().NotBeNull("the calendar toolbar provides a focus target outside the pickers");
        fixture.ActivateWindow();
        today!.Focus();

        Keyboard.Type(VirtualKeyShort.NEXT);
        (await WaitForPeriodTitleAsync(name => !string.IsNullOrWhiteSpace(name) && name != initialPeriod))
            .Should().NotBeNull("Page Down advances the calendar period");

        fixture.AssertForeground();
        Keyboard.Type(VirtualKeyShort.PRIOR);
        (await WaitForPeriodTitleAsync(name => name == initialPeriod))
            .Should().NotBeNull("Page Up returns to the original period");
    }

    [Fact]
    public async Task AuthorsGrid_ResizesFromThreeColumnsToTwo()
    {
        await fixture.OpenHomeAsync();
        await fixture.ResizeLogicalAsync(1140, 840);
        await fixture.OpenHomeTileAsync("HomeAuthors");

        await AssertFirstRowColumnCountAsync(3);
        await fixture.ResizeLogicalAsync(620, 840);
        await AssertFirstRowColumnCountAsync(2);
    }

    private Task<AutomationElement?> WaitForPeriodTitleAsync(Func<string, bool> matches) =>
        fixture.WaitForElementAsync(window => window.FindAllDescendants(fixture.CF.ByAutomationId("CalendarPeriodTitle"))
            .FirstOrDefault(element => !element.IsOffscreen && matches(element.Name)));

    private async Task AssertFirstRowColumnCountAsync(int expected)
    {
        var topBand = 8 * fixture.WindowScale();
        var actual = 0;
        var collection = await fixture.WaitForElementAsync(window =>
        {
            var grid = window.FindFirstDescendant(fixture.CF.ByAutomationId("AuthorsCollectionView"));
            if (grid is null || grid.IsOffscreen)
            {
                return null;
            }

            var cards = grid.FindAllDescendants(fixture.CF.ByControlType(ControlType.Text))
                .Where(label => !label.IsOffscreen && !string.IsNullOrWhiteSpace(label.Name))
                .Select(label => FindCardContaining(label, grid))
                .OfType<AutomationElement>()
                .Select(card => card.BoundingRectangle)
                .Where(bounds => bounds.Width > 0 && bounds.Height > 0)
                .Distinct()
                .OrderBy(bounds => bounds.Top)
                .ToArray();

            actual = CountFirstRowColumns(cards, topBand);
            return cards.Length >= 3 && actual == expected ? grid : null;
        });

        collection.Should().NotBeNull($"the first row should have {expected} distinct card positions, found {actual}");
    }

    private static int CountFirstRowColumns(Rectangle[] cards, double topBand) =>
        cards.Length == 0 ? 0 : cards.TakeWhile(card => card.Top - cards[0].Top <= topBand)
            .Select(card => card.Left)
            .Distinct()
            .Count();

    private static AutomationElement? FindCardContaining(AutomationElement label, AutomationElement collection)
    {
        for (var node = label.Parent; node is not null && !node.Equals(collection); node = node.Parent)
        {
            if (node.ControlType == ControlType.Button && !node.IsOffscreen && node.IsEnabled
                && node.Patterns.Invoke.IsSupported)
            {
                return node;
            }
        }
        return null;
    }
}
