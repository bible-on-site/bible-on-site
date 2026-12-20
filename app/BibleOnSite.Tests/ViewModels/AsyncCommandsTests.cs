using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.Tests.Support;
using BibleOnSite.ViewModels;
using Microsoft.Maui.ApplicationModel.DataTransfer;

namespace BibleOnSite.Tests.ViewModels;

public class AsyncCommandsTests
{
    private const string Response = """
        {"data":{"starter":{"authors":[{"id":1,"articlesCount":2,"details":"bio","name":"הרב משה"}],
        "articles":[{"id":7,"perekId":2,"authorId":1,"abstract":"intro","name":"Article","priority":3}],
        "perekArticlesCounters":[0,1,0]}}}
        """;

    [Fact]
    public async Task Authors_LoadsApiDataOnce_AndClearsLoadingState()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var vm = new AuthorsViewModel(starter, new SyncMainThreadMarshaller());
        await vm.LoadAuthorsCommand.ExecuteAsync(null);
        vm.Authors.Single().Name.Should().Be("הרב משה");
        vm.IsLoading.Should().BeFalse();
        vm.ErrorMessage.Should().BeEmpty();
        await vm.LoadAuthorsAsync();
        http.Requests.Should().ContainSingle();
    }

    [Fact]
    public async Task Authors_WhenCachedRefreshFails_KeepsLastGoodListAsRefreshError()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var seed = new StarterService(http.Client, storage.FileSystem.Object);
        await seed.LoadAsync();

        http.Respond = _ => throw new HttpRequestException("offline");
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var vm = new AuthorsViewModel(starter, new SyncMainThreadMarshaller());

        await vm.LoadAuthorsAsync();

        vm.Authors.Single().Name.Should().Be("הרב משה", "the failed refresh must not clear the cache snapshot");
        vm.HasRefreshError.Should().BeTrue();
        vm.HasBlockingError.Should().BeFalse();
        vm.ErrorMessage.Should().Contain("offline");
    }

    [Fact]
    public async Task Authors_BackgroundSnapshotUpdate_PreservesSearchPhraseAndFilteredList()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var vm = new AuthorsViewModel(starter, new SyncMainThreadMarshaller());
        await vm.LoadAuthorsAsync();
        vm.SearchPhrase = "משה";
        vm.FilteredAuthors.Should().ContainSingle();

        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(Response.Replace("הרב משה", "הרב משה המעודכן")));
        await starter.LoadAsync(forceReload: true);

        vm.SearchPhrase.Should().Be("משה", "refreshing the data must not reset the user's open search");
        vm.FilteredAuthors.Should().ContainSingle();
        vm.FilteredAuthors[0].Name.Should().Be("הרב משה המעודכן");
    }

    [Fact]
    public async Task Authors_BackgroundSnapshotUpdate_AfterRefreshFailure_ClearsTheStaleError()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var seed = new StarterService(http.Client, storage.FileSystem.Object);
        await seed.LoadAsync();
        http.Respond = _ => throw new HttpRequestException("offline");
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var vm = new AuthorsViewModel(starter, new SyncMainThreadMarshaller());
        await vm.LoadAuthorsAsync();
        vm.HasRefreshError.Should().BeTrue();

        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(Response));
        await starter.LoadAsync(forceReload: true);

        vm.ErrorMessage.Should().BeEmpty("a successful snapshot supersedes the retry banner");
        vm.HasError.Should().BeFalse();
    }

    [Fact]
    public async Task Authors_CacheSnapshotAfterFailure_KeepsTheRefreshError()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var seed = new StarterService(http.Client, storage.FileSystem.Object);
        await seed.LoadAsync();
        var cachePath = Path.Join(storage.Root, "starter_cache.json");
        var cacheJson = await File.ReadAllTextAsync(cachePath);
        File.Delete(cachePath);

        http.Respond = _ => throw new HttpRequestException("offline");
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var vm = new AuthorsViewModel(starter, new SyncMainThreadMarshaller());
        await vm.LoadAuthorsAsync();
        vm.HasBlockingError.Should().BeTrue();

        await File.WriteAllTextAsync(cachePath, cacheJson);
        (await starter.LoadCachedAsync()).Should().BeTrue();

        vm.Authors.Should().ContainSingle("the cache snapshot still renders when it arrives");
        vm.HasRefreshError.Should().BeTrue(
            "a cache notification alone does not prove the failed refresh recovered");
        vm.ErrorMessage.Should().Contain("offline");
    }

    [Fact]
    public async Task Authors_ReappearingAfterDetachedSnapshot_AppliesTheMissedAuthors()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var vm = new AuthorsViewModel(starter, new SyncMainThreadMarshaller());
        await vm.LoadAuthorsAsync();
        vm.DetachStarterUpdates();

        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(Response.Replace("הרב משה", "הרב משה המעודכן")));
        await starter.LoadAsync(forceReload: true);
        vm.Authors.Single().Name.Should().Be("הרב משה", "the detached page must not observe the background write");

        vm.AttachStarterUpdates();
        await vm.LoadAuthorsAsync();

        vm.Authors.Single().Name.Should().Be("הרב משה המעודכן",
            "returning to the page synchronizes the snapshot missed while it was detached");
    }

    [Fact]
    public async Task Authors_NoMatchSearch_UsesSuccessfulEmptyStateRatherThanFailure()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var vm = new AuthorsViewModel(starter, new SyncMainThreadMarshaller());
        await vm.LoadAuthorsAsync();

        vm.SearchPhrase = "שם שלא קיים";

        vm.FilteredAuthors.Should().BeEmpty();
        vm.HasError.Should().BeFalse();
        vm.ShowEmptyState.Should().BeTrue();
        vm.EmptyStateMessage.Should().Be("לא נמצאו רבנים התואמים את החיפוש");
    }

    [Fact]
    public async Task Authors_NoMatchSearchDuringRefreshFailure_StillReportsTheEmptySavedList()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var seed = new StarterService(http.Client, storage.FileSystem.Object);
        await seed.LoadAsync();
        http.Respond = _ => throw new HttpRequestException("offline");
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var vm = new AuthorsViewModel(starter, new SyncMainThreadMarshaller());
        await vm.LoadAuthorsAsync();
        vm.HasRefreshError.Should().BeTrue();

        vm.SearchPhrase = "שם שלא קיים";

        vm.FilteredAuthors.Should().BeEmpty();
        vm.ShowEmptyState.Should().BeTrue(
            "a non-blocking refresh failure must not hide the saved list's search result state");
        vm.EmptyStateMessage.Should().Be("לא נמצאו רבנים התואמים את החיפוש");
    }

    [Fact]
    public async Task Lists_WhenRequestFails_ReportErrorAndResetLoadingState()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport();
        http.Respond = _ => throw new HttpRequestException("offline");
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var authors = new AuthorsViewModel(starter, new SyncMainThreadMarshaller());
        await authors.LoadAuthorsAsync();
        authors.IsLoading.Should().BeFalse();
        authors.ErrorMessage.Should().Contain("offline");
        authors.HasBlockingError.Should().BeTrue("without a last-good list the failure is retryable page state");
        authors.HasRefreshError.Should().BeFalse();
        authors.ShowEmptyState.Should().BeFalse("an API failure must not render as a genuine empty search result");
        var articles = new ArticlesViewModel(starter,
            new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object)), new Mock<IAppNavigator>().Object);
        await articles.LoadArticlesCommand.ExecuteAsync(null);
        articles.IsLoading.Should().BeFalse();
        articles.ErrorMessage.Should().Contain("offline");
    }

    [Fact]
    public async Task Articles_LoadsByPerekAndAuthor_AndNavigatesWithIds()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var data = new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object));
        var navigator = new Mock<IAppNavigator>();
        // Keep the cached author and article when the preview endpoint has no rows.
        using var previews = new GraphQLTransport("""{"data":{"articlesByAuthorId":[]}}""");
        var vm = new ArticlesViewModel(starter, data, navigator.Object,
            new ArticleService(previews.Client)) { PerekId = 2 };
        await vm.LoadArticlesAsync();
        previews.Requests.Should().BeEmpty();
        vm.Articles.Single().Id.Should().Be(7);
        vm.HasArticles.Should().BeTrue();
        vm.AuthorId = 1;
        await vm.LoadArticlesAsync();
        using var request = System.Text.Json.JsonDocument.Parse(previews.Requests.Single());
        request.RootElement.GetProperty("query").GetString().Should().Contain("articlesByAuthorId");
        request.RootElement.GetProperty("variables").GetProperty("authorId").GetInt32().Should().Be(1);
        vm.Articles.Single().Author!.Name.Should().Be("הרב משה");
        await vm.OpenArticleCommand.ExecuteAsync(vm.Articles.Single());
        navigator.Verify(n => n.GoToAsync("articleDetail?articleId=7&perekId=2"), Times.Once);
        await vm.OpenArticleAsync(null!);
        vm.AuthorId = null;
        vm.PerekId = 0;
        await vm.LoadArticlesAsync();
        vm.Articles.Should().BeEmpty();
        vm.HasArticles.Should().BeFalse();
    }

    [Fact]
    public async Task ArticleDetail_SharesTextAndUrl_AndEscapesAuthorRoute()
    {
        var navigator = new Mock<IAppNavigator>();
        var share = new Mock<IShare>();
        var vm = new ArticleDetailViewModel(navigator.Object, share.Object);
        await vm.ShareAsync();
        await vm.GoToAuthorAsync();
        share.Verify(s => s.RequestAsync(It.IsAny<ShareTextRequest>()), Times.Never);
        vm.SetArticle(new Article { Id = 7, PerekId = 2, Name = "Article", Abstract = "<H1>Article</H1>", Author = new Author { Id = 9, Name = "משה & אהרן", Details = "" } });
        await vm.ShareCommand.ExecuteAsync(null);
        share.Verify(s => s.RequestAsync(It.Is<ShareTextRequest>(r => r.Uri == "https://תנך.co.il/929/2/7" && r.Text == "Article - משה & אהרן")), Times.Once);
        await vm.GoToAuthorCommand.ExecuteAsync(null);
        navigator.Verify(n => n.GoToAsync("ArticlesPage?authorId=9&authorName=" + Uri.EscapeDataString("משה & אהרן")), Times.Once);
        await vm.GoBackCommand.ExecuteAsync(null);
        navigator.Verify(n => n.GoToAsync(".."), Times.Once);
    }

    [Fact]
    public async Task Perek_NavigationUsesEscapedTitle_AndReportsRouteFailures()
    {
        var navigator = new Mock<IAppNavigator>();
        var vm = new PerekViewModel(PreferencesService.CreateForTesting(new InMemoryPreferencesStorage()), null,
            null, null, null, navigator.Object, null, null);
        await vm.GoToArticlesAsync();
        navigator.Verify(n => n.GoToAsync(It.IsAny<string>()), Times.Never);
        vm.Perek = new Perek { PerekId = 2, SeferName = "בראשית", PerekNumber = 2,
            Date = "", HebDate = "", SeferTanahUsName = "Genesis", Tseit = "" };
        await vm.GoToArticlesCommand.ExecuteAsync(null);
        navigator.Verify(n => n.GoToAsync("ArticlesPage?perekId=2&perekTitle=" + Uri.EscapeDataString("בראשית ב")), Times.Once);
        await vm.GoToAuthorsCommand.ExecuteAsync(null);
        navigator.Verify(n => n.GoToAsync("AuthorsPage"), Times.Once);
        navigator.Setup(n => n.GoToAsync(It.IsAny<string>())).ThrowsAsync(new IOException("route unavailable"));
        await vm.GoToArticlesAsync();
        await vm.GoToAuthorsAsync();
        navigator.Verify(n => n.DisplayAlertAsync("שגיאה", It.Is<string>(m => m.Contains("route unavailable")), "אישור"), Times.Exactly(2));
    }

    [Fact]
    public async Task Search_ClearsEmptyQueries_AndPopulatesAuthorResultsWithEnabledFilters()
    {
        var vm = new SearchViewModel();
        vm.SetAuthors([new Author { Id = 1, Name = "הרב משה", Details = "" }]);
        vm.SetFilterEnabled(SearchFilter.Perek, false);
        vm.SetFilterEnabled(SearchFilter.Pasuk, false);
        vm.SetFilterEnabled(SearchFilter.Perush, false);
        // This test covers local author results; remote kinds stay out (#2454
        // enables them by default).
        vm.SetFilterEnabled(SearchFilter.Articles, false);
        vm.SetFilterEnabled(SearchFilter.Tanahpedia, false);
        vm.SearchPhrase = "משה";
        await vm.SearchAsync(TestContext.Current.CancellationToken);
        vm.SearchResults.Should().ContainSingle().Which.Should().BeOfType<AuthorSearchResult>();
        vm.IsLoading.Should().BeFalse();
        vm.SetFilterEnabled(SearchFilter.Author, false);
        vm.SetFilterEnabled(SearchFilter.Perek, false);
        await vm.SearchAsync(TestContext.Current.CancellationToken);
        vm.SearchResults.Should().BeEmpty();
        vm.SetSeferGroupFilterEnabled(0, true);
        vm.IsSeferGroupFilterEnabled(0).Should().BeTrue();
        vm.SearchPhrase = "";
        vm.GetAuthorResults().Should().BeEmpty("the author filter is disabled");
        vm.SetFilterEnabled(SearchFilter.Author, true);
        vm.GetAuthorResults().Should().ContainSingle().Which.Author.Name.Should().Be("הרב משה");
        await vm.SearchAsync(TestContext.Current.CancellationToken);
        vm.SearchResults.Should().BeEmpty();
    }

    [Fact]
    public async Task Authors_AttachTwice_KeepsExactlyOneSubscription()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var vm = new AuthorsViewModel(starter, new SyncMainThreadMarshaller());
        await vm.LoadAuthorsAsync();

        vm.AttachStarterUpdates();
        // A duplicated subscription would apply every snapshot twice; count the
        // collection resets so the test actually observes the application count.
        var resets = 0;
        vm.Authors.CollectionChanged += (_, e) =>
        {
            if (e.Action == System.Collections.Specialized.NotifyCollectionChangedAction.Reset)
            {
                resets++;
            }
        };
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(Response.Replace("הרב משה", "הרב משה המעודכן")));
        await starter.LoadAsync(forceReload: true);

        vm.Authors.Single().Name.Should().Be("הרב משה המעודכן");
        resets.Should().Be(1, "a repeated attach must keep exactly one snapshot application per event");
    }

    [Fact]
    public async Task Authors_DetachWhenNotListening_IsANoOp()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var vm = new AuthorsViewModel(starter, new SyncMainThreadMarshaller());
        vm.DetachStarterUpdates();

        vm.DetachStarterUpdates();

        await vm.LoadAuthorsAsync();
        vm.Authors.Single().Name.Should().Be("הרב משה",
            "detaching twice must not break the explicit load path");
    }

    [Fact]
    public async Task Authors_EmptySuccessfulResult_UsesAvailableEmptyState()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(
            """{"data":{"starter":{"authors":[],"articles":[],"perekArticlesCounters":[]}}}""");
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var vm = new AuthorsViewModel(starter, new SyncMainThreadMarshaller());

        await vm.LoadAuthorsAsync();

        vm.FilteredAuthors.Should().BeEmpty();
        vm.HasError.Should().BeFalse();
        vm.ShowEmptyState.Should().BeTrue();
        vm.EmptyStateMessage.Should().Be("אין רבנים זמינים כרגע",
            "a blank search over a genuinely empty result is not a search miss");
    }

    [Fact]
    public async Task Authors_RetryLoad_RefreshesTheNetworkAgain()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var vm = new AuthorsViewModel(starter, new SyncMainThreadMarshaller());
        await vm.LoadAuthorsAsync();
        http.Requests.Count.Should().Be(1);

        var showedBlockingSpinner = false;
        vm.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(AuthorsViewModel.IsLoading) && vm.IsLoading)
            {
                showedBlockingSpinner = true;
            }
        };
        await vm.RetryLoadAuthorsAsync();

        http.Requests.Count.Should().Be(2, "retry is the user's explicit refresh and always hits the network");
        vm.Authors.Single().Name.Should().Be("הרב משה");
        showedBlockingSpinner.Should().BeFalse("the list was already populated, so retry never shows the blocking spinner");
        vm.IsLoading.Should().BeFalse();
    }

    [Fact]
    public async Task Authors_BackgroundSnapshot_OnWorkerThread_MarshalsThroughTheMainThread()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var marshaller = new SyncMainThreadMarshaller { IsMainThread = false };
        var vm = new AuthorsViewModel(starter, marshaller);
        await vm.LoadAuthorsAsync();

        var marshalledBefore = marshaller.BeginInvokeCount;
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(Response.Replace("הרב משה", "הרב משה המעודכן")));
        await starter.LoadAsync(forceReload: true);

        marshaller.BeginInvokeCount.Should().BeGreaterThan(marshalledBefore,
            "the background snapshot observed off the main thread must be marshalled onto it");
        vm.Authors.Single().Name.Should().Be("הרב משה המעודכן");
    }

    [Fact]
    public async Task Authors_LoadFailureBoundary_SurfacesUnexpectedFailureAsError()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var starter = new StarterService(http.Client, storage.FileSystem.Object);
        var vm = new AuthorsViewModel(starter, new SyncMainThreadMarshaller());
        // One-shot failing observer: stands in for any unexpected failure inside the
        // load pipeline; the failure boundary must convert it into a user message
        // instead of letting it escape as a crash.
        var failed = false;
        vm.PropertyChanged += (_, _) =>
        {
            if (!failed)
            {
                failed = true;
                throw new InvalidOperationException("observer blew up");
            }
        };

        await vm.LoadAuthorsAsync();

        vm.ErrorMessage.Should().Contain("observer blew up");
        failed.Should().BeTrue();
    }
}
