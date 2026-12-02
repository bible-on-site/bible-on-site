using BibleOnSite.Tests.E2E.Fixtures;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>
/// Toolbar parity guard for #2061: the רבנים page must render the same shared
/// top bar as the על הפרק reader — identical band, hamburger and center pill
/// geometry in the same build, theme and viewport.
/// </summary>
[Collection(nameof(AppCollection))]
public class SharedToolbarTests(AppFixture fixture)
{
    [Fact]
    public async Task WindowsTitleBarNavigation_IsNotDuplicatedInReaderOrAuthorsToolbars()
    {
        var navigation = await fixture.WaitForElementAsync(window =>
            window.FindFirstDescendant(fixture.CF.ByAutomationId("TitleBarNavigationButton")), TimeSpan.FromSeconds(30));
        navigation.Should().NotBeNull("Windows navigation lives in the window title bar");
        var readerPill = await fixture.WaitForElementAsync(window =>
            window.FindFirstDescendant(fixture.CF.ByAutomationId("PerekSource")));
        readerPill.Should().NotBeNull("the reader center pill is present");
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("ReaderNavigationButton"))
            .Where(button => !button.IsOffscreen)
            .Should().BeEmpty("the reader band must not duplicate the title-bar hamburger (#3923)");

        var pillBounds = readerPill!.BoundingRectangle;
        fixture.Click(navigation!);
        var authorsItem = await fixture.WaitForElementAsync(window =>
            window.FindAllDescendants(fixture.CF.ByName("רבנים"))
                .FirstOrDefault(item => !item.IsOffscreen), TimeSpan.FromSeconds(10));
        authorsItem.Should().NotBeNull("the flyout lists רבנים");
        fixture.Click(authorsItem!);

        var authorsPill = await fixture.WaitForElementAsync(window =>
            window.FindFirstDescendant(fixture.CF.ByAutomationId("AuthorsSearchPill")), TimeSpan.FromSeconds(15));
        authorsPill.Should().NotBeNull("רבנים renders the shared pill-shaped control");
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("AuthorsNavigationButton"))
            .Where(button => !button.IsOffscreen)
            .Should().BeEmpty("רבנים must not duplicate the title-bar hamburger (#3923)");
        var searchField = await fixture.WaitForElementAsync(window =>
            window.FindFirstDescendant(fixture.CF.ByAutomationId("AuthorsSearchInput")));
        searchField.Should().NotBeNull("the pill hosts the רבנים search field");

        authorsPill!.BoundingRectangle.Top.Should().BeInRange(pillBounds.Top - 4, pillBounds.Top + 4,
            "the search pill aligns with the reader's title pill");
        authorsPill.BoundingRectangle.Height.Should().BeInRange(pillBounds.Height - 4, pillBounds.Height + 4,
            "the search pill keeps the reader's pill height");
        authorsPill.BoundingRectangle.Right.Should().BeInRange(pillBounds.Right - 4, pillBounds.Right + 4,
            "the search pill spans the same width as the reader's pill");

        var fieldBounds = searchField!.BoundingRectangle;
        fieldBounds.Top.Should().BeGreaterThanOrEqualTo(authorsPill.BoundingRectangle.Top);
        fieldBounds.Bottom.Should().BeLessThanOrEqualTo(authorsPill.BoundingRectangle.Bottom,
            "the field stays inside the pill");
        fieldBounds.Left.Should().BeGreaterThanOrEqualTo(authorsPill.BoundingRectangle.Left);
        fieldBounds.Right.Should().BeLessThanOrEqualTo(authorsPill.BoundingRectangle.Right);
    }
}
