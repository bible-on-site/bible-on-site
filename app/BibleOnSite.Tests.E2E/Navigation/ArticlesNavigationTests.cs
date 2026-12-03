using BibleOnSite.Tests.E2E.Fixtures;
using FlaUI.Core.Definitions;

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

        var content = await fixture.WaitForElementAsync(window => window
            .FindAllDescendants(fixture.CF.ByAutomationId("ArticleDetailContent"))
            .FirstOrDefault(element => !element.IsOffscreen && element.FindAllDescendants().Length > 0),
            TimeSpan.FromSeconds(15));
        content.Should().NotBeNull("opening an article renders actual content inside its body");
    }

    private Task<AutomationElement?> WaitForFirstCardAsync(string collectionId) =>
        fixture.WaitForElementAsync(window =>
        {
            var collection = window.FindFirstDescendant(fixture.CF.ByAutomationId(collectionId));
            return collection?.FindAllDescendants(fixture.CF.ByControlType(ControlType.Text))
                .Where(label => !label.IsOffscreen && !string.IsNullOrWhiteSpace(label.Name))
                .Select(label => FindCardContaining(label, collection))
                .FirstOrDefault(card => card is not null);
        }, TimeSpan.FromSeconds(10));

    private static AutomationElement? FindCardContaining(AutomationElement label, AutomationElement collection)
    {
        // Virtualized WinUI buttons can be absent from the descendant query
        // while still present in the raw parent chain of their visible text.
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
