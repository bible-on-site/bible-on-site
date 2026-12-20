using BibleOnSite.Services;
using BibleOnSite.Tests.Support;
using SQLite;

namespace BibleOnSite.Tests.Services;

public sealed class ArticleContentCacheTests
{
    private static CachedArticlePayload Payload(string content) => new()
    {
        Abstract = "<H1>פתיחה</H1>",
        ArticleContent = content,
        AuthorId = 3,
        PerekId = 2,
        Priority = 1,
        Name = "מאמר",
        ReadingMetric = new BibleOnSite.Models.ReadingMetric
        {
            WordCount = 120,
            EstimatedSeconds = 33,
            WordsPerMinute = 220,
            CalcVersion = 1,
            SourceHash = "hash"
        },
        ProgressUnits =
        [
            new BibleOnSite.Models.ReadingProgressUnit { Key = "0", WordCount = 120, CumulativeWords = 120 }
        ]
    };

    private static string ArticleJson(
        int id,
        int revision,
        string content,
        int metricWordCount = 120,
        int progressWordCount = 120) => """
        {"data":{"articleById":{"id":__ID__,"perekId":2,"authorId":3,"abstract":"<H1>פתיחה</H1>",
        "articleContent":"__CONTENT__","name":"מאמר","priority":1,"revision":__REVISION__,
        "readingMetric":{"wordCount":__METRIC_WORD_COUNT__,"estimatedSeconds":33,"wordsPerMinute":220,"calcVersion":1,"sourceHash":"hash"},
        "progressUnits":[{"key":"0","wordCount":__PROGRESS_WORD_COUNT__,"cumulativeWords":__PROGRESS_WORD_COUNT__}]}}}
        """
        .Replace("__ID__", id.ToString())
        .Replace("__REVISION__", revision.ToString())
        .Replace("__CONTENT__", content)
        .Replace("__METRIC_WORD_COUNT__", metricWordCount.ToString())
        .Replace("__PROGRESS_WORD_COUNT__", progressWordCount.ToString());

    private static ArticleService Service(GraphQLTransport http, ArticleContentCacheService cache, Func<int?> revision) =>
        new(http.Client, cache, _ => revision());

    [Fact]
    public async Task ArticleRead_RepeatsFromSqliteWithoutANetworkRequest()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(ArticleJson(7, 1, "first"));
        var cache = new ArticleContentCacheService(storage.FileSystem.Object);
        var service = Service(http, cache, () => 1);

        var first = await service.GetArticleByIdAsync(7);
        var second = await service.GetArticleByIdAsync(7);

        first.Should().NotBeNull();
        second.Should().NotBeNull();
        second!.ArticleContent.Should().Be("first");
        second.Revision.Should().Be(1);
        second.ReadingMetric!.WordCount.Should().Be(120);
        second.ProgressUnits.Single().Key.Should().Be("0");
        http.Requests.Should().ContainSingle("the repeat open is served from SQLite");
        http.Requests[0].Should().Contain("articleById");
    }

    [Fact]
    public async Task ArticleRead_SearchJumpBypassesTheMatchingCachedBody()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport();
        var responses = new Queue<string>([ArticleJson(7, 1, "cached"), ArticleJson(7, 2, "updated")]);
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(responses.Dequeue()));
        var cache = new ArticleContentCacheService(storage.FileSystem.Object);
        var service = Service(http, cache, () => 1);

        (await service.GetArticleByIdAsync(7))!.ArticleContent.Should().Be("cached");
        var jumped = await service.GetArticleByIdAsync(7, bypassContentCache: true);

        jumped!.ArticleContent.Should().Be("updated");
        http.Requests.Should().HaveCount(2, "a live-search excerpt can reflect an edit starter has not observed yet");
    }

    [Fact]
    public async Task ArticleRead_RevisionChangeInvalidatesThePriorBody()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport();
        var responses = new Queue<string>([ArticleJson(7, 1, "first"), ArticleJson(7, 2, "updated")]);
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(responses.Dequeue()));
        var cache = new ArticleContentCacheService(storage.FileSystem.Object);
        var revision = 1;
        var service = Service(http, cache, () => revision);

        (await service.GetArticleByIdAsync(7))!.ArticleContent.Should().Be("first");
        revision = 2;
        (await service.GetArticleByIdAsync(7))!.ArticleContent.Should().Be("updated");
        (await service.GetArticleByIdAsync(7))!.ArticleContent.Should().Be("updated");

        http.Requests.Should().HaveCount(2, "revision 1 cannot satisfy revision 2, but revision 2 then hits");
    }

    [Fact]
    public async Task ArticleRead_MetricOnlyRevisionChangeInvalidatesTheCachedProjection()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport();
        var responses = new Queue<string>([
            ArticleJson(7, 1, "same"),
            ArticleJson(7, 2, "same", metricWordCount: 121)
        ]);
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(responses.Dequeue()));
        var cache = new ArticleContentCacheService(storage.FileSystem.Object);
        var revision = 1;
        var service = Service(http, cache, () => revision);

        (await service.GetArticleByIdAsync(7))!.ReadingMetric!.WordCount.Should().Be(120);
        revision = 2;
        var updated = await service.GetArticleByIdAsync(7);

        updated!.ArticleContent.Should().Be("same");
        updated.ReadingMetric!.WordCount.Should().Be(121);
        updated.ProgressUnits.Single().WordCount.Should().Be(120, "the progress projection itself did not change");
        http.Requests.Should().HaveCount(2, "a metric-only server revision advance cannot reuse the old cached payload");
    }

    [Fact]
    public async Task ArticleRead_ProgressUnitOnlyRevisionChangeInvalidatesTheCachedProjection()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport();
        var responses = new Queue<string>([
            ArticleJson(7, 1, "same"),
            ArticleJson(7, 2, "same", progressWordCount: 121)
        ]);
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(responses.Dequeue()));
        var cache = new ArticleContentCacheService(storage.FileSystem.Object);
        var revision = 1;
        var service = Service(http, cache, () => revision);

        (await service.GetArticleByIdAsync(7))!.ProgressUnits.Single().WordCount.Should().Be(120);
        revision = 2;
        var updated = await service.GetArticleByIdAsync(7);

        updated!.ArticleContent.Should().Be("same");
        updated.ReadingMetric!.WordCount.Should().Be(120, "the aggregate metric itself did not change");
        updated.ProgressUnits.Single().WordCount.Should().Be(121);
        http.Requests.Should().HaveCount(2, "a progress-unit-only server revision advance cannot reuse the old cached payload");
    }

    [Fact]
    public async Task ArticleRead_DoesNotCacheANetworkRevisionAheadOfStarter()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(ArticleJson(7, 3, "network"));
        var cache = new ArticleContentCacheService(storage.FileSystem.Object);
        var service = Service(http, cache, () => 2);

        (await service.GetArticleByIdAsync(7))!.ArticleContent.Should().Be("network");
        (await service.GetArticleByIdAsync(7))!.ArticleContent.Should().Be("network");

        http.Requests.Should().HaveCount(2, "starter still expects revision 2, so the revision-3 row cannot be trusted as a hit");
    }

    [Fact]
    public async Task ArticleRead_NonRevisionGraphQLErrorReturnsNullWithoutLegacyRetry()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport("{\"errors\":[{\"message\":\"article store unavailable\"}]}");
        var cache = new ArticleContentCacheService(storage.FileSystem.Object);
        var service = Service(http, cache, () => null);

        (await service.GetArticleByIdAsync(7)).Should().BeNull();

        http.Requests.Should().ContainSingle();
        http.Requests[0].Should().Contain("revision");
    }

    [Fact]
    public async Task ArticleRead_AbsentRevisionFallsBackToNetworkEveryTime()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(ArticleJson(7, 1, "network"));
        var cache = new ArticleContentCacheService(storage.FileSystem.Object);
        var service = Service(http, cache, () => null);

        (await service.GetArticleByIdAsync(7))!.ArticleContent.Should().Be("network");
        (await service.GetArticleByIdAsync(7))!.ArticleContent.Should().Be("network");

        http.Requests.Should().HaveCount(2, "a legacy payload without a starter revision is never a cache hit");
    }

    [Fact]
    public async Task ArticleRead_PreRolloutApiRetriesWithoutRevision()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport();
        var responses = new Queue<string>([
            "{\"errors\":[{\"message\":\"Unknown field \\\"revision\\\" on type \\\"Article\\\".\"}]}",
            ArticleJson(7, 1, "legacy").Replace("\"revision\":1,", string.Empty)
        ]);
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(responses.Dequeue()));
        var cache = new ArticleContentCacheService(storage.FileSystem.Object);
        var service = Service(http, cache, () => null);

        var article = await service.GetArticleByIdAsync(7);

        article.Should().NotBeNull();
        article!.ArticleContent.Should().Be("legacy");
        article.Revision.Should().BeNull();
        http.Requests.Should().HaveCount(2);
        http.Requests[0].Should().Contain("revision");
        http.Requests[1].Should().NotContain("revision");
    }

    [Fact]
    public async Task ArticleRead_PreRolloutApiIsRememberedForLaterOpens()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport();
        var responses = new Queue<string>([
            "{\"errors\":[{\"message\":\"Unknown field \\\"revision\\\" on type \\\"Article\\\".\"}]}",
            ArticleJson(7, 1, "legacy").Replace("\"revision\":1,", string.Empty),
            ArticleJson(8, 1, "legacy-two").Replace("\"revision\":1,", string.Empty)
        ]);
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(responses.Dequeue()));
        var cache = new ArticleContentCacheService(storage.FileSystem.Object);
        var service = Service(http, cache, () => null);

        (await service.GetArticleByIdAsync(7))!.ArticleContent.Should().Be("legacy");
        (await service.GetArticleByIdAsync(8))!.ArticleContent.Should().Be("legacy-two");

        http.Requests.Should().HaveCount(3, "only the first rollback probe pays the rejected modern query");
        http.Requests[2].Should().NotContain("revision");
    }

    [Fact]
    public async Task CacheCleanup_RemovesMissingAndAdvancedRowsButKeepsLegacyUnknowns()
    {
        await using var storage = new TestStorage();
        var cache = new ArticleContentCacheService(storage.FileSystem.Object);
        await cache.SaveAsync(7, 1, Payload("advanced"));
        await cache.SaveAsync(8, 1, Payload("legacy"));
        await cache.SaveAsync(9, 1, Payload("deleted"));
        await cache.SaveAsync(10, 3, Payload("current"));

        var removed = await cache.RemoveStaleAsync(new Dictionary<int, int?>
        {
            [7] = 2,
            [8] = null,
            [10] = 3
        });

        removed.Should().Be(2);
        (await cache.GetAsync(8, 1)).Should().NotBeNull("a legacy starter without revisions cannot prove row 8 stale");
        (await cache.GetAsync(9, 1)).Should().BeNull("an article missing from starter was deleted");
        (await cache.GetAsync(10, 3)).Should().NotBeNull("a row at starter's current revision stays valid");
    }

    [Fact]
    public async Task StarterRefresh_CleansRowsWhoseStarterRevisionAdvanced()
    {
        await using var storage = new TestStorage();
        var cache = new ArticleContentCacheService(storage.FileSystem.Object);
        await cache.SaveAsync(7, 1, Payload("advanced"));
        await cache.SaveAsync(8, 1, Payload("legacy"));
        await cache.SaveAsync(9, 1, Payload("deleted"));
        using var http = new GraphQLTransport("""
            {"data":{"starter":{"authors":[],"articles":[
            {"id":7,"perekId":2,"authorId":3,"abstract":null,"name":"מאמר","priority":1,"revision":2},
            {"id":8,"perekId":2,"authorId":3,"abstract":null,"name":"ישן","priority":1}],
            "perekArticlesCounters":[]}}}
            """);
        var starter = new StarterService(http.Client, storage.FileSystem.Object, PerekScheduleService.Instance, cache);

        await starter.LoadAsync();

        starter.Articles.Single(article => article.Id == 7).Revision.Should().Be(2);
        starter.GetArticleRevision(7).Should().Be(2);
        starter.GetArticleRevision(8).Should().BeNull("the pre-rollout row has no revision");
        starter.GetArticleRevision(999).Should().BeNull("the article is absent from starter");
        var connection = await storage.CreateDatabaseAsync(ArticleContentCacheService.DatabaseFileName);
        (await connection.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM article_content_cache WHERE article_id = 7")).Should().Be(0);
        (await connection.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM article_content_cache WHERE article_id = 8")).Should().Be(1);
        (await connection.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM article_content_cache WHERE article_id = 9")).Should().Be(0);
    }

    [Fact]
    public async Task StarterRefresh_PreRolloutApiRetriesWithoutRevision()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport();
        var responses = new Queue<string>([
            "{\"errors\":[{\"message\":\"Unknown field \\\"revision\\\" on type \\\"Article\\\".\"}]}",
            "{\"data\":{\"starter\":{\"authors\":[],\"articles\":[{\"id\":7,\"perekId\":2,\"authorId\":3,\"abstract\":null,\"name\":\"מאמר\",\"priority\":1}],\"perekArticlesCounters\":[]}}}"
        ]);
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(responses.Dequeue()));
        var starter = new StarterService(http.Client, storage.FileSystem.Object);

        await starter.LoadAsync();

        starter.IsLoaded.Should().BeTrue();
        starter.Articles.Single().Revision.Should().BeNull();
        http.Requests.Should().HaveCount(2);
        http.Requests[0].Should().Contain("revision");
        http.Requests[1].Should().NotContain("revision");
    }

    [Fact]
    public async Task ArticleRead_BrokenCacheStoreStillFallsBackToNetwork()
    {
        await using var storage = new TestStorage();
        Directory.CreateDirectory(Path.Join(storage.Root, ArticleContentCacheService.DatabaseFileName));
        using var http = new GraphQLTransport(ArticleJson(7, 1, "network"));
        var cache = new ArticleContentCacheService(storage.FileSystem.Object);
        var service = Service(http, cache, () => 1);

        var article = await service.GetArticleByIdAsync(7);

        article!.ArticleContent.Should().Be("network");
        http.Requests.Should().ContainSingle("both cache read and write degradation stay off the user path");
    }

    [Fact]
    public async Task CacheRead_UnreadablePayloadIsRemovedAndFallsBackToNetwork()
    {
        await using var storage = new TestStorage();
        var connection = await storage.CreateDatabaseAsync(
            ArticleContentCacheService.DatabaseFileName,
            "CREATE TABLE IF NOT EXISTS article_content_cache (article_id INTEGER PRIMARY KEY NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL)",
            "INSERT INTO article_content_cache (article_id, revision, payload) VALUES (7, 1, '{broken')");
        using var http = new GraphQLTransport(ArticleJson(7, 1, "network"));
        var cache = new ArticleContentCacheService(storage.FileSystem.Object);
        var service = Service(http, cache, () => 1);

        var article = await service.GetArticleByIdAsync(7);

        article!.ArticleContent.Should().Be("network");
        http.Requests.Should().ContainSingle();
        (await connection.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM article_content_cache WHERE article_id = 7")).Should().Be(1,
            "the successful network read rewrites the row it replaced");
    }
}
