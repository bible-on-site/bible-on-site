using BibleOnSite.Services;
using BibleOnSite.Tests.Support;

namespace BibleOnSite.Tests.Services;

public class StarterOfflineTests
{
    private const string Response = """
        {"data":{"starter":{"authors":[{"id":1,"articlesCount":2,"details":"bio","name":"Author"}],
        "articles":[{"id":7,"perekId":2,"authorId":1,"abstract":null,"name":"Article","priority":3}],
        "perekArticlesCounters":[0,1,0]}}}
        """;

    [Fact]
    public async Task Load_PersistsResponseBeforeCompleting_AndRestartsOfflineFromCache()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var online = new StarterService(http.Client, storage.FileSystem.Object);
        await online.LoadWithRetryAsync();
        online.IsLoaded.Should().BeTrue();
        online.IsFromCache.Should().BeFalse();
        online.Articles.Single().Author.Should().BeSameAs(online.Authors.Single());
        http.Requests.Single().Should().Contain("GetStarter");
        var cache = Path.Join(storage.Root, "starter_cache.json");
        File.Exists(cache).Should().BeTrue();
        (await File.ReadAllTextAsync(cache, TestContext.Current.CancellationToken)).Should().Contain("Article");

        var refreshStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseRefresh = new TaskCompletionSource<HttpResponseMessage>(TaskCreationOptions.RunContinuationsAsynchronously);
        http.Respond = cancellationToken =>
        {
            refreshStarted.TrySetResult();
            return releaseRefresh.Task.WaitAsync(cancellationToken);
        };
        var offline = new StarterService(http.Client, storage.FileSystem.Object);
        await offline.LoadWithRetryAsync();
        offline.IsLoaded.Should().BeTrue();
        offline.IsFromCache.Should().BeTrue();
        offline.Authors.Single().Name.Should().Be("Author");
        offline.Articles.Single().Abstract.Should().BeEmpty();
        offline.PerekArticlesCounters.Should().Equal(0, 1, 0);

        await refreshStarted.Task.WaitAsync(TimeSpan.FromSeconds(1));
        var refresh = offline.TryRefreshAsync();
        releaseRefresh.SetException(new HttpRequestException("offline"));
        await refresh.WaitAsync(TimeSpan.FromSeconds(1));
        offline.Authors.Single().Name.Should().Be("Author", "a failed refresh keeps the last good cache");
        await offline.LoadWithRetryAsync();
        http.Requests.Should().HaveCount(2, "an already loaded service does not retry startup");
    }

    [Fact]
    public async Task LoadWithRetry_ServesCacheBeforeSlowRefreshCompletes()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var online = new StarterService(http.Client, storage.FileSystem.Object);
        await online.LoadAsync();

        var refreshStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseRefresh = new TaskCompletionSource<HttpResponseMessage>(TaskCreationOptions.RunContinuationsAsynchronously);
        http.Respond = cancellationToken =>
        {
            refreshStarted.TrySetResult();
            return releaseRefresh.Task.WaitAsync(cancellationToken);
        };
        var cached = new StarterService(http.Client, storage.FileSystem.Object);

        await cached.LoadWithRetryAsync();

        cached.Authors.Single().Name.Should().Be("Author");
        cached.IsFromCache.Should().BeTrue("the disk snapshot renders before the network responds");

        await refreshStarted.Task.WaitAsync(TimeSpan.FromSeconds(1));
        var refresh = cached.TryRefreshAsync();
        releaseRefresh.SetResult(GraphQLTransport.JsonResponse(Response.Replace("Author", "Updated")));
        await refresh.WaitAsync(TimeSpan.FromSeconds(1));

        cached.Authors.Single().Name.Should().Be("Updated");
        cached.IsFromCache.Should().BeFalse();
        http.Requests.Should().HaveCount(2, "the slow refresh shares one in-flight request");
    }

    [Fact]
    public async Task LoadWithRetry_WithoutCache_AwaitsOneApiLoad()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport();
        var requestStarted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var releaseRequest = new TaskCompletionSource<HttpResponseMessage>(TaskCreationOptions.RunContinuationsAsynchronously);
        http.Respond = cancellationToken =>
        {
            requestStarted.TrySetResult();
            return releaseRequest.Task.WaitAsync(cancellationToken);
        };
        var service = new StarterService(http.Client, storage.FileSystem.Object);

        var load = service.LoadWithRetryAsync();
        await requestStarted.Task.WaitAsync(TimeSpan.FromSeconds(1));
        load.IsCompleted.Should().BeFalse("without a local snapshot the interactive load waits for its bounded API attempt");

        releaseRequest.SetResult(GraphQLTransport.JsonResponse(Response));
        await load.WaitAsync(TimeSpan.FromSeconds(1));

        service.IsLoaded.Should().BeTrue();
        service.IsFromCache.Should().BeFalse();
        http.Requests.Should().ContainSingle();
    }

    [Fact]
    public async Task Load_RespectsLoadedState_AndForceReloadRefreshesData()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var service = new StarterService(http.Client, storage.FileSystem.Object);
        await service.LoadAsync();
        await service.LoadAsync();
        await service.LoadAsync(false);
        http.Requests.Should().ContainSingle();
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(Response.Replace("Author", "Updated")));
        await service.LoadAsync(true);
        service.Authors.Single().Name.Should().Be("Updated");
        http.Requests.Should().HaveCount(2);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("null")]
    [InlineData("{\"Starter\":null}")]
    [InlineData("invalid json")]
    public async Task Startup_WithoutUsableApiOrCache_LeavesSafeEmptyState(string? cache)
    {
        await using var storage = new TestStorage();
        if (cache != null)
        {
            await File.WriteAllTextAsync(Path.Join(storage.Root, "starter_cache.json"), cache, TestContext.Current.CancellationToken);
        }
        using var http = new GraphQLTransport();
        var service = new StarterService(http.Client, storage.FileSystem.Object);
        await service.LoadWithRetryAsync();
        service.IsLoaded.Should().BeFalse();
        service.IsFromCache.Should().BeFalse();
        service.Articles.Should().BeEmpty();
        service.Authors.Should().BeEmpty();
        service.PerekArticlesCounters.Should().HaveCount(929).And.OnlyContain(n => n == 0);
    }

    [Fact]
    public async Task Refresh_RecoversFromFailure_AndKeepsDataIfLaterRequestFails()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport();
        var service = new StarterService(http.Client, storage.FileSystem.Object);
        http.Respond = _ => throw new HttpRequestException("offline");
        await service.TryRefreshAsync();
        service.IsLoaded.Should().BeFalse();
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(Response));
        await service.TryRefreshAsync();
        service.IsLoaded.Should().BeTrue();
        http.Respond = _ => throw new HttpRequestException("offline again");
        await service.TryRefreshAsync();
        service.Authors.Single().Name.Should().Be("Author");
    }

    [Fact]
    public async Task Load_WhenCacheCannotBeWritten_StillRetainsOnlineData()
    {
        await using var storage = new TestStorage();
        Directory.CreateDirectory(Path.Join(storage.Root, "starter_cache.json"));
        using var http = new GraphQLTransport(Response);
        var service = new StarterService(http.Client, storage.FileSystem.Object);
        await service.LoadAsync(false);
        service.IsLoaded.Should().BeTrue();
        service.Authors.Should().ContainSingle();
    }

    [Fact]
    public async Task ConcurrentLoadAndRefresh_ShareOneRequest()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport();
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource<HttpResponseMessage>(TaskCreationOptions.RunContinuationsAsynchronously);
        http.Respond = cancellationToken =>
        {
            started.TrySetResult();
            return release.Task.WaitAsync(cancellationToken);
        };
        var service = new StarterService(http.Client, storage.FileSystem.Object);

        var refresh = service.TryRefreshAsync();
        var interactiveLoad = service.LoadAsync();
        await started.Task.WaitAsync(TimeSpan.FromSeconds(1));
        release.SetResult(GraphQLTransport.JsonResponse(Response));
        await Task.WhenAll(refresh, interactiveLoad).WaitAsync(TimeSpan.FromSeconds(1));

        service.IsLoaded.Should().BeTrue();
        http.Requests.Should().ContainSingle();
    }

    [Fact]
    public async Task ApplyingSnapshot_RaisesStarterDataChanged()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var service = new StarterService(http.Client, storage.FileSystem.Object);
        var raised = 0;
        var loadedWhenRaised = false;
        service.StarterDataChanged += (_, _) =>
        {
            raised++;
            loadedWhenRaised = service.IsLoaded;
        };

        await service.LoadAsync();

        raised.Should().Be(1);
        loadedWhenRaised.Should().BeTrue("daily-override readers must see the completed snapshot in the first event");
    }

    [Fact]
    public async Task UnsubscribedListener_StopsReceivingStarterDataChanged()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var service = new StarterService(http.Client, storage.FileSystem.Object);
        var raised = 0;
        var controlRaised = 0;
        void Handler(object? sender, EventArgs args)
        {
            raised++;
        }
        void ControlHandler(object? sender, EventArgs args)
        {
            controlRaised++;
        }

        service.StarterDataChanged += Handler;
        service.StarterDataChanged += ControlHandler;

        await service.LoadAsync();
        service.StarterDataChanged -= Handler;
        await service.LoadAsync(forceReload: true);

        controlRaised.Should().Be(2, "the forced reload itself must publish a second snapshot event");
        raised.Should().Be(1, "a disposed view must not keep receiving snapshot events");
    }

    [Fact]
    public async Task CacheSnapshot_RaisesStarterDataChangedAfterCacheFlags()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var online = new StarterService(http.Client, storage.FileSystem.Object);
        await online.LoadAsync();
        var cached = new StarterService(http.Client, storage.FileSystem.Object);
        var raised = 0;
        var firstLoaded = false;
        var firstFromCache = false;
        cached.StarterDataChanged += (_, _) =>
        {
            if (raised++ == 0)
            {
                firstLoaded = cached.IsLoaded;
                firstFromCache = cached.IsFromCache;
            }
        };

        await cached.LoadWithRetryAsync();
        await cached.TryRefreshAsync();

        raised.Should().BeGreaterThan(0);
        firstLoaded.Should().BeTrue();
        firstFromCache.Should().BeTrue("offline readers must see the complete cache snapshot in the first event");
    }

    [Fact]
    public async Task LoadAsync_ForceReload_WhenRefreshFails_Rethrows()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport();
        http.Respond = _ => throw new HttpRequestException("offline");
        var service = new StarterService(http.Client, storage.FileSystem.Object);

        // Unlike the background TryRefresh path, the interactive load contract
        // surfaces the failure to its awaiting caller.
        var act = () => service.LoadAsync(true);

        await act.Should().ThrowAsync<HttpRequestException>();
        service.IsLoaded.Should().BeFalse();
    }

    [Fact]
    public async Task LoadCached_WhenAlreadyLoaded_ReturnsTrueWithoutTouchingDisk()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(Response);
        var service = new StarterService(http.Client, storage.FileSystem.Object);
        await service.LoadAsync();
        File.Delete(Path.Join(storage.Root, "starter_cache.json"));
        storage.FileSystem.Invocations.Clear();

        (await service.LoadCachedAsync()).Should().BeTrue(
            "an in-memory snapshot already satisfies the local-first startup step");
        storage.FileSystem.VerifyGet(f => f.AppDataDirectory, Times.Never,
            "the already-loaded memory path returns before resolving the cache path");
    }

}
