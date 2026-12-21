using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using BibleOnSite.Config;
using BibleOnSite.Helpers;
using BibleOnSite.Models;

namespace BibleOnSite.Services;

/// <summary>
/// Downloads editorial illustration display variants once, in editorial-order
/// caller sequence, into the app cache. Offline or corrupt/unreachable assets
/// produce a null result so the gallery can render its non-blocking fallback.
/// </summary>
public interface IPerekIllustrationImageLoader
{
    Task<ImageSource?> LoadAsync(PerekIllustration illustration);
    Task<ImageSource?> LoadAsync(PerekIllustration illustration, CancellationToken cancellationToken);
}

public class PerekIllustrationImageLoader : IPerekIllustrationImageLoader
{
    private static readonly Lazy<PerekIllustrationImageLoader> _instance = new(() =>
        new PerekIllustrationImageLoader(
            new HttpClient { Timeout = TimeSpan.FromSeconds(15) },
            Path.Join(FileSystem.CacheDirectory, "perek-illustrations"),
            () => AppConfig.Instance.GetAssetsBaseUrl()));

    public static PerekIllustrationImageLoader Instance => _instance.Value;

    private readonly HttpClient _httpClient;
    private readonly string _cacheDirectory;
    private readonly Func<string> _assetsBaseUrl;
    private readonly ConcurrentDictionary<string, Lazy<Task<ImageSource?>>> _inFlight = new();

    internal PerekIllustrationImageLoader(
        HttpClient httpClient,
        string cacheDirectory,
        Func<string> assetsBaseUrl)
    {
        _httpClient = httpClient;
        _cacheDirectory = cacheDirectory;
        _assetsBaseUrl = assetsBaseUrl;
        Directory.CreateDirectory(cacheDirectory);
    }

    /// <summary>Loads the largest WebP display variant, or null when unavailable.</summary>
    public Task<ImageSource?> LoadAsync(PerekIllustration illustration) =>
        LoadAsync(illustration, CancellationToken.None);

    /// <inheritdoc cref="LoadAsync(PerekIllustration)"/>
    public async Task<ImageSource?> LoadAsync(PerekIllustration illustration, CancellationToken cancellationToken)
    {
        var key = illustration.DisplayS3Key;
        if (string.IsNullOrWhiteSpace(key))
        {
            return null;
        }

        var url = BuildAssetUrl(_assetsBaseUrl(), key);
        var lazy = _inFlight.GetOrAdd(key, _ => new Lazy<Task<ImageSource?>>(
            () => LoadTrackedAsync(key, url),
            LazyThreadSafetyMode.ExecutionAndPublication));
        return await lazy.Value.WaitAsync(cancellationToken);
    }

    private async Task<ImageSource?> LoadTrackedAsync(string key, string url)
    {
        try
        {
            return await LoadOnceAsync(key, url);
        }
        #pragma warning disable S2221 // Deliberate asset failure boundary: illustrations degrade independently of scripture.
        catch (Exception ex) //NOSONAR — illustration asset failure degrades to the gallery fallback.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Perek illustration download failed: {ex.Message}");
            return null;
        }
        finally
        {
            _inFlight.TryRemove(key, out _);
        }
    }

    private async Task<ImageSource?> LoadOnceAsync(string key, string url)
    {
        var path = CachePath(key);
        if (File.Exists(path) && new FileInfo(path).Length > 0)
        {
            return ImageSource.FromFile(path);
        }

        using var response = await _httpClient.GetAsync(url, HttpCompletionOption.ResponseHeadersRead);
        if (!response.IsSuccessStatusCode || response.Content.Headers.ContentLength == 0)
        {
            return null;
        }

        Directory.CreateDirectory(_cacheDirectory);
        await using var input = await response.Content.ReadAsStreamAsync();
        await AtomicFile.CopyAsync(input, path);
        if (new FileInfo(path).Length == 0)
        {
            File.Delete(path);
            return null;
        }
        return ImageSource.FromFile(path);
    }

    private string CachePath(string key)
    {
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(key))).ToLowerInvariant();
        return Path.Join(_cacheDirectory, hash + ".webp");
    }

    internal static string BuildAssetUrl(string assetsBaseUrl, string key) =>
        assetsBaseUrl.TrimEnd('/') + "/" + string.Join('/', key.Split('/').Select(Uri.EscapeDataString));
}
