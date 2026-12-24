using BibleOnSite.Behaviors;
using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using CommunityToolkit.Maui.Core;
using CommunityToolkit.Maui.Views;

namespace BibleOnSite.Pages;

#pragma warning disable S2333 // MAUI XAML supplies the other partial declaration and controls.
public partial class PerekPage
#pragma warning restore S2333
{
    private readonly DoubleTapTracker _doubleTap = new();
    private bool _chapterRecitationSelection;
    private Pasuk? _focusedPasuk;
    private CancellationTokenSource? _recitationRequest;
    private CancellationTokenSource? _headerPress;
    // One download→play request for a Play tap on a not-yet-installed sefer
    // (#3704) — repeated taps join it; perek changes and Back cancel it.
    private readonly ReaderRecitationDownload _recitationDownload = new();
    private bool _recitationBusy;
    private bool _playWhenOpened;
    // Playback identity, chapter-vs-preview distinction and the perek-scoped
    // resume bookmark live together so pause/stop/end stay consistent.
    private readonly RecitationPlaybackCursor _recitationCursor = new();
    private double? _pendingSeekMs;
    private MpegRecitationAudioDecoder? _audioDecoder;
    private IDispatcherTimer? _recitationFrameTimer;
    private RecitationTimeline? _recitationTimeline;
    private Pasuk? _recitingPasuk;
    private RecitationWord? _recitingWord;
    private readonly Dictionary<int, Span> _focusedWordSpans = [];
    private PlaybackAudioOwnership.Lease? _audioLease;
    private MediaElement? RecitationPlayer => RecitationPlayerHost.Content as MediaElement;

    /// <summary>
    /// This page's claim on exclusive device audio (#2642). Creating the
    /// MediaElement handler already activates iOS's audio session, so the
    /// lease only marks when playback is actually audible, releases it once
    /// the player goes quiet, and re-claims before an explicit resume.
    /// </summary>
    private PlaybackAudioOwnership.Lease AudioLease => _audioLease ??= PlaybackAudioOwnership.Shared.Track(this);

    private MediaElement CreateRecitationPlayer()
    {
        // Native completion and failure events identify the element, but do
        // not identify its source. Give each new recording its own element.
        // Retire the old handler before attaching the new one: on iOS those
        // operations deactivate and activate the device audio session.
        if (RecitationPlayer is { } previous)
        {
            previous.MediaOpened -= OnRecitationMediaOpened;
            previous.MediaEnded -= OnRecitationMediaEnded;
            previous.MediaFailed -= OnRecitationMediaFailed;
            previous.StateChanged -= OnRecitationStateChanged;
            previous.Handler?.DisconnectHandler();
        }

        var player = new MediaElement
        {
            AutomationId = "RecitationPlayer",
            ShouldAutoPlay = false,
            ShouldShowPlaybackControls = false,
        };
        player.MediaOpened += OnRecitationMediaOpened;
        player.MediaEnded += OnRecitationMediaEnded;
        player.MediaFailed += OnRecitationMediaFailed;
        player.StateChanged += OnRecitationStateChanged;
        RecitationPlayerHost.Content = player;
        return player;
    }

    /// <summary>
    /// Whether recitation playback is allowed on this device: the catalog is
    /// installed AND the global קריינות preference (העדפות → על הפרק, default
    /// on) is enabled. Off hides every headphones action and suppresses
    /// tap/focus-triggered playback consistently (#2472).
    /// </summary>
    private bool RecitationAvailable => RecitationService.Instance.IsInstalled && _viewModel.IsQriynotEnabled;

    private void SubscribeRecitation()
    {
        PreferencesService.Instance.PreferencesChanged += OnRecitationPreferencesChanged;
        RecitationService.Instance.Changed += OnRecitationPackageChanged;
        RecitationService.Instance.PlaybackStopRequested += OnPlaybackStopRequested;
    }

    private async Task InitializeRecitationAsync()
    {
        try { await RecitationService.Instance.InitializeAsync(); _viewModel.RefreshRecitationAvailability(); UpdateSelectionBar(); _ = RecitationService.Instance.RefreshIfStaleAsync(); }
        #pragma warning disable S2221 // Deliberate failure boundary: recitation-pack init is best-effort; availability simply stays off
        catch (Exception ex) { System.Diagnostics.Debug.WriteLine($"Recitation extension: {ex.Message}"); } //NOSONAR — recitation-pack init is best-effort; availability simply stays off.
        #pragma warning restore S2221
    }

    private void OnRecitationPreferencesChanged(object? sender, EventArgs e)
    {
        if (!RecitationAvailable)
        {
            StopRecitation();
        }

        if (!RecitationAvailable && _audioDecoder != null)
        {
            _ = _audioDecoder.ReleaseAsync();
        }

        if (!RecitationAvailable && _chapterRecitationSelection)
        {
            _chapterRecitationSelection = false;
        }

        // The שמע/קריינות sliders update an in-flight playback, not only the next play.
        var preferences = PreferencesService.Instance;
        if (RecitationPlayer is { } player)
        {
            player.Volume = preferences.RecitationVolume;
            player.Speed = preferences.RecitationSpeed;
        }

        RefreshFocusedRecitation();
        UpdateSelectionBar();
    }

    private void OnRecitationPackageChanged(object? sender, EventArgs e) => Dispatcher.Dispatch(() =>
    {
        _viewModel.RefreshRecitationAvailability(); RefreshFocusedRecitation(); UpdateSelectionBar();
    });
    private void OnPlaybackStopRequested(object? sender, EventArgs e) => Dispatcher.Dispatch(() => { StopRecitation(); UpdateSelectionBar(); });

    private void StopRecitation()
    {
        ClearRecitationHighlight();
        _recitationRequest?.Cancel();
        // A deliberate stop (Back, perek change, קריינות off, pack removal)
        // drops any pending download→play so no stale auto-play fires (#3704).
        _recitationDownload.Cancel();
        _playWhenOpened = false;
        _recitationCursor.Stop();
        _pendingSeekMs = null;
        _recitationBusy = false;
        if (RecitationPlayer is { } player)
        {
            if (player.Source != null) { player.Stop(); }
            player.Source = null;
        }
        _audioLease?.Idle();
    }

    /// <summary>
    /// Re-claims device audio before the platform player resumes — a pause may
    /// already have released the session, and the toolkit only activates it at
    /// handler creation (#2642).
    /// </summary>
    private void ResumeRecitationPlayback(MediaElement player)
    {
        AudioLease.Playing();
        player.Play();
    }

    private void ClearRecitationHighlight()
    {
        _recitationFrameTimer?.Stop();
        _recitationTimeline = null;
        SetRecitingWord(null);
    }

    private void SetRecitingWord(RecitationWord? word)
    {
        if (_recitingWord == word)
        {
            return;
        }

        var nextPasuk = word == null ? null : _viewModel.Perek?.Pasukim.FirstOrDefault(p => p.PasukNum == word.Pasuk);
        if (_recitingPasuk != null && _recitingPasuk != nextPasuk)
        {
            _recitingPasuk.RecitingSegment = null;
        }
        if (_recitingWord != null && _focusedPasuk?.PasukNum == _recitingWord.Pasuk &&
            _focusedWordSpans.TryGetValue(_recitingWord.Segment, out var previous))
        {
            previous.BackgroundColor = null;
            previous.TextColor = Pasuk.QriTextColor;
        }

        // Follow the spoken verse (#3728): when playback lands on a new pasuk
        // off-screen — play, resume or seek — bring it into view. Suppressed
        // while the user is scrolling, and a no-op while it is already
        // visible.
        if (nextPasuk != null && !ReferenceEquals(nextPasuk, _recitingPasuk) && !IsScrolling && PreferencesService.Instance.RecitationAutoScroll)
        {
            var list = FindReaderPasukList();
            var item = list?.ItemsSource?.OfType<PasukDisplayItem>()
                .FirstOrDefault(row => ReferenceEquals(row.Pasuk, nextPasuk));
            ReaderScrollTop.ScrollToItem(list, item);
        }
        _recitingWord = word;
        _recitingPasuk = nextPasuk;
        if (_recitingPasuk != null)
        {
            _recitingPasuk.RecitingSegment = word!.Segment;
        }
        if (word != null && _focusedPasuk?.PasukNum == word.Pasuk && _focusedWordSpans.TryGetValue(word.Segment, out var current))
        {
            current.BackgroundColor = Pasuk.RecitingBackgroundDefault;
            current.TextColor = Pasuk.RecitingText;
        }
    }

    private void UpdateRecitationHighlight(object? sender, EventArgs e)
    {
        if (_recitationCursor.PlayingKey == null || RecitationPlayer is not { } player || player.CurrentState != MediaElementState.Playing)
        {
            return;
        }

        // Refresh the platform player's reported position before painting the word.
        player.Handler?.Invoke("StatusUpdated", null);
        SetRecitingWord(_recitationTimeline?.WordAt(player.Position.TotalMilliseconds));
    }

    private void ResetRecitationContext() => ResetRecitationContext(stopPlayback: true);

    private void ResetRecitationContext(bool stopPlayback)
    {
        if (stopPlayback)
        {
            StopRecitation();
        }
        _doubleTap.Reset();
        _headerPress?.Cancel();
        _chapterRecitationSelection = false;
        _focusedPasuk = null;
        _focusedWordSpans.Clear();
        FocusedPasukOverlay.ExitDesktopFocusScope();
        FocusedPasukOverlay.IsVisible = false;
        FocusedPasukOverlay.PerushimSource = null;
        PerekCarousel.InputTransparent = false;
        AutomationProperties.SetExcludedWithChildren(PerekCarousel, false);
        if (stopPlayback && _audioDecoder != null)
        {
            _ = _audioDecoder.ReleaseAsync();
        }
    }

    /// <summary>
    /// Perek changes and page exits also drop the continuous-playback resume
    /// position; opening or closing the focused pasuk keeps it.
    /// </summary>
    private void ResetRecitationSession()
    {
        ResetRecitationContext();
        _recitationCursor.Reset();
        // Leaving the reader or switching perek drops the audio claim at once
        // — a hidden player must not keep external music paused (#2642).
        _audioLease?.Dispose();
        _audioLease = null;
    }

    private void OnHeaderLongPressed(object? sender, EventArgs e)
    {
        if (!RecitationAvailable || sender is not LongPressBehavior behavior ||
            behavior.AssociatedView?.BindingContext is not Perek perek || perek != _viewModel.Perek)
        {
            return;
        }

        EnterChapterRecitation();
    }

    private void EnterChapterRecitation()
    {
        ResetRecitationContext();
        _viewModel.ClearSelected();
        _chapterRecitationSelection = true;
        _gestureTiming.NoteLongPress();
        UpdateSelectionBar();
        SelectionHaptics.Trigger();
    }

    private async void OnHeaderPointerPressed(object? sender, PointerEventArgs e)
    {
        if (OperatingSystem.IsAndroid() || OperatingSystem.IsIOS() || OperatingSystem.IsMacCatalyst() || !RecitationAvailable)
        {
            return;
        }

        _headerPress?.Cancel();
        using var request = new CancellationTokenSource();
        _headerPress = request;
        var perek = (sender as Label)?.BindingContext as Perek;
        try
        {
            await Task.Delay(ReaderGestureTiming.LongPressDurationMs, request.Token);
            if (perek != null && perek == _viewModel.Perek)
            {
                EnterChapterRecitation();
            }
        }
        catch (OperationCanceledException) { /* Release, movement, or navigation cancels the pending long press. */ }
        finally
        {
            if (_headerPress == request)
            {
                _headerPress = null;
            }
        }
    }
    private void OnHeaderPointerReleased(object? sender, PointerEventArgs e) => _headerPress?.Cancel();
    private void OnHeaderPointerMoved(object? sender, PointerEventArgs e) => _headerPress?.Cancel();

    private async Task HandlePasukTapAsync(Pasuk pasuk)
    {
        if (_viewModel.SelectedPasukNums.Count > 0)
        {
            // Toggling a pasuk in selection mode must not stop playback or the
            // moving word marker (#2473); the selection bar stays the pause surface.
            _doubleTap.Reset();
            _viewModel.ToggleSelectedPasuk(pasuk.PasukNum);
            UpdatePasukSelection();
            return;
        }
        var doubled = _doubleTap.Tap(_viewModel.PerekId, pasuk.PasukNum, Environment.TickCount64);
        if (!doubled)
        {
            // קריינות: a single tap plays just this pasuk; a double tap still
            // reaches the focused-pasuk view on the second Tap() call.
            if (CanPlayPasukOnTap)
            {
                await PlayPasukRecitationAsync(pasuk);
            }
            return;
        }

        await OpenFocusedPasukAsync(pasuk);
    }

    /// <summary>
    /// Single-tap pasuk playback applies only while קריינות is checked and the
    /// currently displayed perek has downloaded audio.
    /// </summary>
    private bool CanPlayPasukOnTap => _viewModel.IsQriynotEnabled &&
        _viewModel.Perek is { } perek && RecitationService.Instance.HasAudio(perek.PerekId);

    /// <summary>
    /// Plays exactly one pasuk by bounding the track to its word timings.
    /// Requires an aligned ("ready") track — without word timings there is no
    /// pasuk boundary to stop at.
    /// </summary>
    private async Task PlayPasukRecitationAsync(Pasuk pasuk, bool downloadIfMissing = false)
    {
        if (_viewModel.Perek is not { } perek)
        {
            return;
        }

        var track = RecitationService.Instance.GetTrack(perek.PerekId);
        if (track?.AlignmentStatus != "ready")
        {
            // Without aligned word timings a pasuk has no playback boundary —
            // the controls already show word/verse recitation unavailable, so
            // the tap does nothing. A missing track is real missing audio and
            // still reports.
            if (track == null)
            {
                await ShowRecitationErrorAsync("אין הקלטה לפרק זה");
            }
            return;
        }

        var words = track.GetWords(pasuk.PasukNum);
        if (words.Count == 0 || words[0].StartMs == null || words[^1].EndMs == null)
        {
            // A "ready" track missing this pasuk's timings is corrupt pack
            // data — a real failure, reported like other playback failures.
            await ShowRecitationErrorAsync("לא ניתן להשמיע את ההקלטה. בדקו את חבילת ההקראה בהעדפות.");
            return;
        }

        // Tapping the playing pasuk again goes through the shared toggle; the
        // second tap of a double-tap opens the focused pasuk and keeps it.
        await PlayRecitationAsync($"pasuk:{perek.PerekId}:{pasuk.PasukNum}",
            ranges: [(words[0].StartMs!.Value, words[^1].EndMs!.Value)],
            resumeFromMs: words[0].StartMs!.Value, downloadIfMissing: downloadIfMissing);
    }

    private async void OnPasukDoubleTapped(object? sender, TappedEventArgs e)
    {
#if !ANDROID
        if (_viewModel.SelectedPasukNums.Count == 0 && e.Parameter is int number &&
            _viewModel.Perek?.Pasukim.FirstOrDefault(p => p.PasukNum == number) is { } pasuk)
        {
            await OpenFocusedPasukAsync(pasuk);
        }
#else
        await Task.CompletedTask;
#endif
    }

    /// <summary>
    /// Windows keyboard activation opens the full focused-pasuk surface instead
    /// of merely previewing audio; in selection mode it keeps Button semantics
    /// and toggles the focused row.
    /// </summary>
    private async void OnPasukKeyboardActivated(object? sender, TappedEventArgs e)
    {
        if (e.Parameter is not int number ||
            _viewModel.Perek?.Pasukim.FirstOrDefault(p => p.PasukNum == number) is not { } pasuk)
        {
            return;
        }

        if (_viewModel.SelectedPasukNums.Count > 0)
        {
            await HandlePasukTapAsync(pasuk);
        }
        else
        {
            await OpenFocusedPasukAsync(pasuk);
        }
    }

    /// <summary>
    /// Ctrl+C on a focused pasuk row copies the active pesukim selection when
    /// one exists, otherwise that row — the same canonical Hebrew text shape
    /// the selection bar copies, without hijacking copy inside editable text.
    /// </summary>
    private async void OnPasukCopyActivated(object? sender, TappedEventArgs e)
    {
        if (_viewModel.Perek is not { Pasukim: { } pasukim })
        {
            return;
        }

        IEnumerable<Pasuk> copied;
        if (_viewModel.SelectedPasukNums.Count > 0)
        {
            copied = pasukim.Where(pasuk => _viewModel.IsPasukSelected(pasuk.PasukNum));
        }
        else if (e.Parameter is int number &&
            pasukim.FirstOrDefault(pasuk => pasuk.PasukNum == number) is { } pasuk)
        {
            copied = [pasuk];
        }
        else
        {
            return;
        }

        var text = ScriptureShareLinkBuilder.FormatPerekText(_viewModel.Source, copied);
        if (!string.IsNullOrEmpty(text))
        {
            await Clipboard.SetTextAsync(text);
        }
    }

    private async Task OpenFocusedPasukAsync(Pasuk pasuk)
    {
        if (_focusedPasuk == pasuk)
        {
            return;
        }

        // The focused overlay can take the pointer release from the verse row.
        _longPressTokenSource?.Cancel();
        _pressedPasukNum = -1;

        // A pasuk preview that is still playing keeps playing into the focused
        // view — its words highlight there live and the bar can pause it.
        ResetRecitationContext(stopPlayback: false);
        _focusedPasuk = pasuk;
        // A first tap may already be preparing audio, or may have paused this
        // pasuk's preview. Focus preserves the request and only resumes an
        // already-open paused preview of this same pasuk.
        var player = RecitationPlayer;
        var focusPlayback = _recitationCursor.PlaybackOnPasukFocus(_viewModel.PerekId, pasuk.PasukNum,
            !_recitationBusy && player?.CurrentState == MediaElementState.Paused);
        if (focusPlayback == PasukFocusPlayback.Resume)
        {
            ResumeRecitationPlayback(player!);
        }
        else if (focusPlayback == PasukFocusPlayback.Preview && CanPlayWholePasuk(pasuk))
        {
            _ = PlayPasukRecitationAsync(pasuk);
        }
        FocusedPasukOverlay.SourceText = $"{_viewModel.Source} {pasuk.PasukNumHeb}";
        FocusedPasukOverlay.IsVisible = true;
        FocusedPasukOverlay.EnterDesktopFocusScope();
        PerekCarousel.InputTransparent = true;
        AutomationProperties.SetExcludedWithChildren(PerekCarousel, true);
        RefreshFocusedRecitation();
        FocusedPasukOverlay.PerushimSource = _viewModel.GetPerushimForPasuk(pasuk.PasukNum);
        UpdateSelectionBar();
        try
        {
            var perekId = _viewModel.PerekId;
            await _viewModel.LoadPerushimAsync(perekId);
            if (_focusedPasuk == pasuk && _viewModel.PerekId == perekId)
            {
                FocusedPasukOverlay.PerushimSource = _viewModel.GetPerushimForPasuk(pasuk.PasukNum);
            }
        }
        #pragma warning disable S2221 // Deliberate failure boundary: focused-commentary refresh is best-effort
        catch (Exception ex) { System.Diagnostics.Debug.WriteLine($"Focused commentaries: {ex.Message}"); } //NOSONAR — focused-commentary refresh is best-effort.
        #pragma warning restore S2221
    }

    /// <summary>
    /// The focused-view headphones action plays the whole pasuk — offered while
    /// קריינות is enabled and this pasuk's timings are ready.
    /// </summary>
    private bool CanPlayWholePasuk(Pasuk pasuk) => RecitationAvailable &&
        _viewModel.Perek is { } perek &&
        RecitationService.Instance.GetTrack(perek.PerekId) is { AlignmentStatus: "ready" } track &&
        track.Matches(perek.Pasukim) &&
        track.GetWords(pasuk.PasukNum).Any(w => w.StartMs != null && w.EndMs != null);

    private async void OnFocusedPlayClicked(object? sender, EventArgs e)
    {
        // A deliberate tap on the focused view's enabled headphones — it opts
        // into the pack download like the header Play, while the implicit
        // preview on opening the pasuk stays local-only (#3704).
        if (_focusedPasuk is { } pasuk)
        {
            await PlayPasukRecitationAsync(pasuk, downloadIfMissing: true);
        }
    }

    private void RefreshFocusedRecitation()
    {
        _focusedWordSpans.Clear();
        if (_focusedPasuk is not { } pasuk || _viewModel.Perek is not { } perek)
        {
            FocusedPasukOverlay.PlayButtonBusy = false;
            FocusedPasukOverlay.PlayButtonVisible = false;
            return;
        }

        FocusedPasukOverlay.PlayButtonVisible = RecitationAvailable;
        FocusedPasukOverlay.PlayButtonEnabled = CanPlayWholePasuk(pasuk);
        // A pack download for this perek swaps the button for a spinner so the
        // tap visibly took effect — the overlay covers the bar's own spinner.
        var downloading = _recitationDownload.PendingPerekId == perek.PerekId;
        FocusedPasukOverlay.PlayButtonBusy = downloading;
        var track = RecitationService.Instance.GetTrack(perek.PerekId);
        var canPlayWords = RecitationAvailable && RecitationService.Instance.HasAudio(perek.PerekId) &&
            track?.AlignmentStatus == "ready" && track.Matches(perek.Pasukim);
        var hint = canPlayWords ? "הקישו על מילה כדי לשמוע אותה." : "";
        FocusedPasukOverlay.HintText = downloading ? "מוריד את הקלטות הספר..." : hint;
        if (!canPlayWords) { FocusedPasukOverlay.PasukText.FormattedText = pasuk.FormattedText; return; }
        var formatted = new FormattedString();
        for (var i = 0; i < pasuk.Segments.Count; i++)
        {
            var segment = pasuk.Segments[i];
            if (segment.IsQriDifferentThanKtiv)
            {
                formatted.Spans.Add(new Span { Text = "(קְרִי: ", TextColor = Pasuk.QriTextColor });
            }

            var span = new Span
            {
                Text = segment.Type switch
                {
                    SegmentType.Ptuha => " {פ} ",
                    SegmentType.Stuma => " {ס} ",
                    // Display masking only — word/segment indices stay canonical
                    // so tapped-word recitation keeps its timing alignment.
                    // MaskText (not MaskValue): a bracketed qri holds several words.
                    _ => DivineNameMasking.MaskText(
                        TaamimVariants.SegmentDisplayValue(pasuk, i))
                }
            };
            var word = track!.GetWord(pasuk.PasukNum, i + 1);
            if (word != null)
            {
                _focusedWordSpans[word.Segment] = span;
                var reciting = _recitingWord == word;
                span.TextColor = reciting ? Pasuk.RecitingText : Pasuk.QriTextColor;
                span.BackgroundColor = reciting ? Pasuk.RecitingBackgroundDefault : null;
                var tap = new TapGestureRecognizer();
                tap.Tapped += async (_, _) =>
                {
                    if (_viewModel.Perek == perek && _focusedPasuk == pasuk)
                    {
                        await PlayRecitationAsync($"word:{perek.PerekId}:{word.Pasuk}:{word.Segment}",
                            word.StartMs, word.EndMs, resumeFromMs: word.StartMs);
                    }
                };
                PasukTextLabel.RegisterWordTap(span, tap);
            }
            formatted.Spans.Add(span);
            if (segment.IsQriDifferentThanKtiv)
            {
                formatted.Spans.Add(new Span { Text = ")", TextColor = Pasuk.QriTextColor });
            }

            if (i < pasuk.Segments.Count - 1 &&
                segment.Type is not (SegmentType.Ptuha or SegmentType.Stuma) &&
                !TaamimVariants.SegmentEndsWithMaqaf(pasuk, i))
            {
                formatted.Spans.Add(new Span { Text = " " });
            }
        }
        FocusedPasukOverlay.PasukText.FormattedText = formatted;
    }

    private async void OnSelectionRecitationClicked(object? sender, EventArgs e)
    {
        if (_recitationBusy)
        {
            return;
        }

        // Playback the recitation controls themselves issued (the chapter, a
        // verses range, or a pasuk preview) toggles pause and resume — a tapped
        // word preview is a bookmark, not the bar's playback (#2157), so Play
        // during one starts continuous playback at that word instead.
        // Buffering is an active session too — MediaElement v11 reports it on
        // Android during open/buffer where v10 surfaced Paused.
        if (_recitationCursor.BarIssued && RecitationPlayer is { } player && player.CurrentState is MediaElementState.Playing or MediaElementState.Paused or MediaElementState.Buffering)
        {
            if (player.CurrentState == MediaElementState.Playing)
            {
                player.Pause();
            }
            else
            {
                ResumeRecitationPlayback(player);
            }

            return;
        }
        if (_viewModel.Perek is not { } perek)
        {
            return;
        }

        var track = RecitationService.Instance.GetTrack(perek.PerekId);
        var numbers = _focusedPasuk != null ? new[] { _focusedPasuk.PasukNum } : _viewModel.SelectedPasukNums.Order().ToArray();
        // With nothing selected the Play button means the chapter — a bookmarked
        // word or pasuk resumes there instead of restarting the perek (#2157).
        if (_chapterRecitationSelection || _recitationCursor.PlayingKey != null || numbers.Length == 0)
        {
            await PlayRecitationAsync($"chapter:{perek.PerekId}", downloadIfMissing: true);
            return;
        }
        if (track?.AlignmentStatus != "ready")
        {
            return;
        }

        var ranges = numbers.Select(n => track.GetWords(n)).ToList();
        if (ranges.Any(r => r.Count == 0))
        {
            return;
        }

        await PlayRecitationAsync($"verses:{perek.PerekId}:{string.Join(',', numbers)}", ranges: ranges.Select(r => (r[0].StartMs!.Value, r[^1].EndMs!.Value)).ToList(),
            downloadIfMissing: true);
    }

    private async Task PlayRecitationAsync(string key, double? start = null, double? end = null,
        IReadOnlyList<(double Start, double End)>? ranges = null, double? resumeFromMs = null,
        bool downloadIfMissing = false)
    {
        if (!RecitationAvailable || _viewModel.Perek is not { } perek)
        {
            return;
        }

        // A tapped word or pasuk marks where the next continuous playback resumes.
        // It is set on request so pressing Play before the preview finishes still
        // resumes there, and it outlives the preview's own stop/reset.
        if (resumeFromMs is double resume)
        {
            _recitationCursor.MarkResume(perek.PerekId, resume);
        }
        if (_recitationCursor.PlayingKey == key)
        {
            // The same request may reach here from more than one gesture.
            // Wait for MediaOpened and the initial seek before toggling it.
            if (_recitationBusy)
            {
                return;
            }

            if (RecitationPlayer is { } existing && existing.CurrentState is
                MediaElementState.Playing or MediaElementState.Paused or MediaElementState.Buffering)
            {
                if (existing.CurrentState == MediaElementState.Playing)
                {
                    existing.Pause();
                }
                else
                {
                    ResumeRecitationPlayback(existing);
                }

                return;
            }
        }
        // A published-but-not-installed recording downloads its sefer pack in
        // place, then replays this same request once the audio lands — but only
        // a deliberate Play tap opts in (#3704): focus and word previews stay
        // local so browsing a pasuk never starts a pack transfer unasked.
        if (!RecitationService.Instance.HasAudio(perek.PerekId))
        {
            if (downloadIfMissing)
            {
                await DownloadRecitationThenPlayAsync(perek,
                    () => PlayRecitationAsync(key, start, end, ranges, resumeFromMs,
                        downloadIfMissing: true), key);
            }
            return;
        }
        var continuous = start == null && ranges == null;
        // Keep the claim across the deliberate gap — stopping the old clip,
        // decoding and opening the new one run through silent player states
        // on the way back to Playing (#2642).
        using var audioHold = AudioLease.Hold();
        StopRecitation();
        using var request = new CancellationTokenSource();
        _recitationRequest = request;
        _recitationCursor.Begin(key, continuous);
        _recitationBusy = true;
        UpdateSelectionBar();
        try
        {
            var preferences = PreferencesService.Instance;
            var track = RecitationService.Instance.GetTrack(perek.PerekId);
            if (ranges == null && start == null && preferences.RecitationVersePauseMs >= 0 && track?.AlignmentStatus == "ready")
            {
                ranges = track.GetPasukRanges();
            }
            // MediaElement's position is in source time; scale generated silence so
            // the user's pause retains its wall-clock length at every speed.
            var pauseMs = ranges is { Count: > 1 } && preferences.RecitationVersePauseMs >= 0
                ? preferences.RecitationVersePauseMs * preferences.RecitationSpeed : 0;
            _audioDecoder ??= new MpegRecitationAudioDecoder(RecitationDecoder.GetOrCreateView());
            var path = await RecitationService.Instance.PrepareAudioAsync(perek.PerekId, perek.Pasukim, start, end, request.Token, ranges, _audioDecoder, pauseMs);
            if (request.IsCancellationRequested)
            {
                return;
            }
            if (_viewModel.Perek != perek || !RecitationAvailable)
            {
                StopRecitation();
                UpdateSelectionBar();
                return;
            }
            _recitationTimeline = track?.AlignmentStatus == "ready"
                ? new RecitationTimeline(track, ranges ?? (start.HasValue && end.HasValue ? [(start.Value, end.Value)] : null), pauseMs) : null;
            // The timeline maps the tapped-word resume point into this clip's position.
            _pendingSeekMs = _recitationCursor.PendingSeekFor(perek.PerekId, continuous, _recitationTimeline);
            // Claim before the handler attaches: creating it already activates
            // the session, so a source that fails to open must still release it
            // — MediaFailed can fire without the player ever reaching Playing.
            AudioLease.Playing();
            var player = CreateRecitationPlayer();
            player.Speed = preferences.RecitationSpeed;
            player.Volume = preferences.RecitationVolume;
            _playWhenOpened = true;
            player.Source = MediaSource.FromFile(path);
        }
        catch (OperationCanceledException) when (request.IsCancellationRequested)
        {
            // Navigation or another selection superseded this request.
        }
        #pragma warning disable S2221 // Deliberate failure boundary: playback failure shows the user alert unless the request was canceled
        catch (Exception ex) //NOSONAR — playback failure shows the user alert unless the request was canceled.
        {
            #pragma warning restore S2221
            System.Diagnostics.Debug.WriteLine($"Recitation playback: {ex}");
            if (!request.IsCancellationRequested)
            {
                await FailRecitationAsync("לא ניתן להשמיע את ההקלטה. בדקו את חבילת ההקראה בהעדפות.");
            }
        }
        finally
        {
            if (_recitationRequest == request)
            {
                _recitationRequest = null;
            }
        }
    }

    /// <summary>
    /// #3704: a deliberate Play on a published-but-not-installed recording
    /// starts (or joins) the sefer's pack download through the same
    /// <c>RecitationService.DownloadAsync</c> route Preferences uses,
    /// shows the button's busy state at once, and replays the stored request
    /// exactly once when the audio lands. A perek change, Back navigation or
    /// קריינות-off cancels the pending auto-play (see <see cref="StopRecitation"/>);
    /// failure reports in place and the next tap retries.
    /// </summary>
    private async Task DownloadRecitationThenPlayAsync(Perek perek, Func<Task> play, string? owner = null)
    {
        var perekId = perek.PerekId;
        if (RecitationService.Instance.GetTrack(perekId) == null)
        {
            return;
        }

        // The request is pending once RunAsync's synchronous prefix ran — paint
        // the spinner on the button immediately, before the download's first await.
        var run = _recitationDownload.RunAsync(perekId,
            cancellation => RecitationService.Instance.DownloadAsync([perekId], null, cancellation),
            async () =>
            {
                // Auto-play only while the requesting perek is still displayed
                // and recitation is still enabled — the cancel already ran for
                // a swipe, Back or the קריינות toggle; this re-check guards the
                // race where the download outlived a stale request.
                if (_viewModel.Perek?.PerekId == perekId && RecitationAvailable)
                {
                    await play();
                }
            }, owner);
        _viewModel.IsRecitationDownloading = _recitationDownload.IsPending;
        UpdateSelectionBar();
        RefreshFocusedRecitation();
        try
        {
            await run;
        }
        catch (OperationCanceledException)
        {
            // Navigation, Back or the קריינות toggle cancelled the request.
        }
        #pragma warning disable S2221 // Deliberate failure boundary: download failure shows a retriable alert in place
        catch (Exception ex) //NOSONAR — download failure shows a retriable alert in place.
        {
            #pragma warning restore S2221
            System.Diagnostics.Debug.WriteLine($"Recitation sefer download: {ex}");
            await ShowRecitationErrorAsync("לא ניתן להוריד את ההקלטה. בדקו את החיבור ונסו שוב.", "הורדת הקראה");
        }
        finally
        {
            // Mirror the live state: a tap that merely joined a pending request,
            // or one a newer request superseded, must not clear its spinner.
            _viewModel.IsRecitationDownloading = _recitationDownload.IsPending;
            UpdateSelectionBar();
            RefreshFocusedRecitation();
        }
    }

    // Windows raises MediaElement events on a media thread. After dispatching,
    // only the element still assigned to this request may change its state.
    private bool IsCurrentRecitationEvent(object? sender) =>
        _recitationCursor.PlayingKey != null &&
        RecitationPlayer is { Source: not null } player && ReferenceEquals(sender, player);

    private async void OnRecitationMediaOpened(object? sender, EventArgs e)
    {
        await Dispatcher.DispatchAsync(async () =>
        {
            if (!_playWhenOpened || !IsCurrentRecitationEvent(sender) || sender is not MediaElement player)
            {
                return;
            }

            _playWhenOpened = false;
            if (_pendingSeekMs is double seekMs)
            {
                _pendingSeekMs = null;
                try
                {
                    // Resume continuous playback from the tapped word's position.
                    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
                    await player.SeekTo(TimeSpan.FromMilliseconds(seekMs), timeout.Token);
                }
                // MediaElement's MapSeekRequested forwards native exceptions.
                // A rejected seek still allows the recording to start from the beginning.
                #pragma warning disable S2221 // Native seek has no common platform exception type.
                catch (Exception ex) //NOSONAR — preserve playback when native seeking fails.
                {
                    #pragma warning restore S2221
                    System.Diagnostics.Debug.WriteLine($"Recitation resume: {ex.Message}");
                }
            }
            if (!IsCurrentRecitationEvent(sender) || !RecitationAvailable)
            {
                return;
            }

            _recitationBusy = false;
            try
            {
                ResumeRecitationPlayback(player);
            }
            #pragma warning disable S2221 // Deliberate failure boundary: a native Play failure must clear this request.
            catch (Exception ex) //NOSONAR — a native Play failure must clear this request.
            {
                #pragma warning restore S2221
                System.Diagnostics.Debug.WriteLine($"Recitation start: {ex}");
                if (IsCurrentRecitationEvent(sender))
                {
                    await FailRecitationAsync("לא ניתן להשמיע את ההקלטה במכשיר זה.");
                }
                return;
            }
            UpdateSelectionBar();
        });
    }

    private void OnRecitationMediaEnded(object? sender, EventArgs e)
    {
        Dispatcher.Dispatch(() =>
        {
            if (_recitationBusy || !IsCurrentRecitationEvent(sender))
            {
                return;
            }

            // iOS can keep CurrentState at Playing once an item finishes.
            _audioLease?.Idle();
            _recitationCursor.End();
            ClearRecitationHighlight();
            UpdateSelectionBar();
        });
    }

    private void OnRecitationStateChanged(object? sender, MediaStateChangedEventArgs e)
    {
        Dispatcher.Dispatch(() =>
        {
            if (!IsCurrentRecitationEvent(sender) ||
                RecitationPlayer?.CurrentState != e.NewState)
            {
                return;
            }

            // Buffering and opening keep the claim across silent gaps.
            if (e.NewState == MediaElementState.Playing)
            {
                AudioLease.Playing();
            }
            else if (e.NewState is MediaElementState.Paused or MediaElementState.Stopped or
                MediaElementState.None or MediaElementState.Failed)
            {
                _audioLease?.Idle();
            }
            _recitationFrameTimer?.Stop();
            if (_recitationTimeline != null && e.NewState == MediaElementState.Playing)
            {
                if (_recitationFrameTimer == null)
                {
                    _recitationFrameTimer = Dispatcher.CreateTimer();
                    _recitationFrameTimer.Interval = TimeSpan.FromMilliseconds(25);
                    _recitationFrameTimer.Tick += UpdateRecitationHighlight;
                }
                UpdateRecitationHighlight(this, EventArgs.Empty);
                _recitationFrameTimer.Start();
            }
            else if (e.NewState is MediaElementState.Stopped or MediaElementState.None or MediaElementState.Failed)
            {
                SetRecitingWord(null);
            }
            UpdateSelectionBar();
        });
    }

    private async void OnRecitationMediaFailed(object? sender, MediaFailedEventArgs e)
    {
        await Dispatcher.DispatchAsync(async () =>
        {
            if (!IsCurrentRecitationEvent(sender))
            {
                return;
            }

            System.Diagnostics.Debug.WriteLine($"Recitation media failed: {e.ErrorMessage}");
            await FailRecitationAsync("לא ניתן להשמיע את ההקלטה במכשיר זה.");
        });
    }

    private Task FailRecitationAsync(string message)
    {
        StopRecitation();
        UpdateSelectionBar();
        return ShowRecitationErrorAsync(message);
    }

    private static Task ShowRecitationErrorAsync(string message, string title = "הקראה") =>
        RecitationErrorDialog.ShowAsync(() => ShellAppNavigator.Instance.DisplayAlertAsync(title, message, "אישור"));

    protected override bool OnBackButtonPressed()
    {
        return TryHandleReaderBack() || base.OnBackButtonPressed();
    }

    private bool TryHandleReaderBack()
    {
        // Topmost transient surfaces own Back first (#2766): fullscreen,
        // then the perek picker and the open fan menu previously fell
        // through to page navigation while still visible. The shared policy
        // ranks them foreground-first, so a surface hidden beneath a higher
        // overlay cannot intercept the press meant for it — the perushim
        // sheet covered by the focused pasuk must not swallow the first Back
        // (the sheet keeps its state; #3307).
        var owner = ResolveBackOwner();
        switch (owner)
        {
            case ReaderBackSurface.ExitFullScreen:
                _chrome.ExitFullScreen();
                return true;
            case ReaderBackSurface.UnitPicker:
                PerekPickerPopup.Hide();
                return true;
            case ReaderBackSurface.FanMenu:
                _ = FanMenu.CloseAsync();
                return true;
            case ReaderBackSurface.MenuOverlay:
                ReaderMenuOverlay.Close();
                return true;
            case ReaderBackSurface.ChapterSearch:
                ChapterSearch.HandleBack();
                return true;
            case ReaderBackSurface.PerushimSheet:
                PerushimPanel.CloseImmediate();
                return true;
            case ReaderBackSurface.FocusedPasuk:
            case ReaderBackSurface.SelectionSurfaces:
                // Whatever keeps the selection bar up also owns Back —
                // including a clip playing with nothing selected, which stops
                // instead of navigating. Leaving the focused pasuk keeps its
                // playback going under the same focused-view rule.
                ClearAllSelections();
                return true;
            default:
                return false;
        }
    }

    /// <summary>
    /// The transient surface that owns input right now, in the shared
    /// foreground-first order — <see cref="ReaderBackSurface.None"/> means a
    /// plain Back falls through to navigation and unit stepping may use
    /// PgUp/PgDn or the horizontal arrows (#2766).
    /// </summary>
    private ReaderBackSurface ResolveBackOwner() => ReaderBackPolicy.Resolve(
        exitFullScreenVisible: ExitFullScreenButton.IsVisible,
        unitPickerOpen: PerekPickerPopup.IsVisible,
        fanMenuOpen: FanMenu.IsOpen,
        menuOverlayOpen: ReaderMenuOverlay.IsOpen,
        chapterSearchOpen: ChapterSearch.IsSearchOpen,
        focusedPasuk: _focusedPasuk != null,
        perushimSheetOpen: PerushimPanel.IsOpen,
        selectionSurfacesActive: ReaderSurfaceState.IsActive(_viewModel.SelectedPasukNums.Count,
            _chapterRecitationSelection, focusedPasuk: false, _recitationCursor.PlayingKey != null));
}
