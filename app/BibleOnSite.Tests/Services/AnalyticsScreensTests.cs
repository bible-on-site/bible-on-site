using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.Tests.Support;
using BibleOnSite.ViewModels;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Maui;
using Microsoft.Maui.Controls;

namespace BibleOnSite.Tests.Services;

/// <summary>
/// #2119: Shell-level screen_view events must carry logical page names — never
/// Shell route URIs or the MainActivity/renderer classes Firebase's automatic
/// tracking produced — and self-reporting pages must not be double-counted.
/// #3378: the name alone is not enough — every content screen now resolves a
/// stable descriptor (readable screen_name, canonical screen_class, public
/// content-identity parameters) built from real article/perek/list data.
/// </summary>
[Collection("Application state")]
public class AnalyticsScreensTests
{
    private sealed class PlainPage : ContentPage { }

    private sealed class HomeScreenPage : ContentPage, IAnalyticsScreenName
    {
        public AnalyticsScreen AnalyticsScreen => AnalyticsScreens.ForPage("HomePage");
    }

    private sealed class ScopedPage : ContentPage, IAnalyticsScreenName
    {
        public AnalyticsScreen? AnalyticsScreen =>
            AnalyticsScreens.ForArticle(42, "מאמר על הבריאה", 1, "בראשית א");
    }

    private sealed class SelfReportingPage : ContentPage, IAnalyticsScreenName
    {
        // The reader pattern: reports its own unit-scoped event, so the
        // Shell-level event is suppressed.
        public AnalyticsScreen? AnalyticsScreen => null;
    }

    // — Shell mapping ————————————————————————————————————————————————————

    [Fact]
    public void ScreenFor_NullPage_ReturnsNull()
    {
        AnalyticsScreens.ScreenFor(null).Should().BeNull();
    }

    [Fact]
    public void ScreenFor_PlainPage_UsesPageTypeNameForNameAndClass()
    {
        var screen = AnalyticsScreens.ScreenFor(new PlainPage());

        screen.Should().NotBeNull();
        screen!.Name.Should().Be("PlainPage");
        screen.Class.Should().Be("PlainPage",
            "a generic page keeps its stable family class even without content identity");
        screen.Parameters.Should().BeNull("a generic page has no content identity to report");
    }

    [Fact]
    public void ScreenFor_ScopedPage_ReturnsItsDescriptor()
    {
        var screen = AnalyticsScreens.ScreenFor(new ScopedPage());

        screen.Should().NotBeNull();
        screen!.Name.Should().Be("מאמר על הבריאה");
        screen.Class.Should().Be("/929/1/42");
    }

    [Fact]
    public void ScreenFor_SelfReportingPage_ReturnsNull()
    {
        AnalyticsScreens.ScreenFor(new SelfReportingPage()).Should().BeNull();
    }

    [Fact]
    public void ShellScreenVisit_ReportsStartupHomeOnceAndReportsItAgainOnBack()
    {
        var visits = new ShellScreenVisit();
        var home = new HomeScreenPage();
        visits.ScreenFor(new SelfReportingPage()).Should().BeNull();

        visits.ScreenFor(home).Should().BeEquivalentTo(AnalyticsScreens.ForPage("HomePage"));
        visits.ScreenFor(null).Should().BeNull();
        visits.ScreenFor(home).Should().BeNull();

        visits.ScreenFor(new SelfReportingPage()).Should().BeNull();
        visits.ScreenFor(home).Should().BeEquivalentTo(AnalyticsScreens.ForPage("HomePage"));
        visits.ScreenFor(home).Should().BeNull();
    }

    // — Reading units ————————————————————————————————————————————————————

    [Theory]
    [InlineData(1, "בראשית א", "/929/1")]
    [InlineData(330, "מלכים ב כא", "/929/330")]
    [InlineData(335, "ישעיהו א", "/929/335")]
    public void ForPerek_WithSource_NamesIdAndCanonicalHebrewSource(int id, string source, string path)
    {
        var screen = AnalyticsScreens.ForPerek(id, source);

        screen.Name.Should().Be(source);
        screen.Class.Should().Be(path);
        screen.ScreenType.Should().Be("PerekPage");
        screen.Parameters.Should().Contain("perek_id", id);
        screen.Parameters.Should().Contain("perek_source", source);
    }

    [Fact]
    public void ForPerek_WithoutSource_KeepsStableIdName()
    {
        var screen = AnalyticsScreens.ForPerek(7, null);

        screen.Name.Should().Be("AlHaperek/7");
        screen.Parameters.Should().Contain("perek_id", 7);
        screen.Parameters.Should().NotContainKey("perek_source",
            "an unresolved label drops out instead of shipping an empty value");
    }

    [Fact]
    public void ForPerek_WhitespaceSource_DropsTheLabel()
    {
        var screen = AnalyticsScreens.ForPerek(7, "   ");

        screen.Name.Should().Be("AlHaperek/7");
        screen.Parameters.Should().NotContainKey("perek_source",
            "a whitespace-only label is no label — GA must not receive blank values");
    }

    [Fact]
    public void ForParasha_NamesUnitIdAndParashaTitle()
    {
        var screen = AnalyticsScreens.ForParasha(3, "פרשת וירא", "וירא");

        screen.Name.Should().Be("ParashaAlHaperek/3 פרשת וירא");
        screen.Class.Should().Be("/%D7%A4%D7%A8%D7%A9%D7%94/%D7%95%D7%99%D7%A8%D7%90");
        screen.ScreenType.Should().Be("ParashaPage");
        screen.Parameters.Should().Contain("parasha_id", 3);
        screen.Parameters.Should().Contain("parasha_name", "פרשת וירא");
    }

    [Fact]
    public void ForMasora_NamesUnitIdAndHeading()
    {
        var screen = AnalyticsScreens.ForMasora(12, "בראשית פרשה ח");

        screen.Name.Should().Be("Masora/12 בראשית פרשה ח");
        screen.Class.Should().Be("/%D7%9E%D7%A1%D7%95%D7%A8%D7%94/12");
        screen.ScreenType.Should().Be("MasoraPage");
        screen.Parameters.Should().Contain("masora_unit_id", 12);
        screen.Parameters.Should().Contain("masora_unit_name", "בראשית פרשה ח");
    }

    [Fact]
    public void ForMoed_NamesMoedIdAndOccasionName()
    {
        var screen = AnalyticsScreens.ForMoed(9, "תשעה באב", "תשעה-באב");

        screen.Name.Should().Be("Moed/9 תשעה באב");
        screen.Class.Should().Be("/%D7%9E%D7%95%D7%A2%D7%93%D7%99%D7%9D/%D7%AA%D7%A9%D7%A2%D7%94-%D7%91%D7%90%D7%91");
        screen.ScreenType.Should().Be("MoedPage");
        screen.Parameters.Should().Contain("moed_id", 9);
        screen.Parameters.Should().Contain("moed_name", "תשעה באב");
    }

    // — Article detail ———————————————————————————————————————————————————

    [Fact]
    public void ForArticle_WithTitleAndPerekContext_NamesAllOfIt()
    {
        var screen = AnalyticsScreens.ForArticle(42, "משה רבנו וסוד האחדות", 1, "בראשית א");

        screen.Name.Should().Be("משה רבנו וסוד האחדות");
        screen.Class.Should().Be("/929/1/42");
        screen.ScreenType.Should().Be("ArticleDetailPage");
        screen.Parameters.Should().Contain("article_id", 42);
        screen.Parameters.Should().Contain("article_title", "משה רבנו וסוד האחדות");
        screen.Parameters.Should().Contain("perek_id", 1);
        screen.Parameters.Should().Contain("perek_source", "בראשית א");
    }

    [Fact]
    public void ForArticle_UnresolvedMetadata_KeepsStableIdName()
    {
        var screen = AnalyticsScreens.ForArticle(42, null, null, null);

        screen.Name.Should().Be("Article/42");
        screen.Class.Should().Be("ArticleDetailPage");
        screen.Parameters.Should().Contain("article_id", 42);
        screen.Parameters.Should().NotContainKey("article_title");
        screen.Parameters.Should().NotContainKey("perek_id",
            "a zero/unknown perek id never ships as phantom identity");
    }

    [Fact]
    public void ForArticle_ZeroPerekId_DropsPerekParams()
    {
        var screen = AnalyticsScreens.ForArticle(7, "מאמר", 0, null);

        screen.Parameters.Should().NotContainKey("perek_id");
        screen.Parameters.Should().NotContainKey("perek_source");
    }

    [Fact]
    public void ForArticle_LongTitle_ClampsLabelAndKeepsCanonicalPath()
    {
        var longTitle = new string('א', 200);
        var screen = AnalyticsScreens.ForArticle(42, longTitle, 1, "בראשית א");

        screen.Name.Should().HaveLength(AnalyticsScreens.MaxValueLength);
        screen.Name.Should().Be(new string('א', AnalyticsScreens.MaxValueLength));
        screen.Class.Should().Be("/929/1/42");
        screen.Parameters!["article_title"].Should().Be(new string('א', AnalyticsScreens.MaxValueLength));
    }

    // — Articles catalogue/list scopes ———————————————————————————————————

    [Fact]
    public void ForArticlesList_PerekScope_IdentifiesThePerek()
    {
        var screen = AnalyticsScreens.ForArticlesList(
            "ArticlesPage", ArticlesListScope.Perek, 5, "בראשית ה");

        screen.Name.Should().Be("Articles/perek/5 בראשית ה");
        screen.Class.Should().Be("ArticlesPage");
        screen.Parameters.Should().Contain("list_scope", "perek");
        screen.Parameters.Should().Contain("perek_id", 5);
        screen.Parameters.Should().Contain("perek_source", "בראשית ה");
    }

    [Fact]
    public void ForArticlesList_AuthorScope_IdentifiesTheAuthor()
    {
        var screen = AnalyticsScreens.ForArticlesList(
            "ArticlesPage", ArticlesListScope.Author, 9, "הרב אבינר");

        screen.Name.Should().Be("Articles/author/9 הרב אבינר");
        screen.Class.Should().Be("/929/authors/%D7%94%D7%A8%D7%91%20%D7%90%D7%91%D7%99%D7%A0%D7%A8");
        screen.ScreenType.Should().Be("ArticlesPage");
        screen.Parameters.Should().Contain("list_scope", "author");
        screen.Parameters.Should().Contain("author_id", 9);
        screen.Parameters.Should().Contain("author_name", "הרב אבינר");
    }

    [Fact]
    public void ForArticlesList_GlobalScope_IsExplicitlyGlobal()
    {
        var screen = AnalyticsScreens.ForArticlesList(
            "ArticlesPage", ArticlesListScope.All, 0, null);

        screen.Name.Should().Be("Articles/all",
            "a genuinely global list says so instead of borrowing a scope");
        screen.Class.Should().Be("ArticlesPage");
        screen.Parameters.Should().Contain("list_scope", "all");
        screen.Parameters.Should().NotContainKey("perek_id");
        screen.Parameters.Should().NotContainKey("author_id");
    }

    [Theory]
    [InlineData(ArticlesListScope.Parasha, "parasha", "parasha_id", "parasha_name")]
    [InlineData(ArticlesListScope.Masora, "masora", "masora_unit_id", "masora_unit_name")]
    [InlineData(ArticlesListScope.Moed, "moed", "moed_id", "moed_name")]
    public void ForArticlesList_DivisionScopes_CarryTheDivisionsOwnIdentity(
        ArticlesListScope scope, string scopeName, string idParam, string labelParam)
    {
        var screen = AnalyticsScreens.ForArticlesList(
            "ReaderArticles", scope, 4, "יחידה ד");

        screen.Name.Should().Be($"Articles/{scopeName}/4 יחידה ד");
        screen.Class.Should().Be("ReaderArticles",
            "the in-reader panel is its own stable family — distinct from the standalone catalogue");
        screen.Parameters.Should().Contain("list_scope", scopeName);
        screen.Parameters.Should().Contain(idParam, 4);
        screen.Parameters.Should().Contain(labelParam, "יחידה ד");
    }

    [Fact]
    public void ForArticlesList_ScopedWithoutLabel_KeepsIdName()
    {
        var screen = AnalyticsScreens.ForArticlesList(
            "ArticlesPage", ArticlesListScope.Author, 9, null);

        screen.Name.Should().Be("Articles/author/9");
        screen.Class.Should().Be("ArticlesPage");
        screen.Parameters.Should().Contain("author_id", 9);
        screen.Parameters.Should().NotContainKey("author_name");
    }

    [Fact]
    public void ForArticlesList_ScopedWithoutValidId_DropsEntityParams()
    {
        var screen = AnalyticsScreens.ForArticlesList(
            "ArticlesPage", ArticlesListScope.Perek, 0, "בראשית ה");

        screen.Name.Should().Be("Articles/perek",
            "an unresolved scope id cannot fabricate an entity the report never visited");
        screen.Parameters.Should().Contain("list_scope", "perek");
        screen.Parameters.Should().NotContainKey("perek_id");
        screen.Parameters.Should().NotContainKey("perek_source",
            "a label without its entity id would attach a name to nothing");
    }

    // — Report delivery —————————————————————————————————————————————————

    [Theory]
    [InlineData("HomePage", "/")]
    [InlineData("HomeSearchPage", "/search")]
    [InlineData("AuthorsPage", "/929/authors")]
    [InlineData("ParashaListPage", "/%D7%A4%D7%A8%D7%A9%D7%94")]
    [InlineData("MoadimListPage", "/%D7%9E%D7%95%D7%A2%D7%93%D7%99%D7%9D")]
    [InlineData("LearningCalendarPage", "/%D7%9C%D7%95%D7%97")]
    [InlineData("TanahpediaPage", "/pedia")]
    [InlineData("DailyBulletinPage", "/dailyBulletin")]
    [InlineData("TosPage", "/tos")]
    [InlineData("ContactPage", "/contact")]
    [InlineData("DonationsPage", "/donation")]
    [InlineData("BookmarksPage", "BookmarksPage")]
    [InlineData("PreferencesPage", "PreferencesPage")]
    public void ForPage_UsesPublicBrowserPathOrStableAppIdentity(string type, string path)
    {
        var screen = AnalyticsScreens.ForPage(type);
        screen.Class.Should().Be(path);
        screen.ScreenType.Should().Be(type);
    }

    // Canonical public slugs from web/bible-on-site/src/lib/tanahpedia/category-slug.ts.
    [Theory]
    [InlineData("PERSON", "אישים")]
    [InlineData("PLACE", "מקומות")]
    [InlineData("EVENT", "אירועים")]
    [InlineData("WAR", "מלחמות")]
    [InlineData("ANIMAL", "בעלי-חיים")]
    [InlineData("OBJECT", "חפצים")]
    [InlineData("TEMPLE_TOOL", "כלי-מקדש")]
    [InlineData("PLANT", "צמחים")]
    [InlineData("ASTRONOMICAL_OBJECT", "גרמי-שמיים")]
    [InlineData("SAYING", "אמרות")]
    [InlineData("SEFER", "ספרים")]
    [InlineData("TANAH_SEFER", "ספרי-תנך")]
    [InlineData("PROPHECY", "נבואות")]
    [InlineData("NATION", "עמים")]
    [InlineData("PROPHET", "נביאים")]
    [InlineData("KING", "מלכים")]
    [InlineData("TANAH_COMMENTATOR", "מפרשי-התנך")]
    [InlineData("BEHEMA", "בהמות")]
    [InlineData("CHAYA", "חיות")]
    [InlineData("OF", "עופות")]
    [InlineData("SHERETZ", "שרצים")]
    [InlineData("TAHOR", "טהורים")]
    [InlineData("TAMEH", "טמאים")]
    public void ForPediaCategory_UsesCanonicalWebPathAndRetainsScreenType(string key, string slug)
    {
        var screen = AnalyticsScreens.ForPediaCategory(key);

        screen.Class.Should().Be($"/pedia/{Uri.EscapeDataString(slug)}");
        screen.ScreenType.Should().Be("TanahpediaEntityTypePage");
    }

    [Fact]
    public void Slugs_FollowPublicWebEncoding()
    {
        AnalyticsScreens.ForPediaEntry("יהודה (א)", "יהודה")
            .Class.Should().Be("/pedia/%D7%99%D7%94%D7%95%D7%93%D7%94%20(%D7%90)");
        AnalyticsScreens.ForArticlesList("ArticlesPage", ArticlesListScope.Author, 1, "  ר' משה  ")
            .Class.Should().Be("/929/authors/%D7%A8%20%D7%9E%D7%A9%D7%94");
    }

    [Theory]
    [InlineData("PERSON", "אישים")]
    [InlineData("PLACE", "מקומות")]
    [InlineData("EVENT", "אירועים")]
    [InlineData("WAR", "מלחמות")]
    [InlineData("ANIMAL", "בעלי-חיים")]
    [InlineData("OBJECT", "חפצים")]
    [InlineData("TEMPLE_TOOL", "כלי-מקדש")]
    [InlineData("PLANT", "צמחים")]
    [InlineData("ASTRONOMICAL_OBJECT", "גרמי-שמיים")]
    [InlineData("SAYING", "אמרות")]
    [InlineData("SEFER", "ספרים")]
    [InlineData("TANAH_SEFER", "ספרי-תנך")]
    [InlineData("PROPHECY", "נבואות")]
    [InlineData("NATION", "עמים")]
    [InlineData("PROPHET", "נביאים")]
    [InlineData("KING", "מלכים")]
    [InlineData("TANAH_COMMENTATOR", "מפרשי-התנך")]
    [InlineData("BEHEMA", "בהמות")]
    [InlineData("CHAYA", "חיות")]
    [InlineData("OF", "עופות")]
    [InlineData("SHERETZ", "שרצים")]
    [InlineData("TAHOR", "טהורים")]
    [InlineData("TAMEH", "טמאים")]
    public void ForPediaCategory_MapsEveryPublicTypeToItsHebrewSlug(string categoryKey, string hebrewSlug)
    {
        var screen = AnalyticsScreens.ForPediaCategory(categoryKey);

        screen.Class.Should().StartWith("/pedia/");
        Uri.UnescapeDataString(screen.Class["/pedia/".Length..]).Should().Be(hebrewSlug);
    }

    [Fact]
    public void CanonicalPath_FallsBackRatherThanTruncatingOrUsingAnInvalidIdentifier()
    {
        AnalyticsScreens.ForPerek(0, null).Class.Should().Be("PerekPage");
        AnalyticsScreens.ForPerek(930, null).Class.Should().Be("PerekPage");
        AnalyticsScreens.ForArticle(0, null, 330, null).Class.Should().Be("ArticleDetailPage");
        AnalyticsScreens.ForParasha(3, "פרשת וירא", null).Class.Should().Be("ParashaPage");
        AnalyticsScreens.ForMoed(9, null, "slug?search=private").Class.Should().Be("MoedPage");
        AnalyticsScreens.ForPediaCategory("unknown").Class.Should().Be("TanahpediaEntityTypePage");
        AnalyticsScreens.ForPediaEntry(null, null).Class.Should().Be("TanahpediaEntryPage");
        AnalyticsScreens.ForPediaEntry(new string('א', 16), null).Class.Should().Be("TanahpediaEntryPage");
        AnalyticsScreens.ForPediaEntry(new string('a', 93), null).Class.Should().HaveLength(100);
    }

    [Fact]
    public void Report_WithoutAnAnalyticsService_DoesNotThrow()
    {
        var screen = AnalyticsScreens.ForPerek(1, "בראשית א");

        var act = () => AnalyticsScreens.Report(screen);

        act.Should().NotThrow("a missing analytics service must never reach the caller");
    }

    [Fact]
    public void Report_ApplicationWithoutHandler_DoesNotThrow()
    {
        var previous = Application.Current;
        try
        {
            Application.Current = new Application();

            var act = () => AnalyticsScreens.Report(AnalyticsScreens.ForPerek(1, "בראשית א"));

            act.Should().NotThrow(
                "an app with no platform handler has no services — the lookup must stay safe");
        }
        finally
        {
            Application.Current = previous;
        }
    }

    [Fact]
    public void Report_HandlerWithoutMauiContext_DoesNotThrow()
    {
        var previous = Application.Current;
        try
        {
            var application = new Application
            {
                Handler = new Mock<IElementHandler>().Object,
            };
            Application.Current = application;

            var act = () => AnalyticsScreens.Report(AnalyticsScreens.ForPerek(1, "בראשית א"));

            act.Should().NotThrow(
                "a detached handler carries no MauiContext — the lookup must stay safe");
        }
        finally
        {
            Application.Current = previous;
        }
    }

    [Fact]
    public void Report_ContextWithoutService_DoesNotThrow()
    {
        var previous = Application.Current;
        try
        {
            using var services = new ServiceCollection().BuildServiceProvider();
            var context = new Mock<IMauiContext>();
            context.SetupGet(c => c.Services).Returns(services);
            var handler = new Mock<IElementHandler>();
            handler.SetupGet(h => h.MauiContext).Returns(context.Object);
            var application = new Application { Handler = handler.Object };
            Application.Current = application;

            var act = () => AnalyticsScreens.Report(AnalyticsScreens.ForPerek(1, "בראשית א"));

            act.Should().NotThrow(
                "a MauiContext without a registered analytics service resolves to null, not a crash");
        }
        finally
        {
            Application.Current = previous;
        }
    }

    [Fact]
    public void Report_ResolvedService_ReceivesTheDescriptor()
    {
        var previous = Application.Current;
        try
        {
            var analytics = new Mock<IAnalyticsService>();
            using var services = new ServiceCollection()
                .AddSingleton(analytics.Object)
                .BuildServiceProvider();
            var context = new Mock<IMauiContext>();
            context.SetupGet(c => c.Services).Returns(services);
            var handler = new Mock<IElementHandler>();
            handler.SetupGet(h => h.MauiContext).Returns(context.Object);
            var application = new Application { Handler = handler.Object };
            Application.Current = application;

            var screen = AnalyticsScreens.ForPerek(1, "בראשית א");
            screen = screen with { Parameters = new Dictionary<string, object>(screen.Parameters!) { ["screen_type"] = "fake" } };
            AnalyticsScreens.Report(screen);

            analytics.Verify(s => s.SetScreen(
                "בראשית א", "/929/1",
                It.Is<IReadOnlyDictionary<string, object>?>(p =>
                    p != null && p["perek_id"].Equals(1) && (string)p["perek_source"] == "בראשית א"
                    && (string)p["screen_type"] == "PerekPage")),
                Times.Once,
                "the shared lookup must deliver the descriptor's name, path, screen type and params");
        }
        finally
        {
            Application.Current = previous;
        }
    }

    [Fact]
    public async Task PediaEntryVisit_ReportsCanonicalScreenOnceAfterRetry()
    {
        var previous = Application.Current;
        try
        {
            var analytics = new Mock<IAnalyticsService>();
            using var services = new ServiceCollection().AddSingleton(analytics.Object).BuildServiceProvider();
            var context = new Mock<IMauiContext>();
            context.SetupGet(c => c.Services).Returns(services);
            var handler = new Mock<IElementHandler>();
            handler.SetupGet(h => h.MauiContext).Returns(context.Object);
            Application.Current = new Application { Handler = handler.Object };

            var service = new Mock<ITanahpediaService>();
            var retry = new TaskCompletionSource<TanahpediaEntryDetail?>();
            service.SetupSequence(s => s.GetEntryDetailAsync("alias", It.IsAny<CancellationToken>()))
                .ThrowsAsync(new InvalidOperationException("offline"))
                .Returns(retry.Task);
            await using var storage = new TestStorage();
            var viewModel = new TanahpediaEntryViewModel(service.Object, Mock.Of<IAppNavigator>(),
                new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object)),
                StubDedicationService.Instance)
            {
                UniqueName = "alias",
            };
            var visit = new AnalyticsVisit<string>();
            visit.Begin();

            await viewModel.LoadAsync();
            viewModel.HasError.Should().BeTrue();
            visit.Report(viewModel.UniqueName, viewModel.DescribeAnalyticsScreen);
            analytics.VerifyNoOtherCalls();

            var pending = viewModel.LoadAsync();
            visit.Report(viewModel.UniqueName, viewModel.DescribeAnalyticsScreen);
            analytics.VerifyNoOtherCalls();
            retry.SetResult(new TanahpediaEntryDetail { UniqueName = "canonical", Title = "Public title" });
            await pending;
            visit.Report(viewModel.UniqueName, viewModel.DescribeAnalyticsScreen);
            visit.Report(viewModel.UniqueName, viewModel.DescribeAnalyticsScreen);

            analytics.Verify(s => s.SetScreen("Public title", "/pedia/canonical",
                It.Is<IReadOnlyDictionary<string, object>?>(p =>
                    p != null && (string)p["screen_type"] == "TanahpediaEntryPage")), Times.Once);
            analytics.VerifyNoOtherCalls();
        }
        finally
        {
            Application.Current = previous;
        }
    }

    [Fact]
    public void Visits_EmitOnceForDeepLinkSwipePanelAndBackAfterDelayedArticle()
    {
        var previous = Application.Current;
        try
        {
            var events = new List<Dictionary<string, object>>();
            var analytics = new Mock<IAnalyticsService>();
            analytics.Setup(s => s.SetScreen(It.IsAny<string>(), It.IsAny<string>(),
                    It.IsAny<IReadOnlyDictionary<string, object>>()))
                .Callback((string name, string path, IReadOnlyDictionary<string, object> parameters) =>
                    events.Add(AnalyticsService.BuildScreenViewParams(name, path, parameters)));
            using var services = new ServiceCollection().AddSingleton(analytics.Object).BuildServiceProvider();
            var context = new Mock<IMauiContext>();
            context.SetupGet(c => c.Services).Returns(services);
            var handler = new Mock<IElementHandler>();
            handler.SetupGet(h => h.MauiContext).Returns(context.Object);
            Application.Current = new Application { Handler = handler.Object };

            var reader = new AnalyticsVisit<(int Id, bool Articles)>();
            var article = new AnalyticsVisit<int>();
            reader.Begin();
            events.Should().BeEmpty("the deep-linked perek has not resolved");
            reader.Report((330, false), () => AnalyticsScreens.ForPerek(330, "מלכים ב כא"));
            reader.Report((330, false), () => AnalyticsScreens.ForPerek(330, "מלכים ב כא"));
            reader.Report((335, false), () => AnalyticsScreens.ForPerek(335, "ישעיהו א"));
            reader.Report((335, true), () => AnalyticsScreens.ForArticlesList(
                "ReaderArticles", ArticlesListScope.Perek, 335, "ישעיהו א"));
            reader.End();

            var cancelledVisit = article.Begin();
            article.End();
            var currentVisit = article.Begin();
            article.IsCurrent(cancelledVisit).Should().BeFalse();
            article.IsCurrent(currentVisit).Should().BeTrue();
            events.Should().HaveCount(3, "an article visit does not emit before metadata resolves");
            article.Report(42, () => AnalyticsScreens.ForArticle(42, "מאמר", 335, "ישעיהו א"));
            article.Report(42, () => AnalyticsScreens.ForArticle(42, "מאמר", 335, "ישעיהו א"));
            article.End();
            article.Report(43, () => AnalyticsScreens.ForArticle(43, "מאמר נוסף", 335, "ישעיהו א"));

            reader.Begin();
            reader.Report((335, true), () => AnalyticsScreens.ForArticlesList(
                "ReaderArticles", ArticlesListScope.Perek, 335, "ישעיהו א"));
            reader.Report((335, false), () => AnalyticsScreens.ForPerek(335, "ישעיהו א"));

            events.Select(e => e["screen_class"]).Should().Equal(
                "/929/330", "/929/335", "ReaderArticles", "/929/335/42", "ReaderArticles", "/929/335");
            events.Select(e => e["screen_type"]).Should().Equal(
                "PerekPage", "PerekPage", "ReaderArticles", "ArticleDetailPage", "ReaderArticles", "PerekPage");
            events[0].Should().Contain("screen_name", "מלכים ב כא").And.Contain("perek_id", 330);
            events[1].Should().Contain("screen_name", "ישעיהו א").And.Contain("perek_id", 335);
            events[2].Should().Contain("list_scope", "perek").And.NotContainKey("article_id");
            events[3].Should().Contain("screen_name", "מאמר").And.Contain("article_id", 42)
                .And.Contain("perek_id", 335);
        }
        finally
        {
            Application.Current = previous;
        }
    }
}
