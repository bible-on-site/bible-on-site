using BibleOnSite.Tests.E2E.Fixtures;

namespace BibleOnSite.Tests.E2E.Pages;

/// <summary>Authors and the chapter reader share the geometry and Home affordance
/// of the toolbar even though the available trailing actions differ.</summary>
[Collection(nameof(AppCollection))]
public class SharedToolbarTests(AppFixture fixture)
{
    [Fact]
    public async Task WindowsTitleBarBack_IsNotDuplicatedInReaderOrAuthorsToolbars()
    {
        await fixture.OpenDailyPerekAsync();
        (await fixture.WaitForVisibleAsync("TitleBarBackButton")).Should().NotBeNull("Windows exposes Back in the title bar");
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("ReaderNavigationButton"))
            .Should().NotContain(button => !button.IsOffscreen, "the reader uses the shared desktop navigation");
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("TopBarBackButton"))
            .Should().NotContain(button => !button.IsOffscreen, "Back has one visible location");
        var readerHome = await fixture.WaitForVisibleAsync("TopBarHomeButton");
        readerHome.Should().NotBeNull("the reader toolbar exposes Home");
        var readerPill = await fixture.WaitForVisibleAsync("PerekSource");
        readerPill.Should().NotBeNull("the reader center pill is present");
        var homeBounds = readerHome!.BoundingRectangle;
        var pillBounds = readerPill!.BoundingRectangle;

        await fixture.OpenHomeTileAsync("HomeAuthors");

        (await fixture.WaitForVisibleAsync("TitleBarBackButton")).Should().NotBeNull();
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("AuthorsNavigationButton"))
            .Should().NotContain(button => !button.IsOffscreen, "the authors page uses the shared desktop navigation");
        fixture.MainWindow.FindAllDescendants(fixture.CF.ByAutomationId("TopBarBackButton"))
            .Should().NotContain(button => !button.IsOffscreen, "Back has one visible location");
        var authorsHome = await fixture.WaitForVisibleAsync("TopBarHomeButton");
        authorsHome.Should().NotBeNull("the authors page exposes the same Home action");
        var authorsPill = await fixture.WaitForVisibleAsync("AuthorsSearchPill");
        authorsPill.Should().NotBeNull("the authors page renders the shared pill-shaped control");
        var searchField = await fixture.WaitForVisibleAsync("AuthorsSearchInput");
        searchField.Should().NotBeNull("the pill hosts the authors search field");

        authorsHome!.BoundingRectangle.Top.Should().BeInRange(homeBounds.Top - 4, homeBounds.Top + 4);
        authorsHome.BoundingRectangle.Right.Should().BeInRange(homeBounds.Right - 4, homeBounds.Right + 4);
        authorsHome.BoundingRectangle.Height.Should().BeInRange(homeBounds.Height - 4, homeBounds.Height + 4);
        authorsPill!.BoundingRectangle.Top.Should().BeInRange(pillBounds.Top - 4, pillBounds.Top + 4);
        authorsPill.BoundingRectangle.Height.Should().BeInRange(pillBounds.Height - 4, pillBounds.Height + 4);
        authorsPill.BoundingRectangle.Right.Should().BeInRange(pillBounds.Right - 4, pillBounds.Right + 4,
            "the pill stays aligned against the Home action when extra reader actions take the opposite edge");

        var fieldBounds = searchField!.BoundingRectangle;
        fieldBounds.Top.Should().BeGreaterThanOrEqualTo(authorsPill.BoundingRectangle.Top);
        fieldBounds.Bottom.Should().BeLessThanOrEqualTo(authorsPill.BoundingRectangle.Bottom);
        fieldBounds.Left.Should().BeGreaterThanOrEqualTo(authorsPill.BoundingRectangle.Left);
        fieldBounds.Right.Should().BeLessThanOrEqualTo(authorsPill.BoundingRectangle.Right);
    }
}
