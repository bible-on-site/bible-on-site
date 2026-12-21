using System.Net;
using System.Security.Cryptography;
using System.Text;
using BibleOnSite.Models;
using Microsoft.Maui.Controls;
using BibleOnSite.Services;
using BibleOnSite.Tests.Models;
using FluentAssertions;

namespace BibleOnSite.Tests.Services;

public class PerekIllustrationImageLoaderTests
{
    [Fact]
    public async Task Load_DownloadsOnceThenUsesTheCompleteDiskCache()
    {
        using var handler = new ImageHandler(new byte[] { 1, 2, 3 });
        using var http = new HttpClient(handler);
        var cache = NewCacheDirectory();
        var loader = new PerekIllustrationImageLoader(http, cache, () => "https://assets.example.test/base/");
        var image = PerekIllustrationTests.CreateImage();

        (await loader.LoadAsync(image)).Should().NotBeNull();
        var filesAfterDownload = Directory.GetFiles(cache);
        filesAfterDownload.Should().ContainSingle();
        new FileInfo(filesAfterDownload[0]).Length.Should().Be(3);

        handler.Respond = _ => throw new HttpRequestException("offline");
        (await loader.LoadAsync(image)).Should().NotBeNull("a complete cached asset remains available offline");
        handler.Requests.Should().ContainSingle();
    }

    [Fact]
    public async Task Load_SharesOneInFlightDownloadForTheSameVariant()
    {
        using var handler = new ImageHandler(new byte[] { 1 }, delay: true);
        using var http = new HttpClient(handler);
        var loader = new PerekIllustrationImageLoader(http, NewCacheDirectory(), () => "https://assets.example.test");
        var image = PerekIllustrationTests.CreateImage();

        var first = loader.LoadAsync(image);
        var second = loader.LoadAsync(image);
        handler.Release.SetResult();
        var results = await Task.WhenAll(first, second);

        results.Should().OnlyContain(source => source != null);
        handler.Requests.Should().ContainSingle();
    }

    [Fact]
    public async Task Load_NonSuccessOrEmptyAssetsReturnNullWithoutAPartialCacheFile()
    {
        using var handler = new ImageHandler([], statusCode: HttpStatusCode.NotFound);
        using var http = new HttpClient(handler);
        var cache = NewCacheDirectory();
        var loader = new PerekIllustrationImageLoader(http, cache, () => "https://assets.example.test");

        (await loader.LoadAsync(PerekIllustrationTests.CreateImage())).Should().BeNull();
        Directory.GetFiles(cache).Should().BeEmpty();
    }

    [Fact]
    public async Task Load_WithoutADisplayVariantReturnsNullWithoutNetwork()
    {
        using var handler = new ImageHandler([1]);
        using var http = new HttpClient(handler);
        var loader = new PerekIllustrationImageLoader(http, NewCacheDirectory(), () => "https://assets.example.test");

        (await loader.LoadAsync(PerekIllustrationTests.CreateImage(variants: []))).Should().BeNull();

        handler.Requests.Should().BeEmpty();
    }

    [Fact]
    public async Task Load_TransportFailureReturnsNullWithoutAPartialCacheFile()
    {
        using var handler = new ImageHandler([1]);
        handler.Respond = _ => throw new HttpRequestException("offline");
        using var http = new HttpClient(handler);
        var cache = NewCacheDirectory();
        var loader = new PerekIllustrationImageLoader(http, cache, () => "https://assets.example.test");

        (await loader.LoadAsync(PerekIllustrationTests.CreateImage())).Should().BeNull();

        Directory.GetFiles(cache).Should().BeEmpty();
    }

    [Fact]
    public async Task Load_EmptyCachedFileIsDiscardedAndDownloadedAgain()
    {
        using var handler = new ImageHandler([1, 2, 3]);
        using var http = new HttpClient(handler);
        var cache = NewCacheDirectory();
        Directory.CreateDirectory(cache);
        const string key = "images/test.webp";
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key))).ToLowerInvariant();
        var emptyPath = Path.Join(cache, hash + ".webp");
        await File.WriteAllBytesAsync(emptyPath, []);
        var loader = new PerekIllustrationImageLoader(http, cache, () => "https://assets.example.test");

        (await loader.LoadAsync(PerekIllustrationTests.CreateImage())).Should().NotBeNull();

        handler.Requests.Should().ContainSingle();
        new FileInfo(emptyPath).Length.Should().Be(3);
    }

    [Fact]
    public async Task Load_TruncatedAssetIsDeletedInsteadOfCachedAsAnImage()
    {
        using var handler = new ImageHandler([]);
        handler.Respond = _ =>
        {
            var content = new ByteArrayContent([]);
            content.Headers.ContentLength = 1;
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = content };
        };
        using var http = new HttpClient(handler);
        var cache = NewCacheDirectory();
        var loader = new PerekIllustrationImageLoader(http, cache, () => "https://assets.example.test");

        (await loader.LoadAsync(PerekIllustrationTests.CreateImage())).Should().BeNull();

        Directory.GetFiles(cache).Should().BeEmpty();
    }

    [Fact]
    public void BuildAssetUrl_EncodesEveryKeySegmentUnderTheConfiguredAssetsRoot()
    {
        PerekIllustrationImageLoader.BuildAssetUrl(
            "https://assets.example.test/base/",
            "perek/1/איור ראשון.webp").Should()
            .Be("https://assets.example.test/base/perek/1/%D7%90%D7%99%D7%95%D7%A8%20%D7%A8%D7%90%D7%A9%D7%95%D7%9F.webp");
    }

    private static string NewCacheDirectory() =>
        Path.Join(Path.GetTempPath(), "BibleOnSite", "illustrations", Guid.NewGuid().ToString("N"));

    private sealed class ImageHandler : HttpMessageHandler
    {
        private readonly byte[] _bytes;
        private readonly bool _delay;
        private readonly HttpStatusCode _statusCode;
        public List<Uri?> Requests { get; } = [];
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public Func<CancellationToken, HttpResponseMessage> Respond;

        public ImageHandler(byte[] bytes, HttpStatusCode statusCode = HttpStatusCode.OK, bool delay = false)
        {
            _bytes = bytes;
            _statusCode = statusCode;
            _delay = delay;
            Respond = _ => new HttpResponseMessage(_statusCode) { Content = new ByteArrayContent(_bytes) };
        }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests.Add(request.RequestUri);
            if (_delay)
            {
                await Release.Task.WaitAsync(cancellationToken);
            }
            return Respond(cancellationToken);
        }
    }
}
