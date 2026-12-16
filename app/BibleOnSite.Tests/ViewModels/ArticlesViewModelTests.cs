using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.Tests.Support;
using BibleOnSite.ViewModels;
using FluentAssertions;
using Moq;

namespace BibleOnSite.Tests.ViewModels;

public class ArticlesViewModelTests
{
    #region Filter Setup Tests

    [Fact]
    public void PerekFilter_ShouldSetPerekIdAndTitle()
    {
        var viewModel = new ArticlesViewModel { PerekId = 123, PerekTitle = "בראשית א - 123" };

        viewModel.PerekId.Should().Be(123);
        viewModel.PerekTitle.Should().Be("בראשית א - 123");
        viewModel.AuthorId.Should().BeNull();
        viewModel.AuthorName.Should().BeEmpty();
    }

    [Fact]
    public void AuthorFilter_ShouldSetAuthorIdAndName()
    {
        var viewModel = new ArticlesViewModel { AuthorId = 5, AuthorName = "הרב משה לוי" };

        viewModel.AuthorId.Should().Be(5);
        viewModel.AuthorName.Should().Be("הרב משה לוי");
        viewModel.PerekId.Should().Be(0);
        viewModel.PerekTitle.Should().BeEmpty();
    }

    #endregion

    #region Filter Mode Tests

    [Fact]
    public void IsFilterByPerek_WhenPerekIdSet_ShouldBeTrue()
    {
        var viewModel = new ArticlesViewModel { PerekId = 123, PerekTitle = "בראשית א" };

        viewModel.IsFilterByPerek.Should().BeTrue();
        viewModel.IsFilterByAuthor.Should().BeFalse();
    }

    [Fact]
    public void IsFilterByAuthor_WhenAuthorIdSet_ShouldBeTrue()
    {
        var viewModel = new ArticlesViewModel { AuthorId = 5, AuthorName = "הרב משה" };

        viewModel.IsFilterByAuthor.Should().BeTrue();
        viewModel.IsFilterByPerek.Should().BeFalse();
    }

    #endregion

    #region Display Title Tests

    [Fact]
    public void DisplayTitle_WhenFilterByPerek_ShouldShowPerekTitle()
    {
        var viewModel = new ArticlesViewModel { PerekId = 123, PerekTitle = "בראשית א - 123" };

        viewModel.DisplayTitle.Should().Be("מאמרים על בראשית א - 123");
    }

    [Fact]
    public void DisplayTitle_WhenFilterByAuthor_ShouldShowAuthorName()
    {
        var viewModel = new ArticlesViewModel { AuthorId = 5, AuthorName = "הרב משה לוי" };

        viewModel.DisplayTitle.Should().Be("מאמרים של הרב משה לוי");
    }

    [Fact]
    public void DisplayTitle_WhenPerekTitleChanges_ShouldRaisePropertyChanged()
    {
        var viewModel = new ArticlesViewModel { PerekId = 123, PerekTitle = "בראשית א" };
        var changed = new List<string?>();
        viewModel.PropertyChanged += (_, args) => changed.Add(args.PropertyName);

        viewModel.PerekTitle = "שמות ב";

        changed.Should().Contain(nameof(viewModel.DisplayTitle));
        viewModel.DisplayTitle.Should().Be("מאמרים על שמות ב");
    }

    #endregion

    #region Articles Collection Tests

    [Fact]
    public void SetArticles_ShouldUpdateArticlesCollection()
    {
        var viewModel = new ArticlesViewModel { PerekId = 1, PerekTitle = "Test" };
        var articles = CreateTestArticles();

        viewModel.SetArticles(articles);

        viewModel.Articles.Should().HaveCount(3);
        viewModel.HasArticles.Should().BeTrue();
    }

    [Fact]
    public void HasArticles_WhenEmpty_ShouldBeFalse()
    {
        var viewModel = new ArticlesViewModel { PerekId = 1, PerekTitle = "Test" };

        viewModel.HasArticles.Should().BeFalse();
    }

    [Fact]
    public void SetArticles_ShouldClearPreviousArticles()
    {
        var viewModel = new ArticlesViewModel { PerekId = 1, PerekTitle = "Test" };
        viewModel.SetArticles(CreateTestArticles());
        viewModel.Articles.Should().HaveCount(3);

        viewModel.SetArticles(new List<Article> { CreateTestArticle(1) });

        viewModel.Articles.Should().HaveCount(1);
    }

    #endregion

    #region Author Article-Content Search Tests

    private const string SearchResponse = """
        {"data":{"searchArticles":{"total":1,"hits":[
        {"articleId":1,"name":"מאמר תואם","authorName":"הרב משה","authorId":5,"perekId":3,"source":"בראשית ז","abstract":"<h1>כותרת המאמר</h1>","excerpt":"הביטוי מופיע רק בגוף המאמר","score":0.9}]}}}
        """;

    private static (ArticlesViewModel vm, GraphQLTransport http) CreateAuthorViewModel(string searchResponse)
    {
        var storage = new TestStorage();
        var http = new GraphQLTransport(searchResponse);
        var starter = new StarterService(new GraphQLTransport("{}").Client, storage.FileSystem.Object);
        var data = new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object));
        var vm = new ArticlesViewModel(starter, data, new Mock<IAppNavigator>().Object,
            new ArticleService(http.Client));
        vm.AuthorId = 5;
        vm.AuthorName = "הרב משה";
        var first = CreateTestArticle(1);
        first.OpeningPreview = "הפתיחה השמורה של המאמר";
        vm.SetArticles(new List<Article> { first, CreateTestArticle(2) });
        return (vm, http);
    }

    [Fact]
    public async Task ApplySearch_SendsAuthorScope_AndReplacesListingWithContentHits()
    {
        var (vm, http) = CreateAuthorViewModel(SearchResponse);

        await vm.ApplySearchAsync("הביטוי");

        http.Requests.Should().ContainSingle();
        http.Requests[0].Should().Contain("\"authorId\":5");
        vm.Articles.Should().HaveCount(1);
        var article = vm.Articles[0];
        article.Id.Should().Be(1);
        article.PerekDisplayName.Should().Be("בראשית ז");
        article.Author.Should().NotBeNull();
        article.Author!.Name.Should().Be("הרב משה");
        // The hit keeps title, abstract, opening preview and match context separate.
        article.Name.Should().Be("מאמר תואם");
        article.ShortAbstract.Should().Be("כותרת המאמר");
        article.SearchExcerpt.Should().Contain("הביטוי");
        article.OpeningPreview.Should().Be("הפתיחה השמורה של המאמר");
        article.ListPreview.Should().Be(article.SearchExcerpt);
        vm.SearchMessage.Should().BeEmpty();
        vm.IsSearching.Should().BeFalse();
        vm.ShowSearchStatus.Should().BeFalse();
    }

    [Fact]
    public async Task ApplySearch_ClearingQuery_RestoresFullListing()
    {
        var (vm, _) = CreateAuthorViewModel(SearchResponse);
        await vm.ApplySearchAsync("הביטוי");
        vm.Articles.Should().HaveCount(1);

        await vm.ApplySearchAsync("");

        vm.Articles.Should().HaveCount(2);
        vm.Articles.Select(a => a.Id).Should().BeEquivalentTo(new[] { 1, 2 });
        vm.Articles.Single(a => a.Id == 1).ListPreview.Should().Be("הפתיחה השמורה של המאמר");
        vm.SearchMessage.Should().BeEmpty();
    }

    [Fact]
    public async Task ApplySearch_NoMatches_ReportsWithoutPretendingEmptyAuthor()
    {
        var (vm, _) = CreateAuthorViewModel("""{"data":{"searchArticles":{"total":0,"hits":[]}}}""");

        await vm.ApplySearchAsync("חיפוש");

        vm.Articles.Should().BeEmpty();
        vm.SearchMessage.Should().Contain("לא נמצאו");
        vm.EmptyStateText.Should().Be(vm.SearchMessage);
        vm.ShowSearchStatus.Should().BeTrue();
    }

    [Fact]
    public void EmptyStateText_WithoutSearchContext_ShowsPlainCaption()
    {
        var (vm, _) = CreateAuthorViewModel(SearchResponse);

        // No articles yet, no search message: the plain caption wins.
        vm.SetArticles(new List<Article>());
        vm.EmptyStateText.Should().Be("אין מאמרים");

        // A non-empty list also yields the plain caption.
        vm.SetArticles(new List<Article> { CreateTestArticle(1) });
        vm.EmptyStateText.Should().Be("אין מאמרים");
    }

    [Fact]
    public async Task ApplySearch_RequestFails_KeepsListingAndReportsAvailability()
    {
        var (vm, http) = CreateAuthorViewModel(SearchResponse);
        http.Respond = _ => throw new HttpRequestException("offline");

        await vm.ApplySearchAsync("חיפוש");

        vm.Articles.Should().HaveCount(2);
        vm.SearchMessage.Should().NotBeEmpty();
        vm.ErrorMessage.Should().BeEmpty();
        vm.IsSearching.Should().BeFalse();
    }

    [Fact]
    public async Task ApplySearch_NullPage_ReportsAvailabilityWithoutClearingList()
    {
        var (vm, _) = CreateAuthorViewModel("""{"data":{"searchArticles":null}}""");

        await vm.ApplySearchAsync("חיפוש");

        vm.Articles.Should().HaveCount(2);
        vm.SearchMessage.Should().Contain("רשת");
    }

    [Fact]
    public async Task ApplySearch_WhenNotFilteringByAuthor_DoesNothing()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(SearchResponse);
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var data = new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object));
        var vm = new ArticlesViewModel(starter, data, new Mock<IAppNavigator>().Object,
            new ArticleService(http.Client)) { PerekId = 2 };
        vm.SetArticles(new List<Article> { CreateTestArticle(1) });

        await vm.ApplySearchAsync("חיפוש");

        http.Requests.Should().BeEmpty();
        vm.Articles.Should().HaveCount(1);
        vm.SearchMessage.Should().BeEmpty();
    }

    [Fact]
    public async Task ApplySearch_InFlight_ShowsSearchStatus()
    {
        var (vm, _) = CreateAuthorViewModel(SearchResponse);

        var pending = vm.ApplySearchAsync("הביטוי");

        // Debounce keeps the call in-flight: the spinner row is up already.
        vm.IsSearching.Should().BeTrue();
        vm.ShowSearchStatus.Should().BeTrue();

        await pending;
        vm.ShowSearchStatus.Should().BeFalse();
    }

    [Fact]
    public async Task ApplySearch_RapidQueries_OnlyLatestResponseApplies()
    {
        var (vm, http) = CreateAuthorViewModel(SearchResponse);

        var pending = vm.ApplySearchAsync("ראשון");
        var latest = vm.ApplySearchAsync("אחרון");
        await Task.WhenAll(pending, latest);

        // The second call cancels the first mid-debounce; one request fired.
        http.Requests.Count.Should().BeLessThanOrEqualTo(1);
        vm.SearchMessage.Should().BeEmpty();
    }

    [Fact]
    public async Task ApplySearch_HitAuthorInStarter_ReusesLoadedAuthor()
    {
        var storage = new TestStorage();
        var starterHttp = new GraphQLTransport("""
            {"data":{"starter":{"authors":[
            {"id":5,"articlesCount":1,"details":"פרטי הרב","name":"הרב משה"}
            ],"articles":[],"perekArticlesCounters":[0]}}}
            """);
        var starter = new StarterService(starterHttp.Client, storage.FileSystem.Object);
        await starter.LoadAsync(forceReload: true);
        using var http = new GraphQLTransport(SearchResponse);
        var data = new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object));
        var vm = new ArticlesViewModel(starter, data, new Mock<IAppNavigator>().Object,
            new ArticleService(http.Client)) { AuthorId = 5 };

        await vm.ApplySearchAsync("הביטוי");

        // The starter-owned Author instance wins over the hit-name fallback.
        vm.Articles[0].Author!.Details.Should().Be("פרטי הרב");
    }

    [Fact]
    public async Task ApplySearch_HitWithoutSource_FallsBackToPerekSource()
    {
        const string noSource = """
            {"data":{"searchArticles":{"total":1,"hits":[
            {"articleId":42,"name":"מאמר","authorName":"הרב","authorId":5,"perekId":3,"source":null,"excerpt":"x","score":0.9}]}}}
            """;
        var (vm, _) = CreateAuthorViewModel(noSource);

        await vm.ApplySearchAsync("x");

        vm.Articles[0].PerekDisplayName.Should().NotBe("בראשית ז");
    }

    [Fact]
    public async Task ApplySearch_AuthorChangesMidSearch_DiscardsResponse()
    {
        var (vm, http) = CreateAuthorViewModel(SearchResponse);
        http.Respond = _ =>
        {
            vm.AuthorId = 9;
            return Task.FromResult(GraphQLTransport.JsonResponse(SearchResponse));
        };

        await vm.ApplySearchAsync("הביטוי");

        // The response belonged to the previous author's scope — list stays.
        vm.Articles.Select(a => a.Id).Should().BeEquivalentTo(new[] { 1, 2 });
        vm.SearchMessage.Should().BeEmpty();
    }

    [Fact]
    public void AuthorIdChange_ClearsSearchContext()
    {
        var (vm, _) = CreateAuthorViewModel(SearchResponse);
        vm.SearchPhrase = "query";
        vm.SearchMessage = "status";

        vm.AuthorId = 9;

        vm.SearchPhrase.Should().BeEmpty();
        vm.SearchMessage.Should().BeEmpty();
    }

    [Theory]
    [InlineData("הרב משה לוי", "חיפוש במאמרי הרב משה לוי…")]
    [InlineData("רב משה לוי", "חיפוש במאמרי הרב משה לוי…")]
    [InlineData("משה לוי", "חיפוש במאמרי הרב משה לוי…")]
    public void SearchPlaceholder_ScopesToAuthorWithoutDoublingRabbiPrefix(string authorName, string expected)
    {
        var viewModel = new ArticlesViewModel { AuthorId = 5, AuthorName = authorName };

        viewModel.SearchPlaceholder.Should().Be(expected);
    }

    private const string AuthorStarterResponse = """
        {"data":{"starter":{"authors":[{"id":5,"articlesCount":1,"details":"d","name":"הרב משה"}],
        "articles":[{"id":1,"perekId":3,"authorId":5,"abstract":"<h1>כותרת</h1>","name":"מאמר ראשון","priority":1}],
        "perekArticlesCounters":[0,0,1]}}}
        """;

    private const string AuthorArticlesWithPreviewResponse = """
        {"data":{"articlesByAuthorId":[
        {"id":1,"perekId":3,"authorId":5,"abstract":"<h1>כותרת</h1>","openingPreview":"עשרים המילים הראשונות","name":"מאמר ראשון","priority":1}]}}
        """;

    [Fact]
    public async Task LoadArticles_AuthorModeRefreshesCachedRowsWithOpeningPreviews()
    {
        const string starterResponse = AuthorStarterResponse;
        const string authorResponse = AuthorArticlesWithPreviewResponse;
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(starterResponse);
        var requests = 0;
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(++requests == 1 ? starterResponse : authorResponse));
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var data = new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object));
        var vm = new ArticlesViewModel(starter, data, new Mock<IAppNavigator>().Object,
            new ArticleService(http.Client)) { AuthorId = 5, AuthorName = "הרב משה" };

        await vm.LoadArticlesCommand.ExecuteAsync(null);

        vm.Articles.Should().ContainSingle();
        vm.Articles[0].OpeningPreview.Should().Be("עשרים המילים הראשונות");
        vm.Articles[0].ListPreview.Should().Be("עשרים המילים הראשונות");
        http.Requests.Should().HaveCount(2);
        http.Requests[1].Should().Contain("openingPreview");
        vm.ErrorMessage.Should().BeEmpty();
    }

    [Fact]
    public async Task LoadArticles_PreviewRefreshDuringSearchIsRestoredWhenSearchClears()
    {
        const string starterResponse = AuthorStarterResponse;
        const string authorResponse = AuthorArticlesWithPreviewResponse;
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(starterResponse);
        var previewResponse = new TaskCompletionSource<System.Net.Http.HttpResponseMessage>(
            TaskCreationOptions.RunContinuationsAsynchronously);
        var requests = 0;
        http.Respond = _ =>
        {
            var request = Interlocked.Increment(ref requests);
            if (request == 2)
            {
                return previewResponse.Task;
            }
            return Task.FromResult(GraphQLTransport.JsonResponse(request == 1 ? starterResponse : SearchResponse));
        };
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var data = new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object));
        var vm = new ArticlesViewModel(starter, data, new Mock<IAppNavigator>().Object,
            new ArticleService(http.Client)) { AuthorId = 5, AuthorName = "הרב משה" };

        var load = vm.LoadArticlesCommand.ExecuteAsync(null);
        for (var attempt = 0; attempt < 100 && http.Requests.Count < 2; attempt++)
        {
            await Task.Delay(10);
        }
        http.Requests.Should().HaveCount(2);
        await vm.ApplySearchAsync("הביטוי");
        vm.Articles.Should().ContainSingle();
        vm.Articles[0].SearchExcerpt.Should().Contain("הביטוי");

        previewResponse.SetResult(GraphQLTransport.JsonResponse(authorResponse));
        await load;

        vm.Articles.Should().ContainSingle();
        vm.Articles[0].SearchExcerpt.Should().Contain("הביטוי");
        await vm.ApplySearchAsync("");
        vm.Articles.Should().ContainSingle();
        vm.Articles[0].ListPreview.Should().Be("עשרים המילים הראשונות");
    }

    [Fact]
    public async Task LoadArticles_EmptyAuthorPreviewRefreshKeepsCachedRowsUsable()
    {
        const string starterResponse = AuthorStarterResponse;
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(starterResponse);
        var requests = 0;
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(++requests == 1
            ? starterResponse
            : """{"data":{"articlesByAuthorId":[]}}"""));
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var data = new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object));
        var vm = new ArticlesViewModel(starter, data, new Mock<IAppNavigator>().Object,
            new ArticleService(http.Client)) { AuthorId = 5, AuthorName = "הרב משה" };

        await vm.LoadArticlesCommand.ExecuteAsync(null);

        vm.Articles.Should().ContainSingle();
        vm.Articles[0].Name.Should().Be("מאמר ראשון");
        vm.Articles[0].OpeningPreview.Should().BeNull();
        vm.ErrorMessage.Should().BeEmpty();
    }

    [Fact]
    public async Task LoadArticles_AuthorChangeDuringPreviewRefreshDiscardsStaleRows()
    {
        const string starterResponse = AuthorStarterResponse;
        const string authorResponse = AuthorArticlesWithPreviewResponse;
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(starterResponse);
        var previewResponse = new TaskCompletionSource<System.Net.Http.HttpResponseMessage>(
            TaskCreationOptions.RunContinuationsAsynchronously);
        var requests = 0;
        http.Respond = _ => Interlocked.Increment(ref requests) == 1
            ? Task.FromResult(GraphQLTransport.JsonResponse(starterResponse))
            : previewResponse.Task;
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var data = new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object));
        var vm = new ArticlesViewModel(starter, data, new Mock<IAppNavigator>().Object,
            new ArticleService(http.Client)) { AuthorId = 5, AuthorName = "הרב משה" };

        var load = vm.LoadArticlesCommand.ExecuteAsync(null);
        for (var attempt = 0; attempt < 100 && http.Requests.Count < 2; attempt++)
        {
            await Task.Delay(10);
        }
        http.Requests.Should().HaveCount(2);
        vm.AuthorId = 9;
        previewResponse.SetResult(GraphQLTransport.JsonResponse(authorResponse));
        await load;

        vm.Articles.Should().ContainSingle();
        vm.Articles[0].OpeningPreview.Should().BeNull();
        vm.ErrorMessage.Should().BeEmpty();
    }

    [Fact]
    public async Task LoadArticles_AuthorPreviewRefreshFailureKeepsCachedRowsUsable()
    {
        const string starterResponse = AuthorStarterResponse;
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(starterResponse);
        var requests = 0;
        http.Respond = _ => ++requests == 1
            ? Task.FromResult(GraphQLTransport.JsonResponse(starterResponse))
            : throw new HttpRequestException("offline");
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var data = new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object));
        var vm = new ArticlesViewModel(starter, data, new Mock<IAppNavigator>().Object,
            new ArticleService(http.Client)) { AuthorId = 5, AuthorName = "הרב משה" };

        await vm.LoadArticlesCommand.ExecuteAsync(null);

        vm.Articles.Should().ContainSingle();
        vm.Articles[0].Name.Should().Be("מאמר ראשון");
        vm.Articles[0].OpeningPreview.Should().BeNull();
        vm.ErrorMessage.Should().BeEmpty();
    }

    [Fact]
    public void AuthorHeaderStaysEmptyAndSearchPlaceholderKeepsGenericPromptOutsideAuthorMode()
    {
        var viewModel = new ArticlesViewModel();

        viewModel.AuthorImageUrl.Should().BeEmpty();
        viewModel.SearchPlaceholder.Should().Be("חיפוש תוכן מאמרים...");
    }

    [Fact]
    public void AuthorImageUrl_UsesTheHighResolutionAuthorPortrait()
    {
        var viewModel = new ArticlesViewModel { AuthorId = 42 };

        viewModel.AuthorImageUrl.Should().EndWith("/authors/high-res/42.jpg");
    }

    [Fact]
    public void ListPreview_UsesOpeningPreviewOutsideSearch()
    {
        var article = CreateTestArticle(1);
        article.OpeningPreview = "פתיחה קצרה";

        article.ListPreview.Should().Be("פתיחה קצרה");
    }

    [Fact]
    public void ListPreview_IgnoresBlankSearchContextOutsideSearch()
    {
        var article = CreateTestArticle(1);
        article.OpeningPreview = "פתיחה קצרה";
        article.SearchExcerpt = "   ";

        article.ListPreview.Should().Be("פתיחה קצרה");
    }

    [Fact]
    public void ListPreview_WithoutPreviewTextIsEmpty()
    {
        CreateTestArticle(1).ListPreview.Should().BeEmpty();
    }

    #endregion

    #region Helper Methods

    private static List<Article> CreateTestArticles()
    {
        return new List<Article>
        {
            CreateTestArticle(1),
            CreateTestArticle(2),
            CreateTestArticle(3)
        };
    }

    private static Article CreateTestArticle(int id)
    {
        return new Article
        {
            Id = id,
            Abstract = $"<H1>Article {id} Title</H1>",
            ArticleContent = $"Content for article {id}",
            AuthorId = 1,
            PerekId = 1,
            Priority = 1,
            Name = $"Article {id}"
        };
    }

    #endregion
}
