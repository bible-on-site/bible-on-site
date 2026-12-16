using System.Security.Cryptography;
using System.Text;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.Tests.Support;

namespace BibleOnSite.Tests.Helpers;

/// <summary>
/// The shared recitation engine's lifecycle: one surface seam drives the
/// player, the queue chains multi-perek clips, the cursor keeps its resume
/// semantics, and the audio lease tracks audibility — all without a real
/// MediaElement (#3260).
/// </summary>
public class ReaderRecitationEngineTests
{
    [Theory]
    [InlineData(7, 12)]
    [InlineData(8, 11)]
    public async Task RepeatedMoedPreview_TogglesOnlyItsOwnOccurrence_AndFocusResumesOnlyThatKey(
        int sectionId, int rangeId)
    {
        await using var rig = await StartedRig();
        var first = MoedDisplayRow.PasukRow(7, Canonical()[0], 1, 18, 10, 0, int.MaxValue, 11);
        var repeated = MoedDisplayRow.PasukRow(sectionId, Canonical()[0], 1, 18, 10, 0, int.MaxValue, rangeId);
        var clip = ClipFor() with { SectionId = first.SectionId, RangeId = first.RangeId };

        await rig.Engine.PlayClipAsync(MoedRecitation.PasukKey(first), false, clip);
        rig.Surface.RaiseOpened();
        await rig.Engine.PlayClipAsync(MoedRecitation.PasukKey(first), false, clip);
        rig.Surface.PauseCount.Should().Be(1);
        rig.Decoder.ClipCalls.Should().Be(1);

        await rig.Engine.PlayClipAsync(MoedRecitation.PasukKey(repeated), false,
            clip with { SectionId = repeated.SectionId, RangeId = repeated.RangeId });
        rig.Surface.RaiseOpened();

        rig.Decoder.ClipCalls.Should().Be(1, "the bit-identical occurrence reuses the deterministic clip; the new section/range state still proves preparation");
        rig.Surface.PauseCount.Should().Be(1);
        rig.Engine.CurrentSegment!.SectionId.Should().Be(sectionId);
        rig.Engine.CurrentSegment.RangeId.Should().Be(rangeId);
        rig.Engine.Cursor.ResumesOnPasukFocus(MoedRecitation.PasukKey(first), false).Should().BeFalse();
        rig.Engine.Cursor.ResumesOnPasukFocus(MoedRecitation.PasukKey(repeated), false).Should().BeTrue();
    }

    private static string Hash(byte[] value) => Convert.ToHexStringLower(SHA256.HashData(value));
    private static byte[] Wav(byte[] pcm)
    {
        var wav = new byte[44 + pcm.Length];
        "RIFF"u8.ToArray().CopyTo(wav, 0);
        BitConverter.GetBytes(36 + pcm.Length).CopyTo(wav, 4);
        "WAVE"u8.ToArray().CopyTo(wav, 8);
        "fmt "u8.ToArray().CopyTo(wav, 12);
        BitConverter.GetBytes(16).CopyTo(wav, 16);
        BitConverter.GetBytes((short)1).CopyTo(wav, 20);
        BitConverter.GetBytes((short)1).CopyTo(wav, 22);
        BitConverter.GetBytes(48000).CopyTo(wav, 24);
        BitConverter.GetBytes(96000).CopyTo(wav, 28);
        BitConverter.GetBytes((short)2).CopyTo(wav, 32);
        BitConverter.GetBytes((short)16).CopyTo(wav, 34);
        "data"u8.ToArray().CopyTo(wav, 36);
        BitConverter.GetBytes(pcm.Length).CopyTo(wav, 40);
        pcm.CopyTo(wav, 44);
        return wav;
    }

    private static List<Pasuk> Canonical() => [new() { PasukNum = 1, Text = "ברא אור", Segments = [
        new() { Type = SegmentType.Qri, Value = "ברא" }, new() { Type = SegmentType.Qri, Value = "אור" }] }];
    private static RecitationTrack Track(int id, byte[] audio, string status = "ready") => new(id,
        $"https://example.com/recordings/{id}_record.mp3", Hash(audio), Hash(Encoding.UTF8.GetBytes("1:1:ברא\n1:2:אור")),
        3000, status, status == "ready" ? [new(1, 1, "ברא", 100, 800), new(1, 2, "אור", 900, 1800)] : []);

    /// <summary>A playback-surface double: every engine call lands here.</summary>
    private sealed class FakeSurface : IRecitationPlaybackSurface
    {
        public bool Exists { get; set; } = true;
        public RecitationPlaybackState CurrentState { get; set; } = RecitationPlaybackState.Stopped;
        public TimeSpan Position { get; set; } = TimeSpan.Zero;
        public double Speed { get; set; }
        public double Volume { get; set; } = 1;
        public bool HasSource => SourcePathValue != null;
        public string? SourcePathValue { get; private set; }
        public int PlayCount { get; private set; }
        public int PauseCount { get; private set; }
        public int StopCount { get; private set; }
        public TimeSpan? LastSeek { get; private set; }
        public int Refreshes { get; private set; }

        /// <summary>When set, SeekToAsync throws it — a platform that cannot seek.</summary>
        public Exception? SeekException;
        /// <summary>When set, SeekToAsync parks on it — a seek still in flight.</summary>
        public TaskCompletionSource? SeekGate;

        public FakeSurface()
        {
            // Explicit initialization: Codacy's unassigned-field check only
            // counts writes inside the declaring type.
            SeekException = null;
            SeekGate = null;
        }

        public void SetSourcePath(string? path) => SourcePathValue = path;
        public void Play() { PlayCount++; CurrentState = RecitationPlaybackState.Playing; }
        public void Pause() { PauseCount++; CurrentState = RecitationPlaybackState.Paused; }
        public void Stop() { StopCount++; CurrentState = RecitationPlaybackState.Stopped; }
#pragma warning disable S1172 // Interface contract keeps the token; the fake resolves immediately.
        public async Task SeekToAsync(TimeSpan position, CancellationToken cancellationToken)
#pragma warning restore S1172
        {
            if (SeekGate is { } gate)
            {
                await gate.Task;
            }
            if (SeekException is { } exception)
            {
                throw exception;
            }
            LastSeek = position; Position = position;
        }
        public void RefreshPosition() => Refreshes++;
        public void RaiseOpened() { Exists = true; MediaOpened?.Invoke(this, EventArgs.Empty); }
        public void RaiseEnded() => MediaEnded?.Invoke(this, EventArgs.Empty);
        public void RaiseFailed(string? message = "boom") => MediaFailed?.Invoke(this, message);
        public void RaiseState(RecitationPlaybackState state)
        { CurrentState = state; StateChanged?.Invoke(this, state); }

#pragma warning disable S3264 // Raised through the Raise* helpers; Codacy's per-file analysis misses them.
        public event EventHandler? MediaOpened;
        public event EventHandler? MediaEnded;
        public event EventHandler<string?>? MediaFailed;
        public event EventHandler<RecitationPlaybackState>? StateChanged;
#pragma warning restore S3264
    }

    private sealed class FakeTicker : IRecitationFrameTicker
    {
        /// <summary>The engine's per-frame callback — tests fire it manually.</summary>
        public Action? TickAction { get; set; }
        public int Starts { get; private set; }
        public int Stops { get; private set; }
        public void Start() => Starts++;
        public void Stop() => Stops++;
        public void Tick() => TickAction?.Invoke();
    }

    private sealed class FakePlatform : PlaybackAudioOwnership.IPlatform
    {
        public int Activations { get; private set; }
        public int Deactivations { get; private set; }
        public void Activate() => Activations++;
        public void Deactivate() => Deactivations++;
    }

    private sealed class FakeDecoder : IRecitationAudioDecoder
    {
        public int ClipCalls { get; private set; }
        public int Releases { get; private set; }
        /// <summary>When set, matching decodes park on it — a clip still decoding.</summary>
        public TaskCompletionSource? ClipGate;
        /// <summary>The 1-based decode call <see cref="ClipGate"/> parks, or null for every call.</summary>
        public int? GatedClipCall { get; set; }
        /// <summary>When set, every decode throws it — a decoder failure.</summary>
        public Exception? ClipException;
        /// <summary>Whether decodes honor the cancellation token (a lax decoder doesn't).</summary>
        public bool HonorCancellation { get; set; } = true;

        public FakeDecoder()
        {
            // Explicit initialization: Codacy's unassigned-field check only
            // counts writes inside the declaring type.
            ClipGate = null;
            GatedClipCall = null;
            ClipException = null;
        }

        private async Task<byte[]> Clip(string audio, CancellationToken cancellationToken)
        {
            var call = ++ClipCalls;
            if (ClipGate is { } gate && (GatedClipCall == null || GatedClipCall == call))
            {
                if (HonorCancellation)
                {
                    await gate.Task.WaitAsync(cancellationToken);
                }
                else
                {
                    await gate.Task;
                }
            }
            if (ClipException is { } exception)
            {
                throw exception;
            }
            if (HonorCancellation)
            {
                cancellationToken.ThrowIfCancellationRequested();
            }
            return Wav(Encoding.UTF8.GetBytes(audio));
        }
        public Task<byte[]> CreateClipAsync(string audio, double startMs, double endMs, CancellationToken cancellationToken)
        { _ = (startMs, endMs); return Clip(audio, cancellationToken); }
        public Task<byte[]> CreateClipAsync(string audio, IReadOnlyList<(double Start, double End)> ranges, CancellationToken cancellationToken)
        { _ = ranges; return Clip(audio, cancellationToken); }
        public Task<byte[]> CreateClipAsync(string audio, IReadOnlyList<(double Start, double End)> ranges, CancellationToken cancellationToken, double pauseMs)
        { _ = (ranges, pauseMs); return Clip(audio, cancellationToken); }
        public Task<byte[]> CreateChapterAsync(string audio, CancellationToken cancellationToken)
        { cancellationToken.ThrowIfCancellationRequested(); return Task.FromResult(Wav(Encoding.UTF8.GetBytes(audio))); }
        public Task ReleaseAsync() { Releases++; return Task.CompletedTask; }
    }

    private sealed class Rig : IAsyncDisposable
    {
        public TestStorage Storage { get; } = new();
        public PreferencesService Preferences { get; }
        public RecitationService Service { get; }
        public FakeSurface Surface { get; } = new();
        public FakeTicker Ticker { get; } = new();
        public FakePlatform Platform { get; } = new();
        public FakeDecoder Decoder { get; } = new();
        public List<(string Title, string Message)> Alerts { get; } = [];
        public Func<Task> PresentAlertAsync { get; set; } = () => Task.CompletedTask;
        public ReaderRecitationEngine Engine { get; }
        public int DecoderFactoryCalls { get; private set; }
        public int TickerFactoryCalls { get; private set; }

        /// <param name="pendingTrack">Also install a perek-2 track whose
        /// alignment was never approved — playback falls back to the raw file
        /// with no word timeline.</param>
        public Rig(InMemoryPreferencesStorage prefs, string status = "ready", bool pendingTrack = false)
        {
            Preferences = PreferencesService.CreateForTesting(prefs);
            Preferences.Load();
            // Install one ready perek track: catalog drives IsInstalled/GetTrack,
            // the audio file at AudioPath drives HasAudio and the hash check.
            var audio = "approved audio"u8.ToArray();
            var track = Track(1, audio, status);
            List<RecitationTrack> tracks = pendingTrack ? [track, Track(2, audio, "pending")] : [track];
            var book = new RecitationBookPack(1, Hash("pack"u8.ToArray()), 4,
                pendingTrack ? [1, 2] : [1]);
            var catalog = new RecitationExtensionCatalog(1, new RecitationPackage(1, tracks), [book]);
            Storage.PackageFiles[RecitationExtensionCatalog.FileName] =
                System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(catalog,
                    RecitationJsonContext.Default.RecitationExtensionCatalog);
            Service = new RecitationService(Storage.FileSystem.Object, new Mock<IPadDeliveryService>().Object);
            var recordingsDir = Path.Join(Storage.Root, "extensions", "recitation");
            Directory.CreateDirectory(recordingsDir);
            foreach (var installed in tracks)
            {
                File.WriteAllBytes(Path.Join(recordingsDir, installed.PlaybackFileName), audio);
            }
            var ownership = new PlaybackAudioOwnership(Platform, TimeSpan.Zero);
            Engine = new ReaderRecitationEngine(
                Service, Preferences, ownership, new object(), Surface,
                () => { DecoderFactoryCalls++; return Decoder; },
                (_, tick) => { TickerFactoryCalls++; Ticker.TickAction = tick; return Ticker; },
                (title, message, _) => { Alerts.Add((title, message)); return PresentAlertAsync(); });
        }

        public async ValueTask DisposeAsync() => await Storage.DisposeAsync();
    }

    /// <summary>Bounded wait for fire-and-forget engine continuations (MediaEnded chaining).</summary>
    private static async Task WaitForAsync(Func<bool> condition)
    {
        for (var i = 0; i < 200 && !condition(); i++)
        {
            await Task.Delay(10, TestContext.Current.CancellationToken);
        }
    }

    private static object? EngineField(ReaderRecitationEngine engine, string name) =>
        typeof(ReaderRecitationEngine).GetField(name,
            System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.GetValue(engine);

    private static void SetEngineField(ReaderRecitationEngine engine, string name, object? value) =>
        typeof(ReaderRecitationEngine).GetField(name,
            System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.SetValue(engine, value);

    private static object? InvokeEngine(ReaderRecitationEngine engine, string name, params object[] args) =>
        typeof(ReaderRecitationEngine).GetMethod(name,
            System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.Invoke(engine, args);

    private static RecitationSegment SegmentFor(int perekId = 1,
        IReadOnlyList<(double Start, double End)>? ranges = null) =>
        new(perekId, Canonical(), null, null, ranges);

    /// <summary>A clip with explicit intervals always goes through the decoder.</summary>
    private static RecitationSegment ClipFor(int perekId = 1) =>
        new(perekId, Canonical(), null, null, [(100, 800)]);

    private static async Task<Rig> StartedRig()
    {
        var rig = new Rig(new InMemoryPreferencesStorage());
        await rig.Service.UpdateAsync(TestContext.Current.CancellationToken);
        rig.Engine.Available.Should().BeTrue();
        rig.Service.HasAudio(1).Should().BeTrue();
        return rig;
    }

    [Fact]
    public async Task PlayClipAsync_PreparesSource_AndPlaysAfterOpened()
    {
        await using var rig = await StartedRig();

        // The default pause preference keeps the original recording's spacing,
        // so the unbounded chapter plays the source file itself — no decoder.
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Decoder.ClipCalls.Should().Be(0);
        rig.Surface.SourcePathValue.Should().NotBeNull();
        rig.Surface.PlayCount.Should().Be(0);

        rig.Surface.RaiseOpened();

        rig.Surface.PlayCount.Should().Be(1);
        rig.Engine.Cursor.PlayingKey.Should().Be("chapter:1");
        rig.Engine.Busy.Should().BeFalse();
    }

    [Fact]
    public async Task PlayPlanAsync_MediaEnded_ChainsNextSegment()
    {
        await using var rig = await StartedRig();
        var segments = new[] { ClipFor(), SegmentFor(ranges: [(900, 1800)]) };

        await rig.Engine.PlayPlanAsync("unit:1", continuous: true, segments);
        rig.Surface.RaiseOpened();
        rig.Surface.RaiseEnded();

        // The engine dequeues the second segment and hands its prefetched clip
        // to the player — the chain is fire-and-forget, so open lands a tick
        // after MediaEnded.
        await WaitForAsync(() => rig.Decoder.ClipCalls >= 2 || rig.Alerts.Count > 0);
        rig.Decoder.ClipCalls.Should().Be(2);
        rig.Engine.Cursor.PlayingKey.Should().Be("unit:1");
    }

    [Fact]
    public async Task MediaOpened_PrefetchesTheQueuedSuccessorBeforeCurrentEnds()
    {
        await using var rig = await StartedRig();
        var segments = new[] { ClipFor(), SegmentFor(ranges: [(900, 1800)]) };
        await rig.Engine.PlayPlanAsync("unit:1", continuous: true, segments);
        rig.Decoder.ClipCalls.Should().Be(1);
        rig.Decoder.ClipGate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        rig.Surface.RaiseOpened();
        await WaitForAsync(() => rig.Decoder.ClipCalls >= 2);

        rig.Decoder.ClipCalls.Should().Be(2,
            "the successor decode overlaps the current clip instead of starting at MediaEnded");
        rig.Decoder.ClipGate.TrySetResult();
    }

    [Fact]
    public async Task StopPlayback_CancelsAnInFlightQueuedPrefetchQuietly()
    {
        await using var rig = await StartedRig();
        var segments = new[] { ClipFor(), SegmentFor(ranges: [(900, 1800)]) };
        await rig.Engine.PlayPlanAsync("unit:1", continuous: true, segments);
        rig.Decoder.GatedClipCall = 2;
        rig.Decoder.ClipGate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        rig.Surface.RaiseOpened();
        await WaitForAsync(() => rig.Decoder.ClipCalls >= 2);

        rig.Engine.StopPlayback();
        rig.Decoder.ClipGate.SetResult();
        await WaitForAsync(() => EngineField(rig.Engine, "_prefetchRequest") == null);

        rig.Alerts.Should().BeEmpty("prefetch cancellation is an invalidation, not a playback failure");
        rig.Decoder.ClipCalls.Should().Be(2, "the canceled successor is not decoded again");
        EngineField(rig.Engine, "_prefetchRestartPending").Should().Be(false);
    }

    [Fact]
    public async Task PrefetchFailure_IsRetriedByTheRealPlaybackPathQuietly()
    {
        await using var rig = await StartedRig();
        var segments = new[] { ClipFor(), SegmentFor(ranges: [(900, 1800)]) };
        await rig.Engine.PlayPlanAsync("unit:1", continuous: true, segments);
        rig.Decoder.GatedClipCall = 2;
        rig.Decoder.ClipGate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        rig.Surface.RaiseOpened();
        await WaitForAsync(() => rig.Decoder.ClipCalls >= 2);

        rig.Decoder.ClipException = new InvalidOperationException("prefetch failed");
        rig.Decoder.ClipGate.SetResult();
        await WaitForAsync(() => EngineField(rig.Engine, "_prefetchRequest") == null);

        rig.Alerts.Should().BeEmpty("speculative prefetch failure is retried by the real playback path");
        rig.Decoder.ClipCalls.Should().Be(2);
    }

    [Fact]
    public async Task PrefetchCompletion_AfterQueueAdvanced_ChainsTheNewHead()
    {
        await using var rig = await StartedRig();
        var stale = ClipFor();
        var next = SegmentFor(ranges: [(900, 1800)]);
        rig.Engine.Cursor.Begin("unit:1", continuous: true);
        var queue = (Queue<RecitationSegment>)EngineField(rig.Engine, "_queue")!;
        queue.Enqueue(next);
        using var request = new CancellationTokenSource();
        SetEngineField(rig.Engine, "_prefetchRequest", request);
        SetEngineField(rig.Engine, "_prefetchSegment", stale);

        // Reproduce the narrow production race deterministically: the player
        // advanced while the speculative decode was still unwinding.
        InvokeEngine(rig.Engine, "StartQueuedSegmentPrefetch");

        EngineField(rig.Engine, "_prefetchRestartPending").Should().Be(true);
        rig.Decoder.ClipCalls.Should().Be(0, "the in-flight prefetch is never duplicated");

        var completion = (Task)InvokeEngine(rig.Engine, "PrefetchQueuedSegmentAsync", stale, request)!;
        await completion;
        await WaitForAsync(() => rig.Decoder.ClipCalls >= 2);

        rig.Decoder.ClipCalls.Should().Be(2, "completion chains the queued head that appeared mid-flight");
        EngineField(rig.Engine, "_prefetchRestartPending").Should().Be(false);
    }

    [Fact]
    public async Task MediaEnded_LastSegment_EndsPlaybackAndClearsKey()
    {
        await using var rig = await StartedRig();

        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();
        rig.Surface.RaiseEnded();

        rig.Engine.Cursor.PlayingKey.Should().BeNull();
    }

    [Fact]
    public async Task StopPlayback_ClearsSourceAndCursor()
    {
        await using var rig = await StartedRig();

        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();
        rig.Engine.StopPlayback();

        rig.Surface.SourcePathValue.Should().BeNull();
        rig.Engine.Cursor.PlayingKey.Should().BeNull();
    }

    [Fact]
    public async Task WordPreview_IsNotBarIssued_ToggleDoesNothing()
    {
        await using var rig = await StartedRig();
        var word = rig.Service.GetTrack(1)!.Words[0];

        await rig.Engine.PlayClipAsync($"word:1:{word.Pasuk}:{word.Segment}", continuous: false,
            new RecitationSegment(1, Canonical(), word.StartMs, word.EndMs, null),
            resumeFromMs: word.StartMs);
        rig.Surface.RaiseOpened();

        rig.Engine.Cursor.BarIssued.Should().BeFalse();
        rig.Engine.ToggleBarPlayback().Should().BeFalse();
        rig.Surface.PauseCount.Should().Be(0);
        // ...but the tapped word still bookmarked the resume point.
        rig.Engine.Cursor.ResumePosition.Should().Be((1, word.StartMs!.Value));
    }

    [Fact]
    public async Task ContinuousPlay_ResumesAtTappedWordPosition()
    {
        await using var rig = await StartedRig();
        var word = rig.Service.GetTrack(1)!.Words[1]; // "אור" at 900-1800

        await rig.Engine.PlayClipAsync($"word:1:{word.Pasuk}:{word.Segment}", continuous: false,
            new RecitationSegment(1, Canonical(), word.StartMs, word.EndMs, null),
            resumeFromMs: word.StartMs);
        rig.Surface.RaiseOpened();

        // The bar's Play now starts continuous playback at the bookmark.
        await rig.Engine.PlayPlanAsync("chapter:1", continuous: true, [SegmentFor()]);
        rig.Surface.RaiseOpened();

        // The timeline maps source 900ms into the clip's verse-pause layout.
        rig.Surface.LastSeek.Should().NotBeNull();
        rig.Surface.PlayCount.Should().Be(2);
    }

    [Fact]
    public async Task PreferencesChanged_WhenDisabled_StopsPlaybackAndReleasesDecoder()
    {
        await using var rig = await StartedRig();
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();

        rig.Preferences.QriynotEnabled = false;
        rig.Engine.PreferencesChanged();

        rig.Engine.Cursor.PlayingKey.Should().BeNull();
        rig.Decoder.Releases.Should().Be(1);
    }

    [Fact]
    public async Task MediaFailed_StopAndAlert()
    {
        await using var rig = await StartedRig();
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();

        rig.Surface.RaiseFailed();

        rig.Engine.Cursor.PlayingKey.Should().BeNull();
        rig.Alerts.Should().ContainSingle();
    }

    [Fact]
    public async Task PlayingState_ActivatesTheSharedAudioLease()
    {
        await using var rig = await StartedRig();
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();

        rig.Surface.RaiseState(RecitationPlaybackState.Playing);
        rig.Platform.Activations.Should().BeGreaterThan(0);
        rig.Ticker.Starts.Should().BeGreaterThan(0); // highlight ticker while playing

        rig.Surface.RaiseState(RecitationPlaybackState.Paused);
        // The lease releases after the quiet delay — with a zero delay it deactivates once the task runs.
        await Task.Delay(50, TestContext.Current.CancellationToken);
        rig.Platform.Deactivations.Should().BeGreaterThan(0);
    }

    [Fact]
    public async Task InitializeAsync_LoadsCatalogAndRaisesChanged()
    {
        await using var rig = new Rig(new InMemoryPreferencesStorage());
        var changed = 0;
        rig.Engine.Changed += (_, _) => changed++;

        await rig.Engine.InitializeAsync();

        rig.Engine.Available.Should().BeTrue();
        changed.Should().BeGreaterThan(0);
    }

    [Fact]
    public async Task InitializeAsync_MissingCatalog_LeavesAvailabilityOff()
    {
        await using var rig = new Rig(new InMemoryPreferencesStorage());
        // No packaged catalog — init is best-effort and simply stays off.
        rig.Storage.PackageFiles.Clear();

        await rig.Engine.InitializeAsync();

        rig.Engine.Available.Should().BeFalse();
    }

    [Fact]
    public async Task StateProperties_ReflectSurfaceAndTimeline()
    {
        await using var rig = await StartedRig();

        rig.Surface.Exists = false;
        rig.Engine.PlayerState.Should().BeNull("no platform player yet");
        rig.Engine.TimelinePerekId.Should().Be(0, "no clip loaded");

        rig.Surface.Exists = true;
        rig.Engine.PlayerState.Should().Be(RecitationPlaybackState.Stopped);

        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Engine.TimelinePerekId.Should().Be(1);
    }

    [Fact]
    public async Task PlayPlanAsync_EmptyOrUnavailable_IsNoOp()
    {
        await using var rig = await StartedRig();

        await rig.Engine.PlayPlanAsync("unit:1", continuous: true, []);
        rig.Surface.SourcePathValue.Should().BeNull();
        rig.Engine.Cursor.PlayingKey.Should().BeNull();
    }

    [Fact]
    public async Task PlayPlanAsync_WhenUnavailable_IsNoOp()
    {
        await using var rig = new Rig(new InMemoryPreferencesStorage());

        await rig.Engine.PlayPlanAsync("unit:1", continuous: true, [ClipFor()]);

        rig.Surface.SourcePathValue.Should().BeNull();
        rig.Engine.Cursor.PlayingKey.Should().BeNull();
    }

    [Fact]
    public async Task PlayClipAsync_WhenUnavailable_DoesNotPrepare()
    {
        await using var rig = new Rig(new InMemoryPreferencesStorage());

        await rig.Engine.PlayClipAsync("pasuk:1:1", continuous: true, ClipFor());

        rig.Decoder.ClipCalls.Should().Be(0);
        rig.Surface.SourcePathValue.Should().BeNull();
    }

    [Fact]
    public async Task PlayClipAsync_SameKeyWhilePlaying_TogglesPauseAndResume()
    {
        await using var rig = await StartedRig();
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();

        // The same key while playing pauses instead of re-preparing the clip.
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.PauseCount.Should().Be(1);

        // While paused it resumes on the existing source.
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.PlayCount.Should().Be(2);
    }

    [Fact]
    public async Task ToggleBarPlayback_TogglesOnlyBarIssuedLivePlayback()
    {
        await using var rig = await StartedRig();
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();

        rig.Engine.ToggleBarPlayback().Should().BeTrue();
        rig.Surface.PauseCount.Should().Be(1);

        rig.Engine.ToggleBarPlayback().Should().BeTrue();
        rig.Surface.PlayCount.Should().Be(2);

        // A quiet state is not bar-toggleable.
        rig.Surface.CurrentState = RecitationPlaybackState.Stopped;
        rig.Engine.ToggleBarPlayback().Should().BeFalse();

        // Neither is a player that does not exist yet.
        rig.Surface.Exists = false;
        rig.Engine.ToggleBarPlayback().Should().BeFalse();
    }

    [Fact]
    public async Task ResumePlayback_WithoutPlayer_IsNoOp()
    {
        await using var rig = new Rig(new InMemoryPreferencesStorage());
        rig.Surface.Exists = false;

        rig.Engine.ResumePlayback();

        rig.Surface.PlayCount.Should().Be(0);
    }

    [Fact]
    public async Task StopPlayback_WithoutSource_StillClearsState()
    {
        await using var rig = await StartedRig();

        rig.Engine.StopPlayback();

        rig.Surface.StopCount.Should().Be(0, "no source was loaded to stop");
        rig.Engine.Cursor.PlayingKey.Should().BeNull();
    }

    [Fact]
    public async Task ResetSession_ClearsBookmarkAndDecoderSource_AndReusesDecoder()
    {
        await using var rig = await StartedRig();
        var word = rig.Service.GetTrack(1)!.Words[1];
        await rig.Engine.PlayClipAsync($"word:1:{word.Pasuk}:{word.Segment}", continuous: false,
            new RecitationSegment(1, Canonical(), word.StartMs, word.EndMs, null),
            resumeFromMs: word.StartMs);
        rig.Surface.RaiseOpened();

        var firstSource = rig.Surface.SourcePathValue;
        rig.Engine.ResetSession();

        rig.Engine.Cursor.PlayingKey.Should().BeNull();
        rig.Engine.Cursor.ResumePosition.Should().BeNull();
        rig.Decoder.Releases.Should().Be(1);

        await rig.Engine.PlayClipAsync("pasuk:1:1", continuous: false, ClipFor());
        rig.Surface.RaiseOpened();

        rig.Surface.SourcePathValue.Should().NotBe(firstSource);
        File.Exists(firstSource).Should().BeTrue("the native player may still be releasing the previous clip");
        rig.DecoderFactoryCalls.Should().Be(1);
        rig.Decoder.ClipCalls.Should().Be(2);
        rig.Surface.PlayCount.Should().Be(2);
    }

    [Fact]
    public async Task ChapterPlay_WithVersePause_ClipsPerPasukAndMapsTimeline()
    {
        var prefs = new InMemoryPreferencesStorage();
        prefs.Set("recitationVersePauseMs", 500.0);
        await using var rig = new Rig(prefs);
        await rig.Service.UpdateAsync(TestContext.Current.CancellationToken);

        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();

        // Verse-pause playback cuts per-pasuk ranges through the decoder.
        rig.Decoder.ClipCalls.Should().Be(1);
        rig.Engine.TimelinePerekId.Should().Be(1);
        rig.Surface.PlayCount.Should().Be(1);
    }

    [Fact]
    public async Task ChapterPlay_WithVersePause_FiresWordChangedAtWordPosition()
    {
        var prefs = new InMemoryPreferencesStorage();
        prefs.Set("recitationVersePauseMs", 500.0);
        await using var rig = new Rig(prefs);
        await rig.Service.UpdateAsync(TestContext.Current.CancellationToken);
        var words = new List<RecitationWord?>();
        rig.Engine.WordChanged += (_, word) => words.Add(word);

        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();
        rig.Surface.RaiseState(RecitationPlaybackState.Playing);

        // The first pasuk range is joined by the 500ms pause: word 2 plays at clip 1600.
        rig.Surface.Position = TimeSpan.FromMilliseconds(1600);
        rig.Ticker.Tick();

        var expected = rig.Service.GetTrack(1)!.Words[1];
        rig.Engine.HighlightedWord.Should().Be(expected);
        words.Should().Contain(expected);
        rig.Surface.Refreshes.Should().BeGreaterThan(0);
    }

    [Fact]
    public async Task UpdateHighlight_WhileNotPlaying_KeepsLastWord()
    {
        await using var rig = await StartedRig();
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();
        rig.Surface.RaiseState(RecitationPlaybackState.Playing);

        rig.Surface.Position = TimeSpan.FromMilliseconds(500);
        rig.Ticker.Tick();
        var word = rig.Engine.HighlightedWord;
        word.Should().NotBeNull();

        rig.Surface.CurrentState = RecitationPlaybackState.Paused;
        rig.Ticker.Tick();

        rig.Engine.HighlightedWord.Should().BeSameAs(word,
            "a paused tick must not clear the last highlighted word");
    }

    [Fact]
    public async Task StateChanged_QuietWithoutKey_ClearsHighlight()
    {
        await using var rig = await StartedRig();
        rig.Surface.RaiseState(RecitationPlaybackState.Stopped);

        rig.Engine.HighlightedWord.Should().BeNull();
        rig.Ticker.Starts.Should().Be(0);
    }

    [Fact]
    public async Task MediaOpened_WithoutPendingPlay_IsIgnored()
    {
        await using var rig = await StartedRig();

        rig.Surface.RaiseOpened();

        rig.Surface.PlayCount.Should().Be(0);
    }

    [Fact]
    public async Task MediaOpened_WhileUnavailable_IsIgnored()
    {
        await using var rig = await StartedRig();
        rig.Decoder.ClipGate = new TaskCompletionSource();
        var play = rig.Engine.PlayClipAsync("pasuk:1:1", continuous: true, ClipFor());
        rig.Decoder.ClipGate.SetResult();
        await play;
        rig.Preferences.QriynotEnabled = false;

        rig.Surface.RaiseOpened();

        rig.Surface.PlayCount.Should().Be(0);
    }

    [Fact]
    public async Task MediaOpened_SeekFailure_StillPlaysFromStart()
    {
        await using var rig = await StartedRig();
        var word = rig.Service.GetTrack(1)!.Words[1];
        await rig.Engine.PlayClipAsync($"word:1:{word.Pasuk}:{word.Segment}", continuous: false,
            new RecitationSegment(1, Canonical(), word.StartMs, word.EndMs, null),
            resumeFromMs: word.StartMs);
        rig.Surface.RaiseOpened();
        rig.Surface.SeekException = new InvalidOperationException("cannot seek");

        // The tapped word bookmarked a resume point; the platform cannot seek.
        await rig.Engine.PlayPlanAsync("chapter:1", continuous: true, [SegmentFor()]);
        rig.Surface.RaiseOpened();

        rig.Surface.PlayCount.Should().Be(2, "a failed seek still plays the clip from its start");
    }

    [Fact]
    public async Task MediaOpened_StopDuringPendingSeek_DoesNotReviveSource()
    {
        await using var rig = await StartedRig();
        var word = rig.Service.GetTrack(1)!.Words[1];
        await rig.Engine.PlayClipAsync($"word:1:{word.Pasuk}:{word.Segment}", continuous: false,
            new RecitationSegment(1, Canonical(), word.StartMs, word.EndMs, null),
            resumeFromMs: word.StartMs);
        rig.Surface.RaiseOpened();
        await rig.Engine.PlayPlanAsync("chapter:1", continuous: true, [SegmentFor()]);

        rig.Surface.SeekGate = new TaskCompletionSource();
        rig.Surface.RaiseOpened();
        rig.Engine.StopPlayback();
        rig.Surface.SeekGate.SetResult();

        await WaitForAsync(() => rig.Surface.LastSeek != null);
        await Task.Delay(50, TestContext.Current.CancellationToken);
        rig.Surface.PlayCount.Should().Be(1, "a stopped seek must not revive the old source");
        rig.Engine.Cursor.PlayingKey.Should().BeNull();
    }

    [Fact]
    public async Task CursorStoppedMidDecode_PrepareDoesNotLoadSource()
    {
        await using var rig = await StartedRig();
        rig.Decoder.ClipGate = new TaskCompletionSource();
        rig.Decoder.HonorCancellation = false;

        var play = rig.Engine.PlayClipAsync("pasuk:1:1", continuous: true, ClipFor());
        // The cursor drops while the decode is parked — the finished clip loads nothing.
        rig.Engine.Cursor.Stop();
        rig.Decoder.ClipGate.SetResult();
        await play;

        rig.Surface.SourcePathValue.Should().BeNull();
        rig.Surface.PlayCount.Should().Be(0);
    }

    [Fact]
    public async Task StopPlaybackMidDecode_SwallowsCancellationQuietly()
    {
        await using var rig = await StartedRig();
        rig.Decoder.ClipGate = new TaskCompletionSource();

        var play = rig.Engine.PlayClipAsync("pasuk:1:1", continuous: true, ClipFor());
        rig.Engine.StopPlayback();
        rig.Decoder.ClipGate.SetResult();
        await play;

        rig.Alerts.Should().BeEmpty("a canceled prepare is not a playback failure");
        rig.Surface.SourcePathValue.Should().BeNull();
    }

    [Fact]
    public async Task PrepareFailure_ShowsAlertAndReleasesAudio()
    {
        await using var rig = await StartedRig();
        rig.Decoder.ClipException = new InvalidOperationException("decode failed");

        await rig.Engine.PlayClipAsync("pasuk:1:1", continuous: true, ClipFor());

        rig.Alerts.Should().ContainSingle();
        rig.Engine.Busy.Should().BeFalse();
        rig.Surface.SourcePathValue.Should().BeNull();
    }

    [Fact]
    public async Task OverlappingRecitationFailures_ShowOnlyOneAlertAcrossReaders()
    {
        await using var first = await StartedRig();
        await using var second = await StartedRig();
        first.Decoder.ClipException = new InvalidOperationException("decode failed");
        var shown = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var dismissed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        first.PresentAlertAsync = () =>
        {
            shown.SetResult();
            return dismissed.Task;
        };

        var firstPlayback = first.Engine.PlayClipAsync("pasuk:1:1", continuous: false, ClipFor());
        try
        {
            (await Task.WhenAny(shown.Task, firstPlayback)).Should().Be(shown.Task);
            await second.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
            second.Surface.RaiseFailed();
            second.Alerts.Should().BeEmpty();
            second.Engine.Cursor.PlayingKey.Should().BeNull();
        }
        finally
        {
            dismissed.SetResult();
            await firstPlayback;
        }

        first.Alerts.Should().ContainSingle();
        await second.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        second.Surface.RaiseFailed();
        second.Alerts.Should().ContainSingle();
    }

    [Fact]
    public async Task FailedDialogPresentation_AllowsLaterRecitationError()
    {
        var show = () => RecitationErrorDialog.ShowAsync(
            () => Task.FromException(new InvalidOperationException("presentation failed")));

        await show.Should().ThrowAsync<InvalidOperationException>();
        var shown = false;
        await RecitationErrorDialog.ShowAsync(() =>
        {
            shown = true;
            return Task.CompletedTask;
        });

        shown.Should().BeTrue();
    }

    [Fact]
    public async Task MediaFailed_WithoutPlayingKey_IsIgnored()
    {
        await using var rig = await StartedRig();

        rig.Surface.RaiseFailed();

        rig.Alerts.Should().BeEmpty();
    }

    [Fact]
    public async Task PreferencesChanged_WhenAvailable_UpdatesLivePlayerSettings()
    {
        await using var rig = await StartedRig();
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();

        rig.Preferences.RecitationVolume = 0.4;
        rig.Preferences.RecitationSpeed = 1.5;
        rig.Engine.PreferencesChanged();

        rig.Surface.Volume.Should().Be(0.4);
        rig.Surface.Speed.Should().Be(1.5);
    }

    [Fact]
    public async Task PreferencesChanged_WithoutPlayer_SkipsLiveSettings()
    {
        await using var rig = new Rig(new InMemoryPreferencesStorage());
        rig.Surface.Exists = false;
        rig.Surface.Volume = 0.7;

        rig.Engine.PreferencesChanged();

        rig.Surface.Volume.Should().Be(0.7, "no live player means nothing to push the preference onto");
    }

    [Fact]
    public async Task CurrentSegment_TracksTheLoadedClip_AndClearsOnStop()
    {
        await using var rig = await StartedRig();
        var segment = SegmentFor();

        rig.Engine.CurrentSegment.Should().BeNull("nothing is loaded before playback");

        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, segment);
        rig.Surface.RaiseOpened();

        // The page reads the loaded clip's section/range identity to map the
        // highlight onto the playing occurrence.
        rig.Engine.CurrentSegment.Should().BeSameAs(segment);

        rig.Engine.StopPlayback();

        rig.Engine.CurrentSegment.Should().BeNull();
    }

    [Fact]
    public async Task PlayClipAsync_SameKey_WhenPlayerGone_RepreparesInsteadOfToggling()
    {
        await using var rig = await StartedRig();
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();
        rig.Surface.SetSourcePath(null);
        rig.Surface.Exists = false;

        // The player vanished but the key is still the same — the engine must
        // re-prepare rather than toggle a dead pause state.
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());

        rig.Surface.PauseCount.Should().Be(0);
        rig.Surface.SourcePathValue.Should().NotBeNull();
    }

    [Fact]
    public async Task PlayClipAsync_SameKey_WhenPlayerStopped_RepreparesInsteadOfToggling()
    {
        await using var rig = await StartedRig();
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();
        rig.Surface.CurrentState = RecitationPlaybackState.Stopped;

        // The player exists but sits in a quiet state — the same key must
        // re-prepare, not toggle a dead pause.
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());

        rig.Surface.PauseCount.Should().Be(0);
        rig.Surface.SourcePathValue.Should().NotBeNull();
    }

    [Fact]
    public async Task ResetSession_WithoutPlayback_CompletesQuietly()
    {
        await using var rig = await StartedRig();

        // No clip ever ran, so no audio lease was ever materialized.
        var act = () => rig.Engine.ResetSession();

        act.Should().NotThrow();
        rig.Platform.Activations.Should().Be(0);
    }

    [Fact]
    public async Task ChapterPlay_WithoutTrack_AlertsWithoutSource()
    {
        await using var rig = await StartedRig();

        await rig.Engine.PlayClipAsync("chapter:2", continuous: true, SegmentFor(perekId: 2));

        rig.Alerts.Should().ContainSingle("a missing recording must surface the playback-failure alert");
        rig.Surface.SourcePathValue.Should().BeNull();
        rig.Engine.Cursor.PlayingKey.Should().BeNull();
    }

    [Fact]
    public async Task ChapterPlay_WithVersePause_WithoutTrack_AlertsWithoutSource()
    {
        var prefs = new InMemoryPreferencesStorage();
        prefs.Set("recitationVersePauseMs", 500.0);
        await using var rig = new Rig(prefs);
        await rig.Service.UpdateAsync(TestContext.Current.CancellationToken);

        // With the verse-pause preference on, the range lookup reaches the
        // track check even for a perek with no recording at all.
        await rig.Engine.PlayClipAsync("chapter:2", continuous: true, SegmentFor(perekId: 2));

        rig.Alerts.Should().ContainSingle();
        rig.Surface.SourcePathValue.Should().BeNull();
    }

    [Fact]
    public async Task PasukPlay_MultiRange_WithVersePause_ScalesPauseIntoClip()
    {
        var prefs = new InMemoryPreferencesStorage();
        prefs.Set("recitationVersePauseMs", 500.0);
        await using var rig = new Rig(prefs);
        await rig.Service.UpdateAsync(TestContext.Current.CancellationToken);

        await rig.Engine.PlayClipAsync("pasuk:1:1-2", continuous: true,
            SegmentFor(ranges: [(100, 800), (900, 1800)]));
        rig.Surface.RaiseOpened();

        // Multiple approved intervals plus a verse pause decode a composite
        // clip whose timeline carries the pause-scaled layout.
        rig.Decoder.ClipCalls.Should().Be(1);
        rig.Surface.PlayCount.Should().Be(1);
        rig.Engine.TimelinePerekId.Should().Be(1);
    }

    [Fact]
    public async Task PrepareFinishes_WhenAvailabilityLost_LoadsNothing()
    {
        await using var rig = await StartedRig();
        rig.Decoder.ClipGate = new TaskCompletionSource();
        rig.Decoder.HonorCancellation = false;

        var play = rig.Engine.PlayClipAsync("pasuk:1:1", continuous: true, ClipFor());
        // The recitation flag drops while the decode is parked — the finished
        // clip must not load a source.
        rig.Preferences.QriynotEnabled = false;
        rig.Decoder.ClipGate.SetResult();
        await play;

        rig.Surface.SourcePathValue.Should().BeNull();
        rig.Surface.PlayCount.Should().Be(0);
    }

    [Fact]
    public async Task ChapterPlay_UnreadyTrack_PlaysRawFileWithoutTimeline()
    {
        await using var rig = new Rig(new InMemoryPreferencesStorage(), status: "pending");
        await rig.Service.UpdateAsync(TestContext.Current.CancellationToken);

        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();

        // An unapproved alignment still plays the chapter file — just with no
        // word timeline, so the playing state never arms the highlight ticker.
        rig.Decoder.ClipCalls.Should().Be(0);
        rig.Surface.PlayCount.Should().Be(1);
        rig.Surface.RaiseState(RecitationPlaybackState.Playing);
        rig.TickerFactoryCalls.Should().Be(0, "no timeline means no highlight ticker");
    }

    [Fact]
    public async Task Tick_WithUnreadyTrackTimeline_KeepsHighlightEmpty()
    {
        await using var rig = new Rig(new InMemoryPreferencesStorage(), pendingTrack: true);
        await rig.Service.UpdateAsync(TestContext.Current.CancellationToken);

        // Arm the ticker callback through a ready clip, then load the pending
        // perek whose timeline is null.
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();
        rig.Surface.RaiseState(RecitationPlaybackState.Playing);
        rig.TickerFactoryCalls.Should().Be(1);

        await rig.Engine.PlayClipAsync("chapter:2", continuous: true, SegmentFor(perekId: 2));
        rig.Surface.RaiseOpened();
        rig.Engine.TimelinePerekId.Should().Be(2);
        rig.Surface.RaiseState(RecitationPlaybackState.Playing);

        // A stale tick while a timeline-less clip plays must not throw or
        // resurrect a word.
        rig.Ticker.Tick();

        rig.Engine.HighlightedWord.Should().BeNull();
        rig.Surface.Refreshes.Should().BeGreaterThan(0);
    }

    [Theory]
    [InlineData(RecitationPlaybackState.None, false)]
    [InlineData(RecitationPlaybackState.Stopped, false)]
    [InlineData(RecitationPlaybackState.Failed, false)]
    [InlineData(RecitationPlaybackState.Paused, true)]
    public async Task StateChanged_QuietVariants_UpdateHighlightAndIdleLease(
        RecitationPlaybackState state, bool retainsHighlight)
    {
        await using var rig = await StartedRig();
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();
        rig.Surface.RaiseState(RecitationPlaybackState.Playing);
        rig.Surface.Position = TimeSpan.FromMilliseconds(500);
        rig.Ticker.Tick();
        var word = rig.Engine.HighlightedWord;
        word.Should().NotBeNull("each transition must start with a visible playing word");
        var stops = rig.Ticker.Stops;
        var idles = rig.Platform.Deactivations;

        rig.Surface.RaiseState(state);

        if (retainsHighlight)
        {
            rig.Engine.HighlightedWord.Should().BeSameAs(word, "pause preserves the resume position");
        }
        else
        {
            rig.Engine.HighlightedWord.Should().BeNull();
        }

        rig.Ticker.Stops.Should().BeGreaterThan(stops);
        await WaitForAsync(() => rig.Platform.Deactivations > idles);
        rig.Platform.Deactivations.Should().BeGreaterThan(idles);
    }

    [Fact]
    public async Task StateChanged_PlayingAgain_ReusesTheSameTicker()
    {
        await using var rig = await StartedRig();
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();

        rig.Surface.RaiseState(RecitationPlaybackState.Playing);
        rig.Surface.RaiseState(RecitationPlaybackState.Paused);
        rig.Surface.RaiseState(RecitationPlaybackState.Playing);

        rig.TickerFactoryCalls.Should().Be(1, "the ticker instance is created once and reused");
        rig.Ticker.Starts.Should().Be(2);
        rig.Ticker.Stops.Should().Be(2);
    }

    [Fact]
    public async Task MediaEnded_WhileTickerRuns_StopsIt()
    {
        await using var rig = await StartedRig();
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();
        rig.Surface.RaiseState(RecitationPlaybackState.Playing);

        rig.Surface.RaiseEnded();

        rig.Ticker.Stops.Should().BeGreaterThan(0, "clearing the highlight stops the ticker");
    }

    [Fact]
    public async Task UpdateHighlight_WithoutSubscriber_StillTracksWord()
    {
        var prefs = new InMemoryPreferencesStorage();
        prefs.Set("recitationVersePauseMs", 500.0);
        await using var rig = new Rig(prefs);
        await rig.Service.UpdateAsync(TestContext.Current.CancellationToken);

        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();
        rig.Surface.RaiseState(RecitationPlaybackState.Playing);
        rig.Surface.Position = TimeSpan.FromMilliseconds(500);
        rig.Ticker.Tick();

        // No WordChanged subscriber — the property still tracks the word.
        rig.Engine.HighlightedWord.Should().NotBeNull();
    }

    [Fact]
    public async Task UpdateHighlight_WithoutPlayingKeyOrPlayer_ReturnsEarly()
    {
        await using var rig = await StartedRig();
        await rig.Engine.PlayClipAsync("chapter:1", continuous: true, SegmentFor());
        rig.Surface.RaiseOpened();
        rig.Surface.RaiseState(RecitationPlaybackState.Playing);
        var refreshes = rig.Surface.Refreshes;

        // The platform player vanished mid-play.
        rig.Surface.Exists = false;
        rig.Ticker.Tick();
        rig.Surface.Refreshes.Should().Be(refreshes, "no player means nothing to refresh");

        // The clip ended — a stale tick must not reach the player either.
        rig.Surface.Exists = true;
        rig.Engine.StopPlayback();
        rig.Ticker.Tick();
        rig.Surface.Refreshes.Should().Be(refreshes, "no playing key means nothing to refresh");
        rig.Engine.HighlightedWord.Should().BeNull();
    }

    [Fact]
    public async Task StateChanged_QuietState_WithoutPlayer_SkipsHighlightClear()
    {
        await using var rig = await StartedRig();
        rig.Surface.Exists = false;

        // A quiet state arriving before the platform player exists still has
        // nothing to clear — the highlight check is player-gated.
        var act = () => rig.Surface.RaiseState(RecitationPlaybackState.Stopped);

        act.Should().NotThrow();
        rig.Engine.HighlightedWord.Should().BeNull();
    }
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task SameKey_AfterPlayerDisappearsOrStops_PreparesANewSource(bool exists)
    {
        await using var rig = await StartedRig();
        await rig.Engine.PlayClipAsync("chapter:1", true, SegmentFor());
        rig.Surface.RaiseOpened();
        rig.Surface.Exists = exists;
        rig.Surface.CurrentState = RecitationPlaybackState.Stopped;

        await rig.Engine.PlayClipAsync("chapter:1", true, SegmentFor());

        rig.Surface.SourcePathValue.Should().NotBeNull();
        rig.Surface.PauseCount.Should().Be(0);
        rig.Surface.RaiseOpened();
        rig.Surface.PlayCount.Should().Be(2);
    }

    [Theory]
    [InlineData(RecitationPlaybackState.None)]
    [InlineData(RecitationPlaybackState.Opening)]
    [InlineData(RecitationPlaybackState.Buffering)]
    [InlineData(RecitationPlaybackState.Failed)]
    public async Task StateTransitions_StopHighlightTickerUntilPlaybackResumes(RecitationPlaybackState state)
    {
        await using var rig = await StartedRig();
        await rig.Engine.PlayClipAsync("chapter:1", true, SegmentFor());
        rig.Surface.RaiseOpened();
        rig.Surface.RaiseState(RecitationPlaybackState.Playing);
        rig.Surface.Position = TimeSpan.FromMilliseconds(500);
        rig.Ticker.Tick();
        rig.Engine.HighlightedWord.Should().NotBeNull();
        var stops = rig.Ticker.Stops;

        rig.Surface.RaiseState(state);

        rig.Ticker.Stops.Should().BeGreaterThan(stops);
        if (state is RecitationPlaybackState.None or RecitationPlaybackState.Failed)
        {
            rig.Engine.HighlightedWord.Should().BeNull();
        }
        rig.Surface.RaiseState(RecitationPlaybackState.Playing);
        rig.Engine.HighlightedWord.Should().NotBeNull();
    }

    [Fact]
    public async Task StaleHighlightTick_WithoutAPlayerOrActiveCursor_IsHarmless()
    {
        await using var rig = await StartedRig();
        await rig.Engine.PlayClipAsync("chapter:1", true, SegmentFor());
        rig.Surface.RaiseOpened();
        rig.Surface.RaiseState(RecitationPlaybackState.Playing);
        var refreshes = rig.Surface.Refreshes;
        rig.Surface.Exists = false;

        rig.Ticker.Tick();
        rig.Surface.RaiseState(RecitationPlaybackState.Playing);
        rig.Surface.Refreshes.Should().Be(refreshes);
        rig.Engine.ResetSession();
        rig.Ticker.Tick();
        rig.Engine.HighlightedWord.Should().BeNull();
        rig.Surface.Refreshes.Should().Be(refreshes);
    }

    [Fact]
    public async Task MediaEnded_BeforeAnyPlayback_DoesNotAcquireAudio()
    {
        await using var rig = await StartedRig();
        rig.Surface.RaiseEnded();
        rig.Engine.Cursor.PlayingKey.Should().BeNull();
        rig.Platform.Activations.Should().Be(0);
        rig.Alerts.Should().BeEmpty();
    }

    [Fact]
    public async Task DisabledDuringDecode_DropsPreparedAudioWithoutAlert()
    {
        await using var rig = await StartedRig();
        rig.Decoder.ClipGate = new TaskCompletionSource();
        var play = rig.Engine.PlayClipAsync("preview", false, ClipFor());
        await WaitForAsync(() => rig.Decoder.ClipCalls == 1);
        rig.Preferences.QriynotEnabled = false;
        rig.Decoder.ClipGate.SetResult();
        await play;
        rig.Surface.SourcePathValue.Should().BeNull();
        rig.Alerts.Should().BeEmpty();
    }

    [Fact]
    public async Task CancelledDecodeThatFailsLater_DoesNotShowAnObsoleteAlert()
    {
        await using var rig = await StartedRig();
        rig.Decoder.ClipGate = new TaskCompletionSource();
        rig.Decoder.ClipException = new InvalidOperationException("late decode failure");
        var play = rig.Engine.PlayClipAsync("preview", false, ClipFor());
        await WaitForAsync(() => rig.Decoder.ClipCalls == 1);
        rig.Engine.ResetSession();
        rig.Decoder.ClipGate.SetResult();
        await play;
        rig.Surface.SourcePathValue.Should().BeNull();
        rig.Alerts.Should().BeEmpty();
    }
}
