using System.Buffers.Binary;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using BibleOnSite.Models;

namespace BibleOnSite.Services;

/// <summary>
/// Recitation installation state computed from verified audio files on disk —
/// never from catalog metadata, which is bundled and loads even with zero audio.
/// </summary>
public enum RecitationInstallState
{
    /// <summary>No usable recordings are stored locally.</summary>
    NotInstalled,

    /// <summary>Some, but not all, catalogued recordings are stored locally.</summary>
    Partial,

    /// <summary>Every recording in the bundled catalog is stored locally.</summary>
    Installed
}

/// <summary>Independent store-delivered book packs; playback uses verified, persistent local audio.</summary>
public sealed class RecitationService
{
    private static readonly Lazy<RecitationService> Shared = new(() => new(FileSystem.Current, PadDeliveryService.Instance));
    public static RecitationService Instance => Shared.Value;
    private readonly IFileSystem _files;
    private readonly IPadDeliveryService _delivery;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly SemaphoreSlim _downloadGate = new(1, 1);
    private Dictionary<int, RecitationTrack> _tracks = new();
    private List<RecitationBookPack> _books = [];
    private readonly Func<bool> _playsOggNatively;
    private bool _initialized;
    private string? _lastPreparedClipName;
#pragma warning disable S3264 // Subscribed by platform XAML controls excluded from test compilation.
    public event EventHandler? Changed;
    public event EventHandler? PlaybackStopRequested;
#pragma warning restore S3264
    public void RequestPlaybackStop() => PlaybackStopRequested?.Invoke(this, EventArgs.Empty);

    /// <summary>Catalog metadata is loaded. Says nothing about audio on disk — use <see cref="InstallState"/>.</summary>
    public bool IsInstalled => _tracks.Count > 0;
    public IReadOnlyCollection<RecitationTrack> Tracks => _tracks.Values;
    public IReadOnlyList<RecitationBookPack> Books => _books;

    /// <summary>Recordings offered by the bundled catalog — the installed-state denominator.</summary>
    public int AvailableCount => _tracks.Count;

    /// <summary>Recordings whose catalogued audio file exists locally.</summary>
    public int InstalledCount => _tracks.Values.Count(track => InstalledFiles.Contains(track.PlaybackFileName));

    /// <summary>Three-state summary of locally usable audio (none / partial / complete).</summary>
    public RecitationInstallState InstallState
    {
        get
        {
            var installed = InstalledCount;
            if (installed == 0)
            {
                return RecitationInstallState.NotInstalled;
            }

            return installed == AvailableCount ? RecitationInstallState.Installed : RecitationInstallState.Partial;
        }
    }
    private string DirectoryPath => Path.Join(_files.AppDataDirectory, "extensions", "recitation");
    private string AudioPath(RecitationTrack track) => Path.Join(DirectoryPath, track.PlaybackFileName);

    // UI-bound getters evaluate install state several times per refresh; one directory
    // listing serves them all. Files only change through this service's own gated
    // operations, so the snapshot is rebuilt after every mutation (see OnChanged).
    private readonly Lock _installedSync = new();
    private HashSet<string>? _installedFiles;
    private HashSet<string> InstalledFiles
    {
        get
        {
            lock (_installedSync)
            {
                return _installedFiles ??= Directory.Exists(DirectoryPath)
                    ? Directory.EnumerateFiles(DirectoryPath).Select(Path.GetFileName).OfType<string>().ToHashSet()
                    : [];
            }
        }
    }

    private void OnChanged()
    {
        lock (_installedSync)
        {
            _installedFiles = null;
        }
        Changed?.Invoke(this, EventArgs.Empty);
    }

    public RecitationService(IFileSystem files, IPadDeliveryService delivery)
        : this(files, delivery, null)
    {
    }

    public RecitationService(IFileSystem files, IPadDeliveryService delivery, Func<bool>? playsOggNatively)
    {
        _files = files;
        _delivery = delivery;
        // Tests inject the Android arm; runtime delegates to the platform check.
        _playsOggNatively = playsOggNatively ?? OperatingSystem.IsAndroid;
    }

    public async Task InitializeAsync()
    {
        if (!_initialized)
        {
            await UpdateAsync();
        }
    }

    public RecitationTrack? GetTrack(int perekId) => _tracks.GetValueOrDefault(perekId);
    public bool HasAudio(int perekId) => GetTrack(perekId) is { } track && InstalledFiles.Contains(track.PlaybackFileName);

    // Timings are coupled to the installed app release, just like the Perushim catalog.
    public Task RefreshIfStaleAsync() => InitializeAsync();

    public Task UpdateAsync() => UpdateAsync(CancellationToken.None);

    public async Task UpdateAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var stream = await _files.OpenAppPackageFileAsync(RecitationExtensionCatalog.FileName);
            var catalog = await JsonSerializer.DeserializeAsync(stream,
                RecitationJsonContext.Default.RecitationExtensionCatalog, cancellationToken)
                ?? throw new InvalidDataException("Missing recitation extension catalog.");
            catalog.Validate();
            cancellationToken.ThrowIfCancellationRequested();
            _tracks = catalog.Package.Tracks.ToDictionary(t => t.PerekId);
            _books = catalog.Books;
            _initialized = true;
        }
        finally { _gate.Release(); }
        SweepOrphanedAudioFiles();
        OnChanged();
    }

    /// <summary>
    /// Deletes recordings for the given chapters. Only the app-owned copies in
    /// AppDataDirectory are removed — neither PAD nor ODR exposes a per-pack
    /// uninstall, so store-held bytes are reclaimed at the store's discretion.
    /// Local files stay removed: init and catalog refreshes never re-download.
    /// </summary>
    public async Task RemoveAsync(IEnumerable<int> perekIds)
    {
        await InitializeAsync();
        await _downloadGate.WaitAsync();
        try
        {
            // Playback must stop before its source file is deleted underneath it.
            RequestPlaybackStop();
            var selected = perekIds.ToHashSet();
            foreach (var track in _tracks.Values.Where(t => selected.Contains(t.PerekId)))
            {
                File.Delete(AudioPath(track));
                File.Delete(AudioPath(track) + ".download");
            }
        }
        finally
        {
            _downloadGate.Release();
            OnChanged();
        }
    }

    /// <summary>
    /// Deletes every file in the recitation extension directory. Works even when
    /// the catalog is broken or unavailable — the directory is dedicated to
    /// recitation audio, so enumeration needs no metadata.
    /// </summary>
    public async Task RemoveAllAsync()
    {
        await _downloadGate.WaitAsync();
        try
        {
            RequestPlaybackStop();
            if (!Directory.Exists(DirectoryPath))
            {
                return;
            }

            foreach (var file in Directory.EnumerateFiles(DirectoryPath).ToList())
            {
                File.Delete(file);
            }
        }
        finally
        {
            _downloadGate.Release();
            OnChanged();
        }
    }

    /// <summary>
    /// Catalog updates own the cleanup of recordings the current catalog no
    /// longer references: superseded audioSha256 files after an app update and
    /// aborted *.download / pack-archive fragments. Skipped while a download
    /// holds its gate so in-progress writes are never collected.
    /// </summary>
    private void SweepOrphanedAudioFiles()
    {
        if (!_downloadGate.Wait(0))
        {
            return;
        }

        try
        {
            if (!Directory.Exists(DirectoryPath))
            {
                return;
            }

            // Keep original downloads until their verified playback replacements install.
            var keep = _tracks.Values.SelectMany(t => new[] { t.PlaybackFileName, t.AudioSha256 + ".mp3" }).ToHashSet();
            foreach (var file in Directory.EnumerateFiles(DirectoryPath).ToList())
            {
                if (keep.Contains(Path.GetFileName(file)))
                {
                    continue;
                }

                // Cleanup is best-effort: only IO failures are swallowed.
                try { File.Delete(file); }
                catch (IOException ex) { LogSweepFailure(ex); }
                catch (UnauthorizedAccessException ex) { LogSweepFailure(ex); }
            }
        }
        // The sweep must never fail a catalog update.
        catch (IOException ex) { LogSweepFailure(ex); }
        catch (UnauthorizedAccessException ex) { LogSweepFailure(ex); }
        finally { _downloadGate.Release(); }
    }

    private static void LogSweepFailure(Exception ex) =>
        System.Diagnostics.Debug.WriteLine($"Recitation orphan cleanup: {ex.Message}");

    public Task DownloadAsync(IEnumerable<int> perekIds) => DownloadAsync(perekIds, null, CancellationToken.None);

    public Task DownloadAsync(IEnumerable<int> perekIds, IProgress<double>? progress) =>
        DownloadAsync(perekIds, progress, CancellationToken.None);

    public async Task DownloadAsync(IEnumerable<int> perekIds, IProgress<double>? progress,
        CancellationToken cancellationToken)
    {
        await InitializeAsync();
        await _downloadGate.WaitAsync(cancellationToken);
        try
        {
            var selected = perekIds.ToHashSet();
            var books = _books.Where(b => b.PerekIds.Any(selected.Contains)).ToList();
            if (books.Count == 0)
            {
                throw new InvalidOperationException("No recordings for the selected books.");
            }
            Directory.CreateDirectory(DirectoryPath);
            var total = books.Sum(b => b.SizeBytes);
            long completed = 0;
            foreach (var book in books)
            {
                var tracks = book.PerekIds.Select(id => _tracks[id]).DistinctBy(t => t.PlaybackFileName).ToList();
                var missing = new List<RecitationTrack>();
                foreach (var track in tracks)
                {
                    var matches = await MatchesHashAsync(AudioPath(track), track.PlaybackSha256, cancellationToken);
                    if (!matches)
                    {
                        missing.Add(track);
                    }
                }
                if (missing.Count > 0)
                {
                    var prior = completed;
                    // A synchronous adapter prevents late progress callbacks from earlier packs.
                    var downloadProgress = new InlineProgress(value => progress?.Report(
                        (prior + Math.Clamp(value, 0, 1) * book.SizeBytes * 0.9) / total));
                    await InstallBookAsync(book, tracks, missing, downloadProgress, cancellationToken);
                }
                foreach (var track in tracks)
                {
                    var oldName = track.AudioSha256 + ".mp3";
                    if (track.Playback != null && !_tracks.Values.Any(t => t.PlaybackFileName == oldName))
                    {
                        // Only obsolete app downloads, after verified replacement.
                        // The archival/pipeline recordings are outside this directory.
                        try { File.Delete(Path.Join(DirectoryPath, oldName)); } catch (IOException) { /* A player can still be releasing the old download. */ }
                    }
                }
                completed += book.SizeBytes;
                progress?.Report((double)completed / total);
            }
        }
        finally
        {
            _downloadGate.Release();
            OnChanged();
        }
    }

    private async Task InstallBookAsync(RecitationBookPack book, List<RecitationTrack> tracks,
        List<RecitationTrack> missing, IProgress<double> progress, CancellationToken cancellationToken)
    {
        var directory = await _delivery.TryGetAssetPathAsync(book.PackName, cancellationToken);
        if (directory == null && await _delivery.FetchAsync(book.PackName, progress, cancellationToken))
        {
            directory = await _delivery.TryGetAssetPathAsync(book.PackName, cancellationToken);
        }
        var path = directory == null ? null : new[] { Path.Join(directory, book.FileName),
            Path.Join(directory, "assets", book.FileName) }.FirstOrDefault(File.Exists);
        var bundledCopy = Path.Join(DirectoryPath, book.FileName + ".download");
        try
        {
            if (path == null)
            {
                // Debug builds bundle the same payload as a package asset for
                // offline/dev installs; Release builds never bundle it — packs
                // arrive through the store or release-payload delivery.
                // Store mobile builds never bundle this fallback and never contact S3.
                await using var bundled = await _files.OpenAppPackageFileAsync(book.FileName);
                await using (var file = File.Create(bundledCopy))
                {
                    await bundled.CopyToAsync(file, cancellationToken);
                }

                path = bundledCopy;
            }
            if (new FileInfo(path).Length != book.SizeBytes || !await MatchesHashAsync(path, book.Sha256, cancellationToken))
            {
                throw new InvalidDataException("Recording book package does not match this app release.");
            }
            using var zip = ZipFile.OpenRead(path);
            var expected = tracks.Select(t => t.PlaybackFileName).ToHashSet();
            if (zip.Entries.Count != expected.Count || !zip.Entries.Select(e => e.FullName).ToHashSet().SetEquals(expected))
            {
                throw new InvalidDataException("Unexpected or missing recordings in book package.");
            }
            foreach (var track in missing)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var destination = AudioPath(track);
                var temporary = destination + ".download";
                try
                {
                    await using var source = zip.GetEntry(track.PlaybackFileName)!.Open();
                    await using (var file = File.Create(temporary))
                    {
                        await source.CopyToAsync(file, cancellationToken);
                    }

                    if (!await MatchesHashAsync(temporary, track.PlaybackSha256, cancellationToken))
                    {
                        throw new InvalidDataException("Recording checksum mismatch.");
                    }
                    cancellationToken.ThrowIfCancellationRequested();
                    File.Move(temporary, destination, true);
                }
                finally { File.Delete(temporary); }
            }
        }
        finally { File.Delete(bundledCopy); }
    }

    private sealed class InlineProgress(Action<double> report) : IProgress<double>
    {
        public void Report(double value) => report(value);
    }

    public Task<string> PrepareAudioAsync(int perekId, IReadOnlyList<Pasuk> pasukim) =>
        PrepareAudioAsync(perekId, pasukim, null, null, CancellationToken.None, null, null);

    public Task<string> PrepareAudioAsync(int perekId, IReadOnlyList<Pasuk> pasukim, double startMs, double endMs) =>
        PrepareAudioAsync(perekId, pasukim, startMs, endMs, CancellationToken.None, null, null);

    public Task<string> PrepareAudioAsync(int perekId, IReadOnlyList<Pasuk> pasukim, double startMs, double endMs, IRecitationAudioDecoder decoder) =>
        PrepareAudioAsync(perekId, pasukim, startMs, endMs, CancellationToken.None, null, decoder);

    public Task<string> PrepareAudioAsync(int perekId, IReadOnlyList<Pasuk> pasukim, IReadOnlyList<(double Start, double End)> ranges, IRecitationAudioDecoder decoder) =>
        PrepareAudioAsync(perekId, pasukim, null, null, CancellationToken.None, ranges, decoder);

    public Task<string> PrepareAudioAsync(int perekId, IReadOnlyList<Pasuk> pasukim,
        double? startMs, double? endMs, CancellationToken cancellationToken,
        IReadOnlyList<(double Start, double End)>? ranges, IRecitationAudioDecoder? decoder) =>
        PrepareAudioAsync(perekId, pasukim, startMs, endMs, cancellationToken, ranges, decoder, 0);

    public async Task<string> PrepareAudioAsync(int perekId, IReadOnlyList<Pasuk> pasukim,
        double? startMs, double? endMs, CancellationToken cancellationToken,
        IReadOnlyList<(double Start, double End)>? ranges, IRecitationAudioDecoder? decoder, double pauseMs)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var track = GetTrack(perekId) ?? throw new InvalidOperationException("No recording for this chapter.");
            if (!track.Matches(pasukim))
            {
                throw new InvalidDataException("Recording does not match the installed Bible text.");
            }

            if (startMs.HasValue != endMs.HasValue || ((startMs.HasValue || ranges != null) && track.AlignmentStatus != "ready"))
            {
                throw new InvalidDataException("Word timings are not approved.");
            }

            var intervals = ranges ?? (startMs.HasValue ? new List<(double Start, double End)> { (startMs.Value, endMs!.Value) } : null);
            if (intervals != null)
            {
                // An interval is approved when it spans a consecutive run of the
                // track's canonical words: its start lands on a word boundary and
                // its end on the end of a later word in the same run. That
                // publishes whole-pasuk spans, mid-verse Masoretic clips and
                // multi-pasuk slices alike, while a cut inside a word or outside
                // the track's timings is still rejected.
                var words = track.Words.OrderBy(w => w.StartMs).ToList();
                // Timings are millisecond values; sub-microsecond tolerance
                // keeps exact-match semantics while satisfying fp rules.
                const double epsilon = 1e-6;
                bool IsApproved((double Start, double End) interval)
                {
                    var first = words.FindIndex(w => Math.Abs(w.StartMs!.Value - interval.Start) < epsilon);
                    for (var i = first; i >= 0 && i < words.Count && words[i].EndMs <= interval.End + epsilon; i++)
                    {
                        if (Math.Abs(words[i].EndMs!.Value - interval.End) < epsilon)
                        {
                            return true;
                        }
                    }
                    return false;
                }
                if (intervals.Count == 0 || intervals.Any(i => !IsApproved(i)))
                {
                    throw new InvalidDataException("Playback must use original approved intervals.");
                }
            }
            var audio = AudioPath(track);
            if (!await MatchesHashAsync(audio, track.PlaybackSha256, cancellationToken))
            {
                throw new InvalidDataException("Download this book's recordings again in preferences.");
            }

            var cache = Path.Join(_files.CacheDirectory, "recitation");
            Directory.CreateDirectory(cache);
            var chapter = Path.Join(cache, "chapter-" + track.PlaybackSha256 + ".wav");
            string? clip = null;
            if (intervals != null)
            {
                if (!double.IsFinite(pauseMs) || pauseMs < 0 || pauseMs > 10000)
                {
                    throw new InvalidDataException("Invalid verse pause.");
                }
                clip = ClipPath(cache, track.PlaybackSha256, intervals, pauseMs);
            }

            // A decoded chapter survives for instant replay. Deterministic
            // clips have their own bounded cache below — deleting them here
            // would race a playing segment with the prefetched next segment.
            try
            {
                foreach (var old in Directory.EnumerateFiles(cache, "chapter-*.wav").Where(old => old != chapter))
                {
                    try { File.Delete(old); File.Delete(old + ".sha256"); } catch (IOException) { /* The native player can retain its last file until asynchronous release. */ }
                }
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            {
                System.Diagnostics.Debug.WriteLine($"Recitation chapter cache cleanup failed: {error.Message}");
            }
            cancellationToken.ThrowIfCancellationRequested();
            if (intervals == null)
            {
                if (track.Playback == null || _playsOggNatively())
                {
                    // MediaElement demuxes MP3 everywhere and Ogg through ExoPlayer.
                    return audio;
                }

                // Apple's AVPlayer has no Ogg demuxer; decode the chapter once per source.
                if (decoder == null)
                {
                    throw new InvalidOperationException("A precise audio decoder is required.");
                }

                if (!await IsVerifiedChapterAsync(chapter, cancellationToken))
                {
                    var decoded = await decoder.CreateChapterAsync(audio, cancellationToken);
                    var temporary = chapter + ".download";
                    var temporaryDigest = temporary + ".sha256";
                    try
                    {
                        await File.WriteAllBytesAsync(temporary, decoded, cancellationToken);
                        if (!IsCompleteWav(temporary))
                        {
                            throw new InvalidDataException("Truncated decoded chapter.");
                        }
                        var digest = Convert.ToHexStringLower(SHA256.HashData(decoded));
                        await File.WriteAllTextAsync(temporaryDigest, digest, cancellationToken);
                        File.Move(temporary, chapter, true);
                        File.Move(temporaryDigest, chapter + ".sha256", true);
                    }
                    finally { File.Delete(temporary); File.Delete(temporaryDigest); }
                }
                return chapter;
            }

            if (decoder == null)
            {
                throw new InvalidOperationException("A precise audio decoder is required.");
            }

            if (!await IsVerifiedChapterAsync(clip!, cancellationToken))
            {
                var pcm = pauseMs > 0
                    ? await decoder.CreateClipAsync(audio, intervals!, cancellationToken, pauseMs)
                    : await decoder.CreateClipAsync(audio, intervals!, cancellationToken);
                cancellationToken.ThrowIfCancellationRequested();
                var temporary = clip + ".download";
                var temporaryDigest = temporary + ".sha256";
                try
                {
                    await File.WriteAllBytesAsync(temporary, pcm, cancellationToken);
                    if (!IsCompleteWav(temporary))
                    {
                        throw new InvalidDataException("Truncated decoded clip.");
                    }
                    var digest = Convert.ToHexStringLower(SHA256.HashData(pcm));
                    await File.WriteAllTextAsync(temporaryDigest, digest, cancellationToken);
                    File.Move(temporary, clip!, true);
                    File.Move(temporaryDigest, clip + ".sha256", true);
                }
                finally { File.Delete(temporary); File.Delete(temporaryDigest); }
            }
            else
            {
                TouchClip(clip!);
            }
            var clipName = Path.GetFileName(clip!);
            PruneClipCache(cache, clipName, _lastPreparedClipName);
            _lastPreparedClipName = clipName;
            return clip!;
        }
        finally { _gate.Release(); }
    }

    // The decoder contract emits interleaved signed-16-bit PCM WAV. Its
    // sample rate/channel count are deterministic functions of the exact
    // source bytes, which PlaybackSha256 already commits to; the explicit
    // layout version keeps future decoder output changes from reusing files.
    private const string ClipFormatVersion = "wav-s16le-interleaved-v1";
    private const int MaxCachedClips = 32;
    private const long MaxCachedClipBytes = 64 * 1024 * 1024;

    private static string ClipPath(string cache, string playbackSha256,
        IReadOnlyList<(double Start, double End)> intervals, double pauseMs)
    {
        var invariant = System.Globalization.CultureInfo.InvariantCulture;
        var material = ClipFormatVersion + "|" + playbackSha256 + "|" +
            pauseMs.ToString("R", invariant) + "|" + string.Join(";",
                intervals.Select(interval =>
                    interval.Start.ToString("R", invariant) + "-" + interval.End.ToString("R", invariant)));
        return Path.Join(cache, "clip-" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(material))) + ".wav");
    }

    private static void TouchClip(string path)
    {
        try { File.SetLastWriteTimeUtc(path, DateTime.UtcNow); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            System.Diagnostics.Debug.WriteLine($"Recitation clip cache touch failed: {error.Message}");
        }
    }

    /// <summary>
    /// Protect the requested clip and its predecessor during prefetch.
    /// File times can be out of order after a clock correction or failed touch.
    /// Use them only to rank the remaining clips for eviction.
    /// </summary>
    internal static void PruneClipCache(string cache, string currentClipName, string? previousClipName)
    {
        try
        {
            var clips = Directory.EnumerateFiles(cache, "clip-*.wav")
                .Select(path => new FileInfo(path))
                .OrderByDescending(file => file.Name == currentClipName || file.Name == previousClipName)
                .ThenByDescending(file => file.LastWriteTimeUtc)
                .ToList();
            var kept = 0;
            long keptBytes = 0;
            foreach (var file in clips)
            {
                var keep = kept < 2 ||
                    (kept < MaxCachedClips && keptBytes + file.Length <= MaxCachedClipBytes);
                if (keep)
                {
                    kept++;
                    keptBytes += file.Length;
                    continue;
                }
                if (DeleteCacheFile(file.FullName))
                {
                    DeleteCacheFile(file.FullName + ".sha256");
                }
            }

            // A locked WAV whose delete failed keeps its digest: dropping the
            // sidecar would make the next hit rewrite over the player's file.
            foreach (var sidecar in Directory.EnumerateFiles(cache, "clip-*.wav.sha256")
                .Where(path => !File.Exists(path[..^".sha256".Length])))
            {
                DeleteCacheFile(sidecar);
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            System.Diagnostics.Debug.WriteLine($"Recitation clip cache prune failed: {error.Message}");
        }
    }

    private static bool DeleteCacheFile(string path)
    {
        try { File.Delete(path); return true; }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            // The native player can retain its current file until asynchronous release.
            System.Diagnostics.Debug.WriteLine($"Recitation clip cache delete failed: {error.Message}");
            return false;
        }
    }

    private static async Task<bool> IsVerifiedChapterAsync(string path, CancellationToken cancellationToken)
    {
        try
        {
            if (!IsCompleteWav(path))
            {
                return false;
            }
            var expected = await File.ReadAllTextAsync(path + ".sha256", cancellationToken);
            return expected.Length == 64 && await MatchesHashAsync(path, expected, cancellationToken);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return false;
        }
    }

    // A damaged cached chapter must be decoded again from its verified source:
    // the RIFF header declares the complete payload length.
    private static bool IsCompleteWav(string path)
    {
        try
        {
            var length = new FileInfo(path).Length;
            if (length < 44)
            {
                return false;
            }

            Span<byte> header = stackalloc byte[12];
            using (var file = File.OpenRead(path))
            {
                file.ReadExactly(header);
            }
            return header[..4].SequenceEqual("RIFF"u8) && header[8..].SequenceEqual("WAVE"u8) &&
                BinaryPrimitives.ReadUInt32LittleEndian(header[4..8]) + 8L == length;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return false;
        }
    }

    private static async Task<bool> MatchesHashAsync(string path, string expected, CancellationToken cancellationToken)
    {
        if (!File.Exists(path))
        {
            return false;
        }

        await using var file = File.OpenRead(path);
        return Convert.ToHexStringLower(await SHA256.HashDataAsync(file, cancellationToken)) == expected;
    }

}
