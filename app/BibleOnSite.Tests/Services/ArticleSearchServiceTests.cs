using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.Tests.Support;
using BibleOnSite.ViewModels;
using GraphQL;
using GraphQL.Client.Abstractions.Websocket;
using GraphQL.Client.Http;

namespace BibleOnSite.Tests.Services;

public class ArticleSearchServiceTests
{
    private const string SearchResponse = """
        {"data":{"searchArticles":{"total":2,"hits":[
        {"articleId":11,"name":"מאמר ראשון","authorName":"רש\"י","authorId":3,"perekId":1,"source":"בראשית א","excerpt":"קטע ראשון על בראשית","score":0.9,"readingMetric":{"wordCount":225,"estimatedSeconds":61,"wordsPerMinute":220,"calcVersion":1,"sourceHash":"hash"}},
        {"articleId":12,"name":"מאמר שני","authorName":"רמב\"ן","authorId":4,"perekId":2,"source":"בראשית ב","excerpt":"קטע שני","score":0.5}]}}}
        """;

    [Fact]
    public async Task SearchArticles_MapsHitsAndTotal()
    {
        using var http = new GraphQLTransport(SearchResponse);
        var service = new ArticleService(http.Client);

        var page = await service.SearchArticlesAsync("בראשית", 20, cancellationToken: TestContext.Current.CancellationToken);

        page.Should().NotBeNull();
        page!.Total.Should().Be(2);
        page.Hits.Should().HaveCount(2);
        page.Hits[0].ArticleId.Should().Be(11);
        page.Hits[0].Name.Should().Be("מאמר ראשון");
        page.Hits[0].AuthorName.Should().Be("רש\"י");
        page.Hits[0].PerekId.Should().Be(1);
        page.Hits[0].Source.Should().Be("בראשית א");
        page.Hits[0].Excerpt.Should().Be("קטע ראשון על בראשית");
        page.Hits[0].Score.Should().BeApproximately(0.9f, 0.001f);
        page.Hits[0].ReadingMetric.Should().NotBeNull();
        page.Hits[0].ReadingMetric!.EstimatedSeconds.Should().Be(61);
        page.Hits[1].ReadingMetric.Should().BeNull("missing metadata degrades to no badge");
        http.Requests.Single().Should().Contain("\"phrase\":\"בראשית\"");
        http.Requests.Single().Should().Contain("searchArticles");
    }

    [Fact]
    public async Task SearchArticles_WithAuthorId_SendsAuthorScopeVariable()
    {
        using var http = new GraphQLTransport(SearchResponse);
        var service = new ArticleService(http.Client);

        var page = await service.SearchArticlesAsync("בראשית", 20, authorId: 3,
            cancellationToken: TestContext.Current.CancellationToken);

        page.Should().NotBeNull();
        http.Requests.Single().Should().Contain("\"authorId\":3");
        http.Requests.Single().Should().Contain("authorId: $authorId");
    }

    [Fact]
    public async Task SearchArticles_WithoutAuthorId_SendsNullScope()
    {
        using var http = new GraphQLTransport(SearchResponse);
        var service = new ArticleService(http.Client);

        await service.SearchArticlesAsync("בראשית", 20, cancellationToken: TestContext.Current.CancellationToken);

        http.Requests.Single().Should().Contain("\"authorId\":null");
    }

    [Fact]
    public async Task SearchArticles_GraphQlErrors_Throw()
    {
        using var http = new GraphQLTransport("{\"errors\":[{\"message\":\"phrase too long\"}]}");
        var service = new ArticleService(http.Client);
        await FluentActions.Awaiting(() => service.SearchArticlesAsync("x", 20))
            .Should().ThrowAsync<GraphQLException>();
    }

    [Fact]
    public async Task SearchArticles_TransportFailure_Propagates()
    {
        using var http = new GraphQLTransport();
        http.Respond = _ => throw new HttpRequestException("offline");
        var service = new ArticleService(http.Client);
        await FluentActions.Awaiting(() => service.SearchArticlesAsync("x", 20))
            .Should().ThrowAsync<Exception>();
    }

    [Fact]
    public async Task SearchArticles_Timeout_ThrowsTimeoutException()
    {
        using var http = new GraphQLTransport();
        http.Respond = async token =>
        {
            await Task.Delay(TimeSpan.FromMinutes(1), token);
            return GraphQLTransport.JsonResponse("{}");
        };
        var service = new ArticleService(http.Client);
        await FluentActions.Awaiting(() =>
                service.SearchArticlesAsync("x", 20, timeout: TimeSpan.FromMilliseconds(50)))
            .Should().ThrowAsync<TimeoutException>();
    }

    [Fact]
    public async Task SearchArticles_CallerCancellation_PropagatesCancellation()
    {
        using var http = new GraphQLTransport();
        http.Respond = async token =>
        {
            await Task.Delay(TimeSpan.FromMinutes(1), token);
            return GraphQLTransport.JsonResponse("{}");
        };
        var service = new ArticleService(http.Client);
        using var cts = new CancellationTokenSource(TimeSpan.FromMilliseconds(50));
        await FluentActions.Awaiting(() => service.SearchArticlesAsync("x", 20, cancellationToken: cts.Token))
            .Should().ThrowAsync<OperationCanceledException>();
    }

    [Fact]
    public async Task SearchViewModel_AddsRemoteArticleResults_WhenFilterEnabled()
    {
        using var http = new GraphQLTransport(SearchResponse);
        var service = new ArticleService(http.Client);
        await using var storage = new TestStorage();
        var vm = new SearchViewModel(
            new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object)),
            null,
            service)
        { SearchPhrase = "בראשית" };
        foreach (var filter in new[] { SearchFilter.Author, SearchFilter.Pasuk, SearchFilter.Perush, SearchFilter.Perek })
        {
            vm.SetFilterEnabled(filter, false);
        }
        // Remote kinds are on by default (#2454); enabling stays explicit here.
        vm.SetFilterEnabled(SearchFilter.Articles, true);

        await vm.SearchAsync(TestContext.Current.CancellationToken);

        var articles = vm.SearchResults.OfType<ArticleSearchResult>().ToList();
        articles.Should().HaveCount(2);
        articles[0].ArticleId.Should().Be(11);
        articles[0].Title.Should().Be("מאמר ראשון");
        articles[0].Source.Should().Be("בראשית א");
        articles[0].ResultType.Should().Be(SearchFilter.Articles);
        articles[0].Category.Should().Be("תוכן מאמרים");
        articles[0].ReadingMetric!.EstimatedSeconds.Should().Be(61);
        articles[0].ReadingTimeBadge.Should().Be("זמן קריאה משוער: 2 דקות");
        articles[1].ReadingTimeBadge.Should().BeNull("the second hit has no metric row");
        vm.IsLoading.Should().BeFalse();
        vm.AvailabilityMessage.Should().BeEmpty();
    }

    [Fact]
    public async Task SearchViewModel_ArticleSearchFailure_SetsAvailabilityMessage_WithoutLosingLocalResults()
    {
        using var http = new GraphQLTransport();
        http.Respond = _ => throw new HttpRequestException("offline");
        var service = new ArticleService(http.Client);
        await using var storage = new TestStorage();
        var vm = new SearchViewModel(
            new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object)),
            null,
            service)
        { SearchPhrase = "בראשית" };
        vm.SetAuthors([new Author { Id = 1, Name = "בראשית בוטנר", Details = "" }]);
        foreach (var filter in new[] { SearchFilter.Pasuk, SearchFilter.Perush, SearchFilter.Perek })
        {
            vm.SetFilterEnabled(filter, false);
        }
        vm.SetFilterEnabled(SearchFilter.Articles, true);

        await vm.SearchAsync(TestContext.Current.CancellationToken);

        vm.SearchResults.Should().ContainSingle().Which.Should().BeOfType<AuthorSearchResult>();
        vm.AvailabilityMessage.Should().Contain("חיבור רשת");
        vm.ErrorMessage.Should().BeEmpty();
        vm.IsLoading.Should().BeFalse();
    }

    [Fact]
    public async Task HasRegainedAvailableKind_ReflectsSkippedKindsAcrossReconnect()
    {
        var online = false;
        await using var storage = new TestStorage();
        var vm = new SearchViewModel(
            new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object)),
            null,
            null)
        {
            SearchPhrase = "בראשית",
            NetworkProbe = () => online,
            CommentaryPackProbe = () => true,
        };
        // Only remote kinds stay selected — offline they are skipped (#2454).
        foreach (var filter in new[] { SearchFilter.Author, SearchFilter.Pasuk, SearchFilter.Perush, SearchFilter.Perek })
        {
            vm.SetFilterEnabled(filter, false);
        }

        vm.HasRegainedAvailableKind().Should().BeFalse("nothing skipped before the first search");
        await vm.SearchAsync(TestContext.Current.CancellationToken);
        vm.HasRegainedAvailableKind().Should().BeFalse("still offline");

        online = true;

        vm.HasRegainedAvailableKind().Should().BeTrue("the skipped remote kinds can serve now");
    }

    [Fact]
    public async Task SearchViewModel_DisabledArticleFilter_SkipsRemoteCall()
    {
        using var http = new GraphQLTransport(SearchResponse);
        var service = new ArticleService(http.Client);
        await using var storage = new TestStorage();
        var vm = new SearchViewModel(
            new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object)),
            null,
            service)
        { SearchPhrase = "בראשית" };
        vm.SetAuthors([new Author { Id = 1, Name = "בראשית בוטנר", Details = "" }]);
        foreach (var filter in new[] { SearchFilter.Pasuk, SearchFilter.Perush, SearchFilter.Perek, SearchFilter.Articles })
        {
            vm.SetFilterEnabled(filter, false);
        }

        await vm.SearchAsync(TestContext.Current.CancellationToken);

        http.Requests.Should().BeEmpty();
        vm.SearchResults.Should().ContainSingle().Which.Should().BeOfType<AuthorSearchResult>();
    }

    [Fact]
    public async Task SearchViewModel_ArticlesFilter_EnabledByDefault_MergesRemoteResults()
    {
        // #2454: every kind starts selected; a network-backed kind is skipped
        // only while actually offline, not by default.
        using var http = new GraphQLTransport(SearchResponse);
        var service = new ArticleService(http.Client);
        await using var storage = new TestStorage();
        var vm = new SearchViewModel(
            new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object)),
            null,
            service)
        { SearchPhrase = "בראשית" };

        vm.IsFilterEnabled(SearchFilter.Articles).Should().BeTrue();
        foreach (var filter in new[] { SearchFilter.Author, SearchFilter.Pasuk, SearchFilter.Perush, SearchFilter.Perek })
        {
            vm.SetFilterEnabled(filter, false);
        }

        await vm.SearchAsync(TestContext.Current.CancellationToken);

        http.Requests.Should().NotBeEmpty();
        vm.SearchResults.Should().Contain(r => r is ArticleSearchResult);
    }

    [Fact]
    public async Task SearchViewModel_OfflineArticlesFilter_IsSkippedWithoutLosingIntent()
    {
        // #2454: offline skips the remote request but keeps the selection.
        using var http = new GraphQLTransport(SearchResponse);
        var service = new ArticleService(http.Client);
        await using var storage = new TestStorage();
        var vm = new SearchViewModel(
            new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object)),
            null,
            service)
        { SearchPhrase = "בראשית", NetworkProbe = () => false };
        vm.SetAuthors([new Author { Id = 1, Name = "בראשית בוטנר", Details = "" }]);
        foreach (var filter in new[] { SearchFilter.Pasuk, SearchFilter.Perush, SearchFilter.Perek })
        {
            vm.SetFilterEnabled(filter, false);
        }

        await vm.SearchAsync(TestContext.Current.CancellationToken);

        http.Requests.Should().BeEmpty();
        vm.IsFilterEnabled(SearchFilter.Articles).Should().BeTrue();
        vm.AvailabilityMessage.Should().Contain("חיבור רשת");
        vm.SearchResults.Should().ContainSingle().Which.Should().BeOfType<AuthorSearchResult>();
    }

    [Fact]
    public async Task SearchViewModel_CancelledSearch_DropsStaleArticleResults()
    {
        var gate = new TaskCompletionSource<HttpResponseMessage>();
        using var http = new GraphQLTransport();
        // Each request gets its own response object after the gate — the
        // cancelled search's in-flight request and the live one must not share
        // a response stream, just like real network responses.
        http.Respond = async token =>
        {
            await gate.Task.WaitAsync(token);
            return GraphQLTransport.JsonResponse(SearchResponse);
        };
        var service = new ArticleService(http.Client);
        await using var storage = new TestStorage();
        var vm = new SearchViewModel(
            new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object)),
            null,
            service)
        { SearchPhrase = "בראשית" };
        foreach (var filter in new[] { SearchFilter.Author, SearchFilter.Pasuk, SearchFilter.Perush, SearchFilter.Perek })
        {
            vm.SetFilterEnabled(filter, false);
        }
        vm.SetFilterEnabled(SearchFilter.Articles, true);

        var pending = vm.SearchAsync(TestContext.Current.CancellationToken);
        // Newer phrase cancels the in-flight search — the stale response must
        // never overwrite the next query's results.
        vm.SearchPhrase = "שמות";
        var latest = vm.SearchAsync(TestContext.Current.CancellationToken);
        gate.SetResult(GraphQLTransport.JsonResponse(SearchResponse));
        await Task.WhenAll(pending, latest);

        vm.SearchResults.Should().AllBeOfType<ArticleSearchResult>();
        vm.SearchResults.Should().HaveCount(2);
        vm.IsLoading.Should().BeFalse();
    }

    [Fact]
    public async Task SearchViewModel_LateProviderResponsesDoNotReplaceNewGlobalResults()
    {
        var testToken = TestContext.Current.CancellationToken;
        var articleStarted = new TaskCompletionSource<CancellationToken>(TaskCreationOptions.RunContinuationsAsynchronously);
        var articleRelease = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var tanahpediaStarted = new TaskCompletionSource<CancellationToken>(TaskCreationOptions.RunContinuationsAsynchronously);
        var tanahpediaRelease = new TaskCompletionSource<List<TanahpediaSearchHit>>(TaskCreationOptions.RunContinuationsAsynchronously);
        var decoded = 0;
        var json = BaseGraphQLService.CreateSerializer();
        var serializer = new Mock<IGraphQLWebsocketJsonSerializer>();
        serializer.Setup(value => value.SerializeToString(It.IsAny<GraphQLRequest>()))
            .Returns<GraphQLRequest>(json.SerializeToString);
        serializer.Setup(value => value.DeserializeFromUtf8StreamAsync<ArticleService.SearchArticlesResponse>(
                It.IsAny<Stream>(), It.IsAny<CancellationToken>()))
            .Returns(async (Stream stream, CancellationToken token) =>
            {
                if (Interlocked.Increment(ref decoded) == 1)
                {
                    // The old article response was already received when cancellation arrived.
                    articleStarted.SetResult(token);
                    await articleRelease.Task;
                }
                return await json.DeserializeFromUtf8StreamAsync<ArticleService.SearchArticlesResponse>(stream, testToken);
            });
        using var transport = new GraphQLTransport(SearchResponse);
        using var client = new GraphQLHttpClient(transport.Client.Options, serializer.Object,
            new HttpClient(transport, disposeHandler: false));
        var tanahpedia = new Mock<ITanahpediaService>();
        tanahpedia.Setup(service => service.SearchEntriesAsync("בראשית", It.IsAny<int>(), It.IsAny<CancellationToken>()))
            .Returns((string _, int _, CancellationToken token) =>
            {
                tanahpediaStarted.SetResult(token);
                return tanahpediaRelease.Task;
            });
        tanahpedia.Setup(service => service.SearchEntriesAsync("calendar", It.IsAny<int>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync([new TanahpediaSearchHit { Id = "new", Title = "לוח חדש", UniqueName = "לוח-חדש", Score = 220 }]);
        await using var storage = new TestStorage();
        var vm = new SearchViewModel(new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object)),
            null, new ArticleService(client), tanahpedia.Object)
        {
            SearchPhrase = "בראשית", NetworkProbe = () => true, Sorting = SearchSort.Generation
        };
        foreach (var filter in new[] { SearchFilter.Author, SearchFilter.Perek, SearchFilter.Pasuk, SearchFilter.Perush })
        {
            vm.SetFilterEnabled(filter, false);
        }

        var staleSearch = vm.SearchAsync(testToken);
        try
        {
            var oldTokens = await Task.WhenAll(articleStarted.Task, tanahpediaStarted.Task)
                .WaitAsync(TimeSpan.FromSeconds(5), testToken);
            vm.SearchPhrase = "calendar";
            await vm.SearchAsync(testToken).WaitAsync(TimeSpan.FromSeconds(5), testToken);
            oldTokens.Should().OnlyContain(token => token.IsCancellationRequested);
            vm.SearchResults.Select(result => result.Title).Should().Equal("לוח שנה", "לוח חדש", "מאמר ראשון", "מאמר שני");
        }
        finally
        {
            articleRelease.SetResult();
            tanahpediaRelease.SetResult([new TanahpediaSearchHit { Id = "old", Title = "בראשית", UniqueName = "בראשית", Score = 900 }]);
            await staleSearch;
        }

        vm.SearchResults.Select(result => result.Title).Should().Equal("לוח שנה", "לוח חדש", "מאמר ראשון", "מאמר שני");
        vm.SearchResults.Should().OnlyContain(result => result.SearchPhrase == "calendar");
        vm.ErrorMessage.Should().BeEmpty();
        vm.AvailabilityMessage.Should().BeEmpty();
        vm.IsLoading.Should().BeFalse();
    }

    [Fact]
    public void ArticlesFilter_HasCleanLabel()
    {
        SearchFilter.Articles.GetHebrewName().Should().Be("תוכן מאמרים");
        new ArticleSearchResult(1, 2, "author", "בראשית א", "קטע", "q")
        {
            Title = "t",
            SubtitleHtml = "s"
        }.ResultType.Should().Be(SearchFilter.Articles);
    }

    [Fact]
    public async Task SearchArticles_ConvenienceOverloads_DelegateToFullOverload()
    {
        using var http = new GraphQLTransport(SearchResponse);
        var service = new ArticleService(http.Client);

        var byToken = await service.SearchArticlesAsync("בראשית", 10, CancellationToken.None);
        var byTimeout = await service.SearchArticlesAsync("בראשית", 10, TimeSpan.FromSeconds(30));

        byToken!.Total.Should().Be(2);
        byTimeout!.Total.Should().Be(2);
        http.Requests.Should().HaveCount(2);
        http.Requests.Should().OnlyContain(request => request.Contains("\"limit\":10"));
    }

    [Fact]
    public async Task SearchArticles_TimeoutOverload_AppliesTimeoutToRequest()
    {
        using var http = new GraphQLTransport(SearchResponse);
        http.Respond = async token =>
        {
            await Task.Delay(TimeSpan.FromSeconds(5), token);
            return GraphQLTransport.JsonResponse(SearchResponse);
        };
        var service = new ArticleService(http.Client);

        // A dropped timeout argument would fall back to the default budget and
        // return the canned page instead of timing out.
        await FluentActions.Awaiting(() => service.SearchArticlesAsync("בראשית", 10, TimeSpan.FromMilliseconds(50)))
            .Should().ThrowAsync<TimeoutException>();
    }

    [Fact]
    public async Task SearchArticles_NullData_ReturnsNull()
    {
        using var http = new GraphQLTransport("{\"data\":{\"searchArticles\":null}}");
        var service = new ArticleService(http.Client);

        var page = await service.SearchArticlesAsync("בראשית", 20, cancellationToken: TestContext.Current.CancellationToken);

        page.Should().BeNull();
    }

    [Fact]
    public async Task SearchArticles_NullHitsAndNullFields_MapToEmptyDefaults()
    {
        using var http = new GraphQLTransport("""
            {"data":{"searchArticles":{"total":1,"hits":[
            {"articleId":9,"name":null,"authorName":null,"authorId":2,"perekId":1,"source":null,"excerpt":null,"score":0.7}]}}}
            """);
        var service = new ArticleService(http.Client);

        var page = await service.SearchArticlesAsync("בראשית", 20, cancellationToken: TestContext.Current.CancellationToken);

        page!.Hits.Should().ContainSingle().Which.Name.Should().BeEmpty();
        page.Hits[0].AuthorName.Should().BeEmpty();
        page.Hits[0].Source.Should().BeEmpty();
        page.Hits[0].Excerpt.Should().BeEmpty();

        // A null hits list coalesces to an empty page rather than throwing.
        http.Respond = _ => Task.FromResult(
            GraphQLTransport.JsonResponse("{\"data\":{\"searchArticles\":{\"total\":0,\"hits\":null}}}"));
        var empty = await service.SearchArticlesAsync("בראשית", 20, cancellationToken: TestContext.Current.CancellationToken);
        empty!.Total.Should().Be(0);
        empty.Hits.Should().BeEmpty();
    }

    [Fact]
    public async Task SearchViewModel_NullArticlePage_SetsAvailabilityMessage()
    {
        using var http = new GraphQLTransport("{\"data\":{\"searchArticles\":null}}");
        var service = new ArticleService(http.Client);
        await using var storage = new TestStorage();
        var vm = new SearchViewModel(
            new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object)),
            null,
            service)
        { SearchPhrase = "בראשית" };
        foreach (var filter in new[] { SearchFilter.Author, SearchFilter.Pasuk, SearchFilter.Perush, SearchFilter.Perek })
        {
            vm.SetFilterEnabled(filter, false);
        }
        vm.SetFilterEnabled(SearchFilter.Articles, true);

        await vm.SearchAsync(TestContext.Current.CancellationToken);

        vm.AvailabilityMessage.Should().Contain("חיבור רשת");
        vm.ErrorMessage.Should().BeEmpty();
        vm.IsLoading.Should().BeFalse();
    }

    [Fact]
    public async Task SearchViewModel_NullArticleService_CompletesWithLocalResultsOnly()
    {
        // No ArticleService injected and no default fallback → the remote leg
        // returns null and the local pipeline still publishes normally.
        await using var storage = new TestStorage();
        var vm = new SearchViewModel(
            new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object)),
            null,
            articleService: null)
        { SearchPhrase = "בראשית" };
        vm.SetAuthors([new Author { Id = 1, Name = "בראשית בוטנר", Details = "" }]);
        foreach (var filter in new[] { SearchFilter.Pasuk, SearchFilter.Perush, SearchFilter.Perek })
        {
            vm.SetFilterEnabled(filter, false);
        }
        vm.SetFilterEnabled(SearchFilter.Articles, true);

        await vm.SearchAsync(TestContext.Current.CancellationToken);

        vm.SearchResults.Should().ContainSingle().Which.Should().BeOfType<AuthorSearchResult>();
        vm.AvailabilityMessage.Should().BeEmpty();
        vm.ErrorMessage.Should().BeEmpty();
        vm.IsLoading.Should().BeFalse();
    }

    [Fact]
    public async Task SearchViewModel_PerushWithoutPack_SurfacesTheDownloadLink()
    {
        await using var storage = new TestStorage();
        var vm = new SearchViewModel(
            new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object)),
            null,
            null)
        {
            SearchPhrase = "בראשית",
            CommentaryPackProbe = () => false,
        };
        // Only Perush stays selected — the pack probe reports it unavailable,
        // so the search skips it and explains the missing prerequisite (#2454).
        foreach (var filter in new[]
        {
            SearchFilter.Author, SearchFilter.Pasuk, SearchFilter.Perek,
            SearchFilter.Articles, SearchFilter.Tanahpedia,
        })
        {
            vm.SetFilterEnabled(filter, false);
        }

        await vm.SearchAsync(TestContext.Current.CancellationToken);

        vm.AvailabilityMessage.Should().Be("לחיפוש בפירושים, הורידו את הפירושים בהגדרות");
        vm.ShowPerushimDownloadLink.Should().BeTrue();
        vm.IsLoading.Should().BeFalse();
    }

    [Fact]
    public async Task SearchViewModel_ArticlesDataMissing_SurfacesTheOfflineNote()
    {
        // A GraphQL response whose data payload lacks searchArticles maps to a
        // null page — the remote kind degrades to an availability note.
        using var http = new GraphQLTransport("""{"data":{}}""");
        var service = new ArticleService(http.Client);
        await using var storage = new TestStorage();
        var vm = new SearchViewModel(
            new PerekDataService(new LocalDatabaseService(storage.FileSystem.Object)),
            null,
            service)
        { SearchPhrase = "בראשית" };
        foreach (var filter in new[]
        {
            SearchFilter.Author, SearchFilter.Pasuk, SearchFilter.Perush,
            SearchFilter.Perek, SearchFilter.Tanahpedia,
        })
        {
            vm.SetFilterEnabled(filter, false);
        }
        vm.SetFilterEnabled(SearchFilter.Articles, true);

        await vm.SearchAsync(TestContext.Current.CancellationToken);

        vm.AvailabilityMessage.Should().Contain("זמין רק עם חיבור רשת");
        vm.ErrorMessage.Should().BeEmpty();
        vm.IsLoading.Should().BeFalse();
    }
}
