using BibleOnSite.Tests.E2E.Fixtures;

namespace BibleOnSite.Tests.E2E.Navigation;

[Collection(nameof(AppCollection))]
public class ArticlesNavigationTests(AppFixture fixture)
{
    [Fact]
    public async Task HomeAuthors_OpensAnAuthorsArticleWithContent()
    {
        await fixture.OpenHomeTileAsync("HomeAuthors");
        (await fixture.WaitForVisibleAsync("AuthorsSearchInput")).Should().NotBeNull(
            "the Home tile opens the authors page");

        var author = await WaitForFirstCardAsync("AuthorsCollectionView");
        author.Should().NotBeNull("the authors page shows at least one invocable author");
        fixture.Invoke(author!);

        (await fixture.WaitForVisibleAsync("ArticlesSearchInput")).Should().NotBeNull(
            "selecting an author opens their articles page");
        var article = await WaitForFirstCardAsync("ArticlesCollectionView");
        article.Should().NotBeNull("the selected author has an invocable article");
        fixture.Invoke(article!);

        var content = await fixture.WaitForVisibleAsync("ArticleDetailContent", TimeSpan.FromSeconds(15));
        content.Should().NotBeNull("opening an article renders its body");
        content!.FindAllDescendants().Should().NotBeEmpty("an empty article container does not count as content");
    }

    private Task<AutomationElement?> WaitForFirstCardAsync(string collectionId) =>
        fixture.WaitForElementAsync(window => window.FindFirstDescendant(fixture.CF.ByAutomationId(collectionId))
            ?.FindAllDescendants(fixture.CF.ByControlType(FlaUI.Core.Definitions.ControlType.Button))
            .FirstOrDefault(card => !card.IsOffscreen && card.IsEnabled && card.Patterns.Invoke.IsSupported),
            TimeSpan.FromSeconds(10));
}
