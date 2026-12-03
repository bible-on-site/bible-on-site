using BibleOnSite.Config;
using BibleOnSite.Helpers;
using BibleOnSite.Services;

namespace BibleOnSite.Tests.Helpers;

[Collection("Application state")]
public class HomeNavigationSearchTests : IDisposable
{
    public void Dispose() => HomeUxPreview.TestEnabled = null;

    [Theory]
    [InlineData("לוּחַ שָׁנָה", "LearningCalendarPage")]
    [InlineData("calendar", "LearningCalendarPage")]
    [InlineData("חלוקה מסורתית", "MasoraPage")]
    [InlineData("הגדרות", "PreferencesPage")]
    [InlineData("רבנים", "AuthorsPage")]
    [InlineData("רבנים כותבים", "AuthorsPage")]
    public void FindsNavigationByNameDescriptionAndSynonyms(string query, string route)
    {
        HomeNavigationSearch.Find(query).Should().Contain(item => item.Route == route);
    }

    [Fact]
    public void IndexIsAnExplicitLocalAction()
    {
        HomeNavigationSearch.Find("אינדקס התנ״ך").Should()
            .ContainSingle(item => item.Route == HomeNavigationSearch.IndexAction);
    }

    [Theory]
    [InlineData("home", true)]
    [InlineData("בית", true)]
    [InlineData("home", false)]
    [InlineData("בית", false)]
    public void HomeResultIsAvailableOnlyWhenThatRouteReallyOpensHome(string query, bool homeNavigation)
    {
        HomeUxPreview.TestEnabled = homeNavigation;
        var matches = HomeNavigationSearch.Find(query);

        if (homeNavigation)
        {
            matches.Should().ContainSingle().Which.Route.Should().Be($"//{AppRoutes.Perek}");
        }
        else
        {
            matches.Should().BeEmpty("the rollback Shell puts the chapter reader at this route");
        }
    }

    [Fact]
    public void EmptyQueryShowsAvailableDestinationsWithoutDuplicateRoutes()
    {
        var matches = HomeNavigationSearch.Find(" ");
        matches.Should().HaveCount(4, "an empty search offers a few shortcuts rather than another full app menu");
        matches.Select(item => item.Route).Should().OnlyHaveUniqueItems();
        matches.Should().Contain(item => item.Route == AppRoutes.Masora);
    }

    [Fact]
    public void AllQueryWordsMustMatchOneDestination()
    {
        HomeNavigationSearch.Find("לוח הגדרות").Should().BeEmpty();
    }
}
