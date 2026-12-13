using BibleOnSite.Services;
using BibleOnSite.Tests.Support;
using Microsoft.Maui;
using Microsoft.Maui.Controls;

namespace BibleOnSite.Tests.Services;

public class MpegRecitationAudioDecoderTests
{
    [Fact]
    public async Task ScriptWithControlBytesUsesSafeTransportAndCanRetryInstallation()
    {
        var cancellationToken = TestContext.Current.CancellationToken;
        await using var storage = new TestStorage();
        var bridge = new DecoderBridge(storage) { DecoderInstalled = false };
        var script = "compressed\0wasm\u0085"u8.ToArray();
        storage.PackageFiles["recitation-mpeg.min.js"] = script;
        var audio = Path.Join(storage.Root, "recording.ogg");
        await File.WriteAllBytesAsync(audio, [1], cancellationToken);
        var instructions = new List<string>();
        bridge.Evaluating = scriptCall => instructions.Add(scriptCall);

        var play = () => bridge.Decoder.CreateChapterAsync(audio, cancellationToken);
        await play.Should().ThrowAsync<InvalidDataException>().WithMessage("Recording decoder could not be installed.");
        instructions.Should().Equal($"recitation.installDecoder(\"{Convert.ToBase64String(script)}\")");

        bridge.DecoderInstalled = true;
        (await play()).Should().Equal(42);
    }

    [Fact]
    public void PublicConstructorUsesTheCurrentFileSystem()
    {
        new MpegRecitationAudioDecoder(new WebView()).Should().NotBeNull();
    }

    [Fact]
    public async Task ReleaseAsyncResetsAnInitializedDecoder()
    {
        var cancellationToken = TestContext.Current.CancellationToken;
        await using var storage = new TestStorage();
        var bridge = new DecoderBridge(storage);
        var audio = Path.Join(storage.Root, "recording.ogg");
        await File.WriteAllBytesAsync(audio, [1], cancellationToken);
        var instructions = new List<string>();
        bridge.Evaluating = script => instructions.Add(script);

        (await bridge.Decoder.CreateChapterAsync(audio, cancellationToken)).Should().Equal(42);
        await bridge.Decoder.ReleaseAsync();

        instructions.Should().Contain("recitation.reset()");
    }

    [Fact]
    public async Task DecoderErrorFailsTheUploadInsteadOfReturningAudio()
    {
        var cancellationToken = TestContext.Current.CancellationToken;
        await using var storage = new TestStorage();
        var bridge = new DecoderBridge(storage) { Status = "error" };
        var audio = Path.Join(storage.Root, "recording.ogg");
        await File.WriteAllBytesAsync(audio, [1], cancellationToken);

        var play = () => bridge.Decoder.CreateChapterAsync(audio, cancellationToken);

        await play.Should().ThrowAsync<InvalidDataException>().WithMessage("Recording could not be decoded.");
    }

    [Fact]
    public async Task ReturningToPreviousRecordingAfterCanceledUploadDecodesItAgain()
    {
        var cancellationToken = TestContext.Current.CancellationToken;
        await using var storage = new TestStorage();
        var bridge = new DecoderBridge(storage);
        var first = Path.Join(storage.Root, "first.ogg");
        var second = Path.Join(storage.Root, "second.ogg");
        await File.WriteAllBytesAsync(first, [1], cancellationToken);
        await File.WriteAllBytesAsync(second, [2], cancellationToken);
        using var canceled = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        var uploads = 0;
        bridge.Evaluating = script =>
        {
            if (script == "recitation.begin()" && ++uploads == 2)
            {
                bridge.Status = "idle";
                canceled.Cancel();
            }
            if (script.StartsWith("recitation.finish(", StringComparison.Ordinal))
            {
                bridge.Status = "ready";
            }
        };

        (await bridge.Decoder.CreateChapterAsync(first, cancellationToken)).Should().Equal(42);
        var interrupted = () => bridge.Decoder.CreateChapterAsync(second, canceled.Token);
        await interrupted.Should().ThrowAsync<OperationCanceledException>();
        (await bridge.Decoder.CreateChapterAsync(first, cancellationToken)).Should().Equal(42);
        (await bridge.Decoder.CreateChapterAsync(first, cancellationToken)).Should().Equal(42);
        uploads.Should().Be(3);
    }

    [Fact]
    public async Task LateNotificationsStayInTheDecoderAndOnlyTheCurrentUploadCanComplete()
    {
        var cancellationToken = TestContext.Current.CancellationToken;
        await using var storage = new TestStorage();
        var bridge = new DecoderBridge(storage) { Status = "loading" };
        var audio = Path.Join(storage.Root, "recording.ogg");
        await File.WriteAllBytesAsync(audio, [1], cancellationToken);
        using var canceled = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        string? previousNotification = null;
        const string finishPrefix = "recitation.finish(\"";
        bridge.Evaluating = script =>
        {
            if (!script.StartsWith(finishPrefix, StringComparison.Ordinal))
            {
                return;
            }

            var id = script[finishPrefix.Length..^2];
            if (previousNotification == null)
            {
                previousNotification = $"recitation-status:{id}:error";
                canceled.Cancel();
                return;
            }

            bridge.Navigate(previousNotification).Should().BeTrue();
            bridge.Navigate($"recitation-status:{id}:ready").Should().BeTrue();
        };

        var interrupted = () => bridge.Decoder.CreateChapterAsync(audio, canceled.Token);
        await interrupted.Should().ThrowAsync<OperationCanceledException>();
        bridge.Navigate(previousNotification!).Should().BeTrue();
        bridge.Navigate("about:blank").Should().BeFalse();
        (await bridge.Decoder.CreateChapterAsync(audio, cancellationToken)).Should().Equal(42);
    }

    private sealed class DecoderBridge
    {
        private readonly WebView _view = new();

        public DecoderBridge(TestStorage storage)
        {
            storage.PackageFiles["recitation-audio.html"] = "<html></html>"u8.ToArray();
            storage.PackageFiles["recitation-mpeg.min.js"] = "initializeDecoder"u8.ToArray();
            _view.PropertyChanged += (_, e) =>
            {
                if (e.PropertyName == nameof(WebView.Source))
                {
                    ((IWebView)_view).Navigated(WebNavigationEvent.NewPage, "about:blank", WebNavigationResult.Success);
                }
            };
            var handler = new Mock<IViewHandler>();
            handler.Setup(h => h.Invoke(nameof(IWebView.EvaluateJavaScriptAsync), It.IsAny<EvaluateJavaScriptAsyncRequest>()))
                .Callback((string _, object? argument) =>
                {
                    var request = (EvaluateJavaScriptAsyncRequest)argument!;
                    // The MAUI control wraps the expression before sending it to the handler.
                    var script = request.Script;
                    var callStart = script.IndexOf("recitation.", StringComparison.Ordinal);
                    if (callStart >= 0)
                    {
                        script = script[callStart..(script.IndexOf(')', callStart) + 1)];
                    }
                    Evaluating?.Invoke(script);
                    request.SetResult(script switch
                    {
                        "recitation.status()" => $$"""{"state":"{{Status}}"}""",
                        "recitation.chapter()" => """{"length":1}""",
                        "recitation.chunk(0,8388608)" => """{"data":"Kg=="}""",
                        _ when script.StartsWith("recitation.installDecoder(", StringComparison.Ordinal) =>
                            DecoderInstalled ? """{"installed":true}""" : """{"installed":false}""",
                        _ => "{}",
                    });
                });
            _view.Handler = handler.Object;
            Decoder = new MpegRecitationAudioDecoder(_view, storage.FileSystem.Object);
        }

        public MpegRecitationAudioDecoder Decoder { get; }
        public bool DecoderInstalled { get; set; } = true;
        public string Status { get; set; } = "ready";
        public Action<string>? Evaluating { get; set; }
        public bool Navigate(string url) => ((IWebView)_view).Navigating(WebNavigationEvent.NewPage, url);
    }
}
