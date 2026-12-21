using BibleOnSite.Services;
using BibleOnSite.Tests.Support;
using FluentAssertions;

namespace BibleOnSite.Tests.Services;

public class StarterPerekIllustrationTests
{
    private const string IllustrationsResponse = """
        {"data":{"starter":{"authors":[],"articles":[],"perekArticlesCounters":[],
        "perekIllustrations":[
          {"id":3,"perekId":7,"sortOrder":2,"altText":"שני","caption":"כיתוב שני","captionMarkdown":null,"description":null,"credit":"קרדיט",
           "variants":[{"role":"display","format":"webp","width":800,"height":450,"s3Key":"perek/7/second.webp","bytes":100}]},
          {"id":2,"perekId":7,"sortOrder":1,"altText":"ראשון","caption":"כיתוב ראשון","captionMarkdown":"**ראשון**","description":"תיאור","credit":null,
           "variants":[{"role":"display","format":"webp","width":1600,"height":900,"s3Key":"perek/7/first.webp","bytes":200}]},
          {"id":4,"perekId":7,"sortOrder":0,"altText":"ללא webp","caption":"מוסתר","captionMarkdown":null,"description":null,"credit":null,
           "variants":[{"role":"display","format":"avif","width":1600,"height":900,"s3Key":"perek/7/hidden.avif","bytes":200}]},
          {"id":5,"perekId":8,"sortOrder":0,"altText":"אחר","caption":"אחר","captionMarkdown":null,"description":null,"credit":null,
           "variants":[{"role":"display","format":"webp","width":800,"height":800,"s3Key":"perek/8/other.webp","bytes":100}]}
        ],"revision":"11"}}}
        """;

    [Fact]
    public async Task Load_GroupsUsableIllustrationsByPerekInEditorialOrderAndCachesThemOffline()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport(IllustrationsResponse);
        var online = new StarterService(http.Client, storage.FileSystem.Object);

        await online.LoadAsync();

        http.Requests.Single().Should().Contain("perekIllustrations");
        var illustrations = online.GetPerekIllustrations(7);
        illustrations.Select(image => image.Id).Should().Equal(2, 3);
        illustrations[0].DisplayS3Key.Should().Be("perek/7/first.webp");
        illustrations[1].Credit.Should().Be("קרדיט");
        online.GetPerekIllustrations(8).Select(image => image.Id).Should().Equal(5);
        online.GetPerekIllustrations(9).Should().BeEmpty();

        var offline = new StarterService(http.Client, storage.FileSystem.Object);
        (await offline.LoadCachedAsync()).Should().BeTrue();
        offline.GetPerekIllustrations(7).Select(image => image.Id).Should().Equal(2, 3);
        offline.IsFromCache.Should().BeTrue();
    }

    [Fact]
    public async Task Load_WhenApiPredatesPerekIllustrations_RetriesWithoutThatSelection()
    {
        await using var storage = new TestStorage();
        using var http = new GraphQLTransport();
        const string compatibleResponse = """
            {"data":{"starter":{"authors":[],"articles":[],"perekArticlesCounters":[]}}}
            """;
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(
            http.Requests.Count == 1
                ? """{"errors":[{"message":"Unknown field \"perekIllustrations\" on type \"Starter\"."}]}"""
                : compatibleResponse));
        var service = new StarterService(http.Client, storage.FileSystem.Object);

        await service.LoadAsync();

        service.IsLoaded.Should().BeTrue();
        http.Requests.Should().HaveCount(2);
        http.Requests[0].Should().Contain("perekIllustrations");
        http.Requests[1].Should().NotContain("perekIllustrations");
        service.GetPerekIllustrations(7).Should().BeEmpty();
    }

    [Fact]
    public void IllustrationData_WithoutVariants_MapsToAnEmptyVariantList()
    {
        var data = new StarterService.PerekIllustrationData(
            Id: 7,
            PerekId: 1,
            SortOrder: 0,
            AltText: "איור",
            Caption: "כיתוב",
            CaptionMarkdown: null,
            Description: null,
            Credit: null,
            Variants: null);

        data.ToModel().Variants.Should().BeEmpty(
            "legacy offline snapshots predate the variants member");
    }

    [Fact]
    public async Task TryRefresh_WhenCachePredatesPerekIllustrations_DoesNotSkipTheFullRefresh()
    {
        await using var storage = new TestStorage();
        const string legacyResponse = """
            {"data":{"starter":{"authors":[],"articles":[],"perekArticlesCounters":[],"revision":"11"}}}
            """;
        using var seedHttp = new GraphQLTransport(legacyResponse);
        var seed = new StarterService(seedHttp.Client, storage.FileSystem.Object);
        await seed.LoadAsync();

        using var http = new GraphQLTransport();
        http.Respond = _ => Task.FromResult(GraphQLTransport.JsonResponse(
            http.Requests[^1].Contains("starterRevision", StringComparison.Ordinal)
                ? """{"data":{"starterRevision":"11"}}"""
                : IllustrationsResponse));
        var service = new StarterService(http.Client, storage.FileSystem.Object);
        (await service.LoadCachedAsync()).Should().BeTrue();

        await service.TryRefreshAsync();

        http.Requests.Should().HaveCount(2);
        http.Requests[1].Should().Contain("perekIllustrations");
        service.GetPerekIllustrations(7).Select(image => image.Id).Should().Equal(2, 3);
    }

}
