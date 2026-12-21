using System.Text.Json;
using BibleOnSite.Services;
using BibleOnSite.Tests.Support;

namespace BibleOnSite.Tests.Services;

public sealed class StarterRevisionTests
{
    private static string StarterResponse(string? revision, string authorName = "Author")
    {
        var revisionJson = revision == null ? string.Empty : $"\"revision\":\"{revision}\",";
        return """
            {"data":{"starter":{REVISION"authors":[{"id":1,"articlesCount":2,"details":"bio","name":"AUTHOR_NAME"}],
            "articles":[{"id":7,"perekId":2,"authorId":1,"abstract":null,"name":"Article","priority":3}],
            "perekArticlesCounters":[0,1,0],"perekIllustrations":[]}}}
            """
            .Replace("REVISION", revisionJson)
            .Replace("AUTHOR_NAME", authorName);
    }

    private static string RevisionOnlyResponse(string? revision) => revision == null
        ? "{\"data\":{\"starterRevision\":null}}"
        : $"{{\"data\":{{\"starterRevision\":\"{revision}\"}}}}";

    private static string OperationName(string request) =>
        JsonDocument.Parse(request).RootElement.GetProperty("operationName").GetString()!;

    private static async Task<StarterService.StarterResponse> ReadCacheAsync(TestStorage storage)
    {
        var json = await File.ReadAllTextAsync(
            Path.Join(storage.Root, "starter_cache.json"),
            TestContext.Current.CancellationToken);
        return JsonSerializer.Deserialize(json, StarterJsonContext.Default.StarterResponse)!;
    }

    [Fact]
    public async Task Refresh_WithUnchangedCachedRevision_SkipsFullStarterFetch()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(StarterResponse("1"));
        var online = new StarterService(http.Client, storage.FileSystem.Object);
        await online.LoadAsync();
        var cacheBefore = await File.ReadAllTextAsync(
            Path.Join(storage.Root, "starter_cache.json"),
            TestContext.Current.CancellationToken);

        var cached = new StarterService(http.Client, storage.FileSystem.Object);
        (await cached.LoadCachedAsync()).Should().BeTrue();
        var snapshotEvents = 0;
        cached.StarterDataChanged += (_, _) => snapshotEvents++;
        http.Requests.Clear();
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(RevisionOnlyResponse("1")));

        var error = await cached.TryRefreshAsync();

        error.Should().BeNull();
        http.Requests.Should().ContainSingle();
        OperationName(http.Requests[0]).Should().Be("GetStarterRevision");
        http.Requests[0].Should().NotContain("authors", "the cheap probe must not fetch the starter snapshot");
        snapshotEvents.Should().Be(0, "an unchanged snapshot is not replaced");
        (await File.ReadAllTextAsync(
            Path.Join(storage.Root, "starter_cache.json"),
            TestContext.Current.CancellationToken)).Should().Be(cacheBefore);
    }

    [Fact]
    public async Task Refresh_WithChangedCachedRevision_FetchesAndCachesTheNewSnapshot()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(StarterResponse("1"));
        var online = new StarterService(http.Client, storage.FileSystem.Object);
        await online.LoadAsync();
        var cached = new StarterService(http.Client, storage.FileSystem.Object);
        (await cached.LoadCachedAsync()).Should().BeTrue();
        http.Requests.Clear();
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(
            http.Requests.Count == 1 ? RevisionOnlyResponse("2") : StarterResponse("2", "Updated")));

        var error = await cached.TryRefreshAsync();

        error.Should().BeNull();
        http.Requests.Should().HaveCount(2);
        OperationName(http.Requests[0]).Should().Be("GetStarterRevision");
        OperationName(http.Requests[1]).Should().Be("GetStarter");
        cached.Authors.Single().Name.Should().Be("Updated");
        cached.IsFromCache.Should().BeFalse();
        (await ReadCacheAsync(storage)).Starter.Revision.Should().Be("2");
    }

    [Fact]
    public async Task Refresh_WithLegacyCacheWithoutRevision_LoadsOnceAndStoresTheRevision()
    {
        await using var storage = new TestStorage();
        const string legacyCache = """
            {"Starter":{"Authors":[{"Id":1,"ArticlesCount":2,"Details":"bio","Name":"Author"}],
            "Articles":[{"Id":7,"PerekId":2,"AuthorId":1,"Abstract":null,"Name":"Article","Priority":3}],
            "PerekArticlesCounters":[0,1,0]}}
            """;
        await File.WriteAllTextAsync(
            Path.Join(storage.Root, "starter_cache.json"),
            legacyCache,
            TestContext.Current.CancellationToken);
        using var http = new GraphQLTransport(StarterResponse("7", "Updated"));
        var cached = new StarterService(http.Client, storage.FileSystem.Object);
        (await cached.LoadCachedAsync()).Should().BeTrue();
        http.Requests.Clear();

        var error = await cached.TryRefreshAsync();

        error.Should().BeNull();
        http.Requests.Should().ContainSingle("a cache with no revision cannot skip the full load");
        OperationName(http.Requests[0]).Should().Be("GetStarter");
        cached.Authors.Single().Name.Should().Be("Updated");
        (await ReadCacheAsync(storage)).Starter.Revision.Should().Be("7");
    }

    [Fact]
    public async Task Refresh_WhenApiPredatesStarterRevision_UsesCompatibleStarterQuery()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(StarterResponse("1"));
        var online = new StarterService(http.Client, storage.FileSystem.Object);
        await online.LoadAsync();
        var cached = new StarterService(http.Client, storage.FileSystem.Object);
        (await cached.LoadCachedAsync()).Should().BeTrue();
        http.Requests.Clear();
        http.Respond = _ =>
        {
            var json = http.Requests.Count switch
            {
                1 => """{"errors":[{"message":"Unknown field \"starterRevision\" on type \"Query\"."}]}""",
                2 => """{"errors":[{"message":"Unknown field \"revision\" on type \"Starter\"."}]}""",
                _ => StarterResponse(null, "Updated"),
            };
            return Task.FromResult(GraphQLTransport.JsonResponse(json));
        };

        var error = await cached.TryRefreshAsync();

        error.Should().BeNull("an API rollback must not make starter data unavailable");
        http.Requests.Should().HaveCount(3);
        OperationName(http.Requests[0]).Should().Be("GetStarterRevision");
        OperationName(http.Requests[1]).Should().Be("GetStarter");
        OperationName(http.Requests[2]).Should().Be("GetStarter");
        http.Requests[1].Should().Contain("revision", "the modern full query is attempted first");
        http.Requests[2].Should().NotContain("revision", "the rollback-compatible retry omits the unknown field");
        cached.Authors.Single().Name.Should().Be("Updated");
        (await ReadCacheAsync(storage)).Starter.Revision.Should().BeNull();
    }

    [Fact]
    public async Task Load_WhenApiPredatesStarterRevision_RetriesWithoutRevision()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport();
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(
            http.Requests.Count == 1
                ? """{"errors":[{"message":"Unknown field \"revision\" on type \"Starter\"."}]}"""
                : StarterResponse(null)));
        var service = new StarterService(http.Client, storage.FileSystem.Object);

        await service.LoadAsync();

        service.IsLoaded.Should().BeTrue();
        http.Requests.Should().HaveCount(2);
        OperationName(http.Requests[0]).Should().Be("GetStarter");
        OperationName(http.Requests[1]).Should().Be("GetStarter");
        http.Requests[0].Should().Contain("revision");
        http.Requests[1].Should().NotContain("revision");
    }

    [Fact]
    public async Task Refresh_WhenRevisionProbeFails_FallsBackToFullStarterFetch()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(StarterResponse("1"));
        var online = new StarterService(http.Client, storage.FileSystem.Object);
        await online.LoadAsync();
        var cached = new StarterService(http.Client, storage.FileSystem.Object);
        (await cached.LoadCachedAsync()).Should().BeTrue();
        http.Requests.Clear();
        http.Respond = _ =>
        {
            if (http.Requests.Count == 1)
            {
                throw new HttpRequestException("probe offline");
            }
            return Task.FromResult(GraphQLTransport.JsonResponse(StarterResponse("2", "Updated")));
        };

        var error = await cached.TryRefreshAsync();

        error.Should().BeNull("the revision probe is an optimization, not a new availability dependency");
        http.Requests.Should().HaveCount(2);
        OperationName(http.Requests[0]).Should().Be("GetStarterRevision");
        OperationName(http.Requests[1]).Should().Be("GetStarter");
        cached.Authors.Single().Name.Should().Be("Updated");
    }

    [Fact]
    public async Task Refresh_WhenRevisionMigrationIsMissing_FallsBackToFullStarterFetch()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(StarterResponse("1"));
        var online = new StarterService(http.Client, storage.FileSystem.Object);
        await online.LoadAsync();
        var cached = new StarterService(http.Client, storage.FileSystem.Object);
        (await cached.LoadCachedAsync()).Should().BeTrue();
        http.Requests.Clear();
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(
            http.Requests.Count == 1 ? RevisionOnlyResponse(null) : StarterResponse(null, "Updated")));

        var error = await cached.TryRefreshAsync();

        error.Should().BeNull();
        http.Requests.Should().HaveCount(2);
        OperationName(http.Requests[0]).Should().Be("GetStarterRevision");
        OperationName(http.Requests[1]).Should().Be("GetStarter");
        cached.Authors.Single().Name.Should().Be("Updated");
        (await ReadCacheAsync(storage)).Starter.Revision.Should().BeNull();
    }
}
