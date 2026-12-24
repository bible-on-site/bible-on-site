using BibleOnSite.Behaviors;
using BibleOnSite.Controls;
using BibleOnSite.Helpers;
using BibleOnSite.Models;
using BibleOnSite.Services;
using BibleOnSite.ViewModels;

namespace BibleOnSite.Pages;

/// <summary>
/// Recitation + selection half of <see cref="MoedPage"/> — the same shared
/// <see cref="ReaderRecitationEngine"/> and <see cref="RecitationRangePlanner"/>
/// the masora and parasha readers use (#3260). Rows keep canonical
/// (perekId, pasukNum) identity and their range's clip bounds, so pasuk/word
/// previews and the ordered section plans read exactly the moed's canonical
/// ranges — never a word outside them.
/// </summary>
#pragma warning disable S2333 // MAUI XAML supplies the other partial declaration and controls.
public partial class MoedPage
#pragma warning restore S2333
{
    private readonly DoubleTapTracker _doubleTap = new();
    private bool _unitRecitationSelection;
    private Pasuk? _focusedPasuk;
    private int _focusedPerekId;
    /// <summary>The focused row's canonical clip start — word indexes stay canonical.</summary>
    private int _focusedClipStart;
    private int _focusedClipEnd = int.MaxValue;
    private CancellationTokenSource? _headerPress;
    private Pasuk? _recitingPasuk;
    /// <summary>The row last scrolled to — verse transitions only, so follow scrolls stay rare.</summary>
    private MoedDisplayRow? _recitingRow;
    private RecitationWord? _recitingWord;
    /// <summary>The section the focused row came from — previews tag their clip with it.</summary>
    private int _focusedSectionId;
    /// <summary>The range the focused row came from — keeps its highlight on its own occurrence.</summary>
    private int _focusedRangeId;
    private readonly Dictionary<int, Span> _focusedWordSpans = [];
    private ReaderRecitationEngine? _recitation;
    private (int PerekId, int PasukNum, string? AnchorScope) _pressedPasuk = (-1, -1, null);
    private CancellationTokenSource? _longPressTokenSource;
    private readonly ReaderGestureTiming _gestureTiming = new();

    /// <summary>True while the user is scrolling — suppresses long-press arming.</summary>
    public bool IsScrolling => _gestureTiming.IsScrolling;

    private ReaderRecitationEngine Recitation => _recitation ??= CreateRecitationEngine();

    private ReaderRecitationEngine CreateRecitationEngine()
    {
        var engine = new ReaderRecitationEngine(
            RecitationService.Instance,
            PreferencesService.Instance,
            PlaybackAudioOwnership.Shared,
            this,
            new MediaElementRecitationSurface(RecitationPlayerHost),
            () => new MpegRecitationAudioDecoder(RecitationDecoder.GetOrCreateView()),
            (interval, tick) => new DispatcherFrameTicker(Dispatcher, interval, tick),
            ShellAppNavigator.Instance.DisplayAlertAsync);
        engine.Changed += (_, _) => UpdateSelectionBar();
        engine.WordChanged += (_, word) => ApplyRecitingWord(word);
        return engine;
    }

    /// <summary>The live player state for the bar's glyph — null before the player exists.</summary>
    private RecitationPlaybackState? RecitationPlayerState => _recitation?.PlayerState;

    /// <summary>
    /// Whether recitation playback is allowed on this device: the catalog is
    /// installed AND the global קריינות preference is enabled.
    /// </summary>
    private bool RecitationAvailable => Recitation.Available;

    private void SubscribeRecitation()
    {
        PreferencesService.Instance.PreferencesChanged += OnRecitationPreferencesChanged;
        RecitationService.Instance.Changed += OnRecitationPackageChanged;
        RecitationService.Instance.PlaybackStopRequested += OnPlaybackStopRequested;
    }

    private async Task InitializeRecitationAsync()
    {
        await Recitation.InitializeAsync();
        _viewModel.RefreshRecitationAvailability();
        UpdateSelectionBar();
    }

    private void OnRecitationPreferencesChanged(object? sender, EventArgs e)
    {
        Recitation.PreferencesChanged();
        if (!RecitationAvailable && _unitRecitationSelection)
        {
            _unitRecitationSelection = false;
        }

        RefreshFocusedRecitation();
        UpdateSelectionBar();
    }

    private void OnRecitationPackageChanged(object? sender, EventArgs e) => Dispatcher.Dispatch(() =>
    {
        _viewModel.RefreshRecitationAvailability(); RefreshFocusedRecitation(); UpdateSelectionBar();
    });
    private void OnPlaybackStopRequested(object? sender, EventArgs e) => Dispatcher.Dispatch(() =>
    {
        Recitation.StopPlayback(); UpdateSelectionBar();
    });

    private void StopRecitation() => Recitation.StopPlayback();

    /// <summary>
    /// The display row a highlighted word belongs to. Canonical identity alone
    /// always lands on the first occurrence, so a clip tagged with its section
    /// (<see cref="RecitationSegment.SectionId"/>) and range
    /// (<see cref="RecitationSegment.RangeId"/>) scopes the lookup to the
    /// occurrence that is actually playing — a repeated reading highlights its
    /// own row even when one section reads it twice (#3261 review).
    /// </summary>
    private MoedDisplayRow? FindRecitingRow(int perekId, int pasukNum)
    {
        var segment = Recitation.CurrentSegment;
        var sectionId = segment?.SectionId ?? 0;
        var rangeId = segment?.RangeId ?? 0;
        return _viewModel.Rows.FirstOrDefault(
            row => row.PerekId == perekId && row.PasukNum == pasukNum &&
                (sectionId == 0 || row.SectionId == sectionId) &&
                (rangeId == 0 || row.RangeId == rangeId));
    }

    /// <summary>
    /// Maps the engine's highlighted word onto the displayed row — clipped
    /// rows translate the canonical 1-based segment index into their own
    /// segment list through <see cref="MoedDisplayRow.ClipStartIndex"/>.
    /// </summary>
    private void ApplyRecitingWord(RecitationWord? word)
    {
        var timelinePerekId = Recitation.TimelinePerekId;
        var nextRow = word == null ? null : FindRecitingRow(timelinePerekId, word.Pasuk);
        var nextPasuk = nextRow?.Pasuk;
        if (_recitingPasuk != null && _recitingPasuk != nextPasuk)
        {
            _recitingPasuk.RecitingSegment = null;
        }
        if (_recitingWord != null && _focusedPasuk?.PasukNum == _recitingWord.Pasuk &&
            _focusedPerekId == timelinePerekId &&
            _focusedWordSpans.TryGetValue(_recitingWord.Segment, out var previous))
        {
            previous.BackgroundColor = null;
            previous.TextColor = Pasuk.QriTextColor;
        }

        _recitingWord = word;
        _recitingPasuk = nextPasuk;
        // Follow the spoken verse (#3728): when playback lands on a new row
        // off-screen — play, resume, seek or a skipped silent range — bring it
        // into view. Suppressed while the user is scrolling, and a no-op while
        // the row is already visible.
        if (nextRow != null && !ReferenceEquals(nextRow, _recitingRow) && !IsScrolling && PreferencesService.Instance.RecitationAutoScroll)
        {
            ReaderScrollTop.ScrollToItem(MoedRowsCollection, nextRow);
        }
        _recitingRow = nextRow;
        if (word != null)
        {
            if (nextRow?.Pasuk is { } recitingPasuk)
            {
                recitingPasuk.RecitingSegment = word.Segment - nextRow.ClipStartIndex;
            }
            if (ReferenceEquals(_focusedPasuk, nextPasuk) && _focusedPerekId == timelinePerekId &&
                _focusedWordSpans.TryGetValue(word.Segment, out var current))
            {
                current.BackgroundColor = Pasuk.RecitingBackgroundDefault;
                current.TextColor = Pasuk.RecitingText;
            }
        }
    }

    private void ResetRecitationContext() => ResetRecitationContext(stopPlayback: true);

    private void ResetRecitationContext(bool stopPlayback)
    {
        if (stopPlayback)
        {
            StopRecitation();
            Recitation.ReleaseDecoder();
        }
        _doubleTap.Reset();
        _headerPress?.Cancel();
        _unitRecitationSelection = false;
        _focusedPasuk = null;
        _focusedPerekId = 0;
        _focusedSectionId = 0;
        _focusedRangeId = 0;
        _focusedClipStart = 0;
        _focusedClipEnd = int.MaxValue;
        _focusedWordSpans.Clear();
        FocusedPasukOverlay.ExitDesktopFocusScope();
        FocusedPasukOverlay.IsVisible = false;
        FocusedPasukOverlay.PerushimSource = null;
        MoedRowsCollection.InputTransparent = false;
        AutomationProperties.SetExcludedWithChildren(MoedRowsCollection, false);
    }

    /// <summary>
    /// Unit changes and page exits also drop the continuous-playback resume
    /// position and the audio claim at once — a hidden player must not keep
    /// external music paused (#2642).
    /// </summary>
    private void ResetRecitationSession()
    {
        Recitation.ResetSession();
        ResetRecitationContext(stopPlayback: false);
    }

    /// <summary>Header play button — קריינות mode plays the whole moed in section order.</summary>
    private async void OnHeaderPlayClicked(object? sender, EventArgs e) =>
        await PlayUnitRecitationAsync();

    /// <summary>
    /// Section-header play — קריינות mode plays that section's ordered ranges
    /// only (<c>moed:{id}:s{sectionId}</c>).
    /// </summary>
    private async void OnSectionPlayClicked(object? sender, EventArgs e)
    {
        if (_viewModel.Unit is not { } unit ||
            (sender as Button)?.CommandParameter is not int sectionId)
        {
            return;
        }

        var section = unit.Sections.FirstOrDefault(s => s.Id == sectionId);
        if (section == null)
        {
            return;
        }

        var segments = _viewModel.PlanSegmentsForSection(section);
        if (segments.Count == 0)
        {
            return;
        }

        await Recitation.PlayPlanAsync($"moed:{unit.Id}:s{section.Id}", continuous: true, segments);
    }

    private void OnHeaderLongPressed(object? sender, EventArgs e)
    {
        if (!RecitationAvailable || sender is not LongPressBehavior behavior ||
            behavior.AssociatedView?.BindingContext is not MoedViewModel)
        {
            return;
        }

        EnterUnitRecitation();
    }

    private void EnterUnitRecitation()
    {
        ResetRecitationContext();
        _viewModel.ClearSelected();
        _unitRecitationSelection = true;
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
        try
        {
            await Task.Delay(ReaderGestureTiming.LongPressDurationMs, request.Token);
            if (_viewModel.Unit != null)
            {
                EnterUnitRecitation();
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

    private async Task HandlePasukTapAsync(MoedDisplayRow row)
    {
        if (_viewModel.SelectedPasukCount > 0)
        {
            // Toggling a pasuk in selection mode must not stop playback or the
            // moving word marker (#2473); the selection bar stays the pause surface.
            _doubleTap.Reset();
            _viewModel.ToggleSelectedPasuk(row.PerekId, row.PasukNum, _viewModel.GetAnchorScope(row));
            UpdatePasukSelection();
            return;
        }
        var doubled = _doubleTap.Tap(row.PerekId, row.PasukNum, Environment.TickCount64);
        if (!doubled)
        {
            // קריינות: a single tap plays just this row's clip; a double tap
            // still reaches the focused-pasuk view on the second Tap() call.
            if (CanPlayPasukOnTap(row))
            {
                await PlayPasukRecitationAsync(row);
            }
            return;
        }

        await OpenFocusedPasukAsync(row);
    }

    /// <summary>
    /// Single-tap playback applies only while קריינות is checked and the row's
    /// own perek has downloaded audio.
    /// </summary>
    private bool CanPlayPasukOnTap(MoedDisplayRow row) => _viewModel.IsQriynotEnabled &&
        RecitationService.Instance.HasAudio(row.PerekId);

    /// <summary>
    /// Plays exactly one row's clip — a full pasuk or the range's clipped
    /// segment span — by bounding the track to its word timings. Requires an
    /// aligned ("ready") track; without word timings there is no boundary to
    /// stop at.
    /// </summary>
    private async Task PlayPasukRecitationAsync(MoedDisplayRow row) =>
        await PlayPasukRecitationAsync(row.PerekId, row.PasukNum, row.ClipStartIndex,
            row.ClipEndIndex, row.SectionId, row.RangeId);

    /// <summary>
    /// Plays exactly one row's clip — a full pasuk or the range's clipped
    /// segment span — by bounding the track to its word timings. Requires an
    /// aligned ("ready") track; without word timings there is no boundary to
    /// stop at. The clip keeps the row's section and range so its highlight
    /// maps to the tapped occurrence.
    /// </summary>
    private async Task PlayPasukRecitationAsync(int perekId, int pasukNum, int clipStart,
        int clipEnd, int sectionId, int rangeId)
    {
        var track = RecitationService.Instance.GetTrack(perekId);
        if (track?.AlignmentStatus != "ready")
        {
            // Without aligned word timings a row clip has no playback boundary.
            if (track == null)
            {
                await RecitationErrorDialog.ShowAsync(() =>
                    ShellAppNavigator.Instance.DisplayAlertAsync("הקראה", "אין הקלטה לפרק זה", "אישור"));
            }
            return;
        }

        var perekPasukim = _viewModel.GetLoadedPasukim(perekId);
        if (perekPasukim == null || !track.Matches(perekPasukim))
        {
            return;
        }

        var words = RecitationRangePlanner.WordsForClippedRow(track, pasukNum, clipStart, clipEnd);
        if (words.Count == 0 || words[0].StartMs == null || words[^1].EndMs == null)
        {
            // A "ready" track missing this row's timings is corrupt pack
            // data — a real failure, reported like other playback failures.
            await RecitationErrorDialog.ShowAsync(() => ShellAppNavigator.Instance.DisplayAlertAsync(
                "הקראה", "לא ניתן להשמיע את ההקלטה. בדקו את חבילת ההקראה בהעדפות.", "אישור"));
            return;
        }

        // Tapping the playing row again goes through the shared toggle; the
        // second tap of a double-tap opens the focused view and keeps it.
        await Recitation.PlayClipAsync(MoedRecitation.PasukKey(perekId, pasukNum, clipStart, clipEnd, sectionId, rangeId), continuous: false,
            new RecitationSegment(perekId, perekPasukim, null, null,
                [(words[0].StartMs!.Value, words[^1].EndMs!.Value)])
            { SectionId = sectionId, RangeId = rangeId },
            resumeFromMs: words[0].StartMs!.Value);
    }

    /// <summary>Handles tap on pasuk — toggles selection if in selection mode.</summary>
    private async void OnPasukTapped(object? sender, TappedEventArgs e)
    {
#if ANDROID
        // On Android, taps are handled natively via LongPressBehavior.NativeTapped
        // — the same path the carousel readers take — so a long-press release
        // cannot retrigger the MAUI recognizer afterwards.
        await Task.CompletedTask;
        return;
#else
        LongPressBehavior.CancelAllPending();
        if (_gestureTiming.IsLongPressDebounced)
        {
            return;
        }

        if (e.Parameter is MoedDisplayRow row)
        {
            await HandlePasukTapAsync(row);
        }
#endif
    }

    /// <summary>
    /// Native tap handler fired by LongPressBehavior on Android — taps ride
    /// the same native Touch event the long-press behavior already hooks
    /// into, matching the other readers' Android pasuk handling.
    /// </summary>
    private async void OnPasukNativeTapped(object? sender, EventArgs e)
    {
        if (_gestureTiming.IsLongPressDebounced)
        {
            return;
        }

        if (sender is LongPressBehavior behavior &&
            behavior.AssociatedView?.BindingContext is MoedDisplayRow row)
        {
            await HandlePasukTapAsync(row);
        }
    }

    /// <summary>Handles right-click on pasuk — enters selection mode (Windows only).</summary>
    private void OnPasukRightClicked(object? sender, TappedEventArgs e)
    {
#if WINDOWS
        if (e.Parameter is MoedDisplayRow row)
        {
            ResetRecitationContext();
            var wasEmpty = _viewModel.SelectedPasukCount == 0;
            _viewModel.ToggleSelectedPasuk(row.PerekId, row.PasukNum, _viewModel.GetAnchorScope(row));
            UpdatePasukSelection();
            if (wasEmpty && _viewModel.SelectedPasukCount > 0)
            {
                SelectionHaptics.Trigger();
            }
        }
#endif
    }

    /// <summary>Handles pointer press — starts the Windows/desktop long-press timer.</summary>
    private void OnPasukPointerPressed(object? sender, PointerEventArgs e)
    {
        if (OperatingSystem.IsAndroid() || OperatingSystem.IsIOS() || OperatingSystem.IsMacCatalyst() || IsScrolling)
        {
            return;
        }

        _longPressTokenSource?.Cancel();
        _longPressTokenSource?.Dispose();
        _longPressTokenSource = new CancellationTokenSource();

        if (sender is Border border && border.BindingContext is MoedDisplayRow row)
        {
            _pressedPasuk = (row.PerekId, row.PasukNum, _viewModel.GetAnchorScope(row));
            _ = DetectLongPressAsync(_pressedPasuk, _longPressTokenSource.Token);
        }
    }

    /// <summary>Handles pointer release — cancels the long-press timer.</summary>
    private void OnPasukPointerReleased(object? sender, PointerEventArgs e)
    {
        _longPressTokenSource?.Cancel();
        _pressedPasuk = (-1, -1, null);
    }

    /// <summary>Detects a held pointer past the long-press duration.</summary>
    private async Task DetectLongPressAsync((int PerekId, int PasukNum, string? AnchorScope) pasuk, CancellationToken token)
    {
        try
        {
            await Task.Delay(ReaderGestureTiming.LongPressDurationMs, token);
            if (!token.IsCancellationRequested && _pressedPasuk == pasuk && !IsScrolling)
            {
                _gestureTiming.NoteLongPress();
                ResetRecitationContext();
                var wasEmpty = _viewModel.SelectedPasukCount == 0;
                _viewModel.ToggleSelectedPasuk(pasuk.PerekId, pasuk.PasukNum, pasuk.AnchorScope);
                MainThread.BeginInvokeOnMainThread(() =>
                {
                    UpdateSelectionBar();
                    if (wasEmpty && _viewModel.SelectedPasukCount > 0)
                    {
                        SelectionHaptics.Trigger();
                    }
                });
            }
        }
        catch (TaskCanceledException)
        {
            // Press was released before long press duration — ignore.
        }
    }

    /// <summary>Handles long press on pasuk via LongPressBehavior — enters selection mode.</summary>
    private void OnPasukLongPressed(object? sender, EventArgs e)
    {
#if ANDROID || IOS || MACCATALYST
        _gestureTiming.NoteLongPress();
        if (sender is LongPressBehavior behavior &&
            behavior.AssociatedView?.BindingContext is MoedDisplayRow row)
        {
            ResetRecitationContext();
            var wasEmpty = _viewModel.SelectedPasukCount == 0;
            _viewModel.ToggleSelectedPasuk(row.PerekId, row.PasukNum, _viewModel.GetAnchorScope(row));
            UpdateSelectionBar();
            if (wasEmpty && _viewModel.SelectedPasukCount > 0)
            {
                SelectionHaptics.Trigger();
            }
        }
#endif
    }

    /// <summary>Tracks scroll events to prevent long-press during scroll.</summary>
    private void OnPasukimScrolled(object? sender, ItemsViewScrolledEventArgs e)
    {
        _doubleTap.Reset();
        _gestureTiming.NoteScroll();
        _longPressTokenSource?.Cancel();
        _pressedPasuk = (-1, -1, null);
#if !ANDROID
        LongPressBehavior.CancelAllPending();
#endif
    }

    private async void OnPasukDoubleTapped(object? sender, TappedEventArgs e)
    {
#if !ANDROID
        if (_viewModel.SelectedPasukCount == 0 && e.Parameter is MoedDisplayRow row)
        {
            await OpenFocusedPasukAsync(row);
        }
#else
        await Task.CompletedTask;
#endif
    }

    private async void OnPasukKeyboardActivated(object? sender, TappedEventArgs e)
    {
        if (e.Parameter is not MoedDisplayRow row || row.Pasuk == null)
        {
            return;
        }

        if (_viewModel.SelectedPasukCount > 0)
        {
            await HandlePasukTapAsync(row);
        }
        else
        {
            await OpenFocusedPasukAsync(row);
        }
    }

    private async void OnPasukCopyActivated(object? sender, TappedEventArgs e)
    {
        string text;
        if (_viewModel.SelectedPasukCount > 0)
        {
            text = GetSelectedPesukimText();
        }
        else if (e.Parameter is MoedDisplayRow { Pasuk: { } pasuk } row)
        {
            var source = PerekDataService.Instance.GetPerekSource(row.PerekId) ?? string.Empty;
            text = $"{_viewModel.Heading}\n\n{source} {pasuk.PasukNumHeb}. {pasuk.Text}";
        }
        else
        {
            return;
        }

        if (!string.IsNullOrEmpty(text))
        {
            await Clipboard.SetTextAsync(text);
        }
    }

    private async Task OpenFocusedPasukAsync(MoedDisplayRow row)
    {
        var pasuk = row.Pasuk;
        if (pasuk == null || (_focusedPasuk == pasuk && _focusedPerekId == row.PerekId))
        {
            return;
        }

        // A row preview that is still playing keeps playing into the focused
        // view — its words highlight there live and the bar can pause it.
        ResetRecitationContext(stopPlayback: false);
        _focusedPasuk = pasuk;
        _focusedPerekId = row.PerekId;
        _focusedSectionId = row.SectionId;
        _focusedRangeId = row.RangeId;
        _focusedClipStart = row.ClipStartIndex;
        _focusedClipEnd = row.ClipEndIndex;
        // A double tap's first press paused this row's preview through the
        // shared toggle — opening its focused view resumes it.
        if (_recitation?.PlayerState is RecitationPlaybackState.Playing or RecitationPlaybackState.Paused or RecitationPlaybackState.Buffering &&
            Recitation.Cursor.ResumesOnPasukFocus(MoedRecitation.PasukKey(row),
                _recitation.PlayerState == RecitationPlaybackState.Playing))
        {
            Recitation.ResumePlayback();
        }
        else if (RecitationAvailable &&
            Recitation.Cursor.PlayingKey != MoedRecitation.PasukKey(row) &&
            CanPlayFocusedPasuk)
        {
            _ = PlayPasukRecitationAsync(row);
        }
        // The focused view names the moed and, when the row belongs to a
        // labelled section, the reading it came from.
        var sectionLabel = _viewModel.Unit?.Sections
            .FirstOrDefault(s => s.Id == row.SectionId)?.Label;
        FocusedPasukOverlay.SourceText = string.IsNullOrEmpty(sectionLabel)
            ? _viewModel.Heading
            : $"{_viewModel.Heading} · {sectionLabel}";
        FocusedPasukOverlay.IsVisible = true;
        FocusedPasukOverlay.EnterDesktopFocusScope();
        MoedRowsCollection.InputTransparent = true;
        AutomationProperties.SetExcludedWithChildren(MoedRowsCollection, true);
        RefreshFocusedRecitation();
        FocusedPasukOverlay.PerushimSource = _viewModel.GetPerushimForRow(row.PerekId, pasuk.PasukNum);
        UpdateSelectionBar();
        try
        {
            var unit = _viewModel.Unit;
            if (unit != null)
            {
                await _viewModel.LoadPerushimAsync(unit);
            }
            if (_focusedPasuk == pasuk && _focusedPerekId == row.PerekId)
            {
                FocusedPasukOverlay.PerushimSource = _viewModel.GetPerushimForRow(row.PerekId, pasuk.PasukNum);
            }
        }
        #pragma warning disable S2221 // Deliberate failure boundary: focused-commentary refresh is best-effort
        catch (Exception ex) { System.Diagnostics.Debug.WriteLine($"Focused commentaries: {ex.Message}"); } //NOSONAR — focused-commentary refresh is best-effort.
        #pragma warning restore S2221
    }

    private void RefreshFocusedRecitation()
    {
        _focusedWordSpans.Clear();
        if (_focusedPasuk is not { } pasuk || _viewModel.Unit == null || _focusedPerekId <= 0)
        {
            FocusedPasukOverlay.PlayButtonVisible = false;
            return;
        }

        FocusedPasukOverlay.PlayButtonVisible = RecitationAvailable;
        FocusedPasukOverlay.PlayButtonEnabled = CanPlayFocusedPasuk;
        var perekPasukim = _viewModel.GetLoadedPasukim(_focusedPerekId);
        var track = RecitationService.Instance.GetTrack(_focusedPerekId);
        var canPlayWords = RecitationAvailable && RecitationService.Instance.HasAudio(_focusedPerekId) &&
            track?.AlignmentStatus == "ready" && perekPasukim != null && track.Matches(perekPasukim);
        FocusedPasukOverlay.HintText = canPlayWords ? "הקישו על מילה כדי לשמוע אותה." : "";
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
                    // Display masking only — word/segment indexes stay canonical
                    // so tapped-word recitation keeps its timing alignment.
                    _ => DivineNameMasking.MaskText(
                        TaamimVariants.SegmentDisplayValue(pasuk, i))
                }
            };
            // The focused pasuk is the row's clipped segment list — a word's
            // canonical 1-based index is the clipped index + the clip start.
            var word = track!.GetWord(pasuk.PasukNum, i + 1 + _focusedClipStart);
            if (word != null)
            {
                _focusedWordSpans[word.Segment] = span;
                var reciting = ReferenceEquals(_recitingPasuk, pasuk) && _recitingWord == word;
                span.TextColor = reciting ? Pasuk.RecitingText : Pasuk.QriTextColor;
                span.BackgroundColor = reciting ? Pasuk.RecitingBackgroundDefault : null;
                var tap = new TapGestureRecognizer();
                var perekId = _focusedPerekId;
                tap.Tapped += async (_, _) => await Recitation.PlayClipAsync(
                    $"word:{perekId}:{word.Pasuk}:{_focusedSectionId}:{_focusedRangeId}:{word.Segment}", continuous: false,
                    new RecitationSegment(perekId, perekPasukim!, word.StartMs, word.EndMs, null)
                    { SectionId = _focusedSectionId, RangeId = _focusedRangeId },
                    resumeFromMs: word.StartMs);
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

    /// <summary>
    /// The focused-view headphones action plays the row's range clip — offered
    /// while the perek track can bound it (timings ready).
    /// </summary>
    private bool CanPlayFocusedPasuk => _focusedPasuk != null && _focusedPerekId > 0 &&
        RecitationAvailable &&
        RecitationService.Instance.GetTrack(_focusedPerekId) is { AlignmentStatus: "ready" } focusedTrack &&
        _viewModel.GetLoadedPasukim(_focusedPerekId) is { } focusedPasukim &&
        focusedTrack.Matches(focusedPasukim) &&
        RecitationRangePlanner.WordsForClippedRow(focusedTrack, _focusedPasuk.PasukNum,
            _focusedClipStart, _focusedClipEnd).Any(w => w.StartMs != null && w.EndMs != null);

    private async void OnFocusedPlayClicked(object? sender, EventArgs e)
    {
        if (_focusedPasuk != null && _focusedPerekId > 0)
        {
            await PlayPasukRecitationAsync(_focusedPerekId, _focusedPasuk.PasukNum,
                _focusedClipStart, _focusedClipEnd, _focusedSectionId, _focusedRangeId);
        }
    }

    /// <summary>Whether every selected row's perek track can bound a verses clip.</summary>
    private bool CanPlaySelectedPasukim()
    {
        var selected = _viewModel.SelectedPasukim;
        if (selected.Count == 0)
        {
            return false;
        }
        return selected.GroupBy(s => s.PerekId).All(g =>
            RecitationService.Instance.GetTrack(g.Key) is { AlignmentStatus: "ready" } track &&
            _viewModel.GetLoadedPasukim(g.Key) is { } pasukim && track.Matches(pasukim));
    }

    /// <summary>Whether any perek the moed reads has a downloaded recording.</summary>
    private bool CanPlayUnit => _viewModel.Unit is { } unit &&
        MoedUnitText.PerekIdsForUnit(unit).Any(id => RecitationService.Instance.HasAudio(id));

    private async void OnSelectionRecitationClicked(object? sender, EventArgs e)
    {
        // Playback the recitation controls themselves issued toggles pause and
        // resume — a tapped word preview is a bookmark, not the bar's playback
        // (#2157), so Play during one starts moed playback at that word instead.
        if (Recitation.Cursor.BarIssued && Recitation.ToggleBarPlayback())
        {
            return;
        }
        if (_viewModel.Unit is null)
        {
            return;
        }

        if (_unitRecitationSelection || Recitation.Cursor.PlayingKey != null ||
            (_focusedPasuk == null && _viewModel.SelectedPasukim.Count == 0))
        {
            await PlayUnitRecitationAsync();
            return;
        }

        if (_focusedPasuk != null && _focusedPerekId > 0)
        {
            OnFocusedPlayClicked(sender, e);
            return;
        }

        var segments = _viewModel.PlanSegmentsForSelection();
        if (segments.Count == 0)
        {
            return;
        }

        await Recitation.PlayPlanAsync(
            $"verses:{string.Join(';', segments.Select(s => s.PerekId))}", continuous: false, segments);
    }

    /// <summary>
    /// Whole-moed playback: the shared planner clips each perek the moed's
    /// ordered section ranges cover to its pasuk/segment bounds via word
    /// timings when the track is aligned.
    /// </summary>
    private async Task PlayUnitRecitationAsync()
    {
        if (_viewModel.Unit is not { } unit)
        {
            return;
        }

        var segments = _viewModel.PlanSegmentsForUnit(unit);
        if (segments.Count == 0)
        {
            return;
        }

        await Recitation.PlayPlanAsync($"moed:{unit.Id}", continuous: true, segments);
    }

    /// <summary>Updates the selection bar after selection change.</summary>
    private void UpdatePasukSelection() => UpdateSelectionBar();

    private void UpdateSelectionBar()
    {
        if (_viewModel == null)
        {
            return;
        }

        var count = _viewModel.SelectedPasukCount;
        var focused = _focusedPasuk != null;
        var isSelectionMode = ReaderSurfaceState.ShowsSelectionBar(count, _unitRecitationSelection,
            focused, Recitation.Cursor.PlayingKey != null);
        var ordinarySelection = count > 0 && !_unitRecitationSelection && _focusedPasuk == null;
        SelectionBar.SetSelectionActionsVisible(ordinarySelection);
        SelectionBar.SetRecitationVisible(RecitationAvailable);
        var recitationEnabled = !Recitation.Busy && _viewModel.Unit != null &&
            (Recitation.Cursor.PlayingKey != null || _unitRecitationSelection || CanPlayFocusedPasuk ||
                CanPlaySelectedPasukim());
        var recitationVisual =
            RecitationPlayerState == RecitationPlaybackState.Playing && Recitation.Cursor.BarIssued
                ? ReaderSelectionBar.RecitationVisual.Pause
                : RecitationPlayerState is RecitationPlaybackState.Playing or RecitationPlaybackState.Paused or RecitationPlaybackState.Buffering
                    ? ReaderSelectionBar.RecitationVisual.Resume : ReaderSelectionBar.RecitationVisual.Play;
        var hint = Recitation.Busy ? "טוען את הקלטת המועד..." :
            !_viewModel.HasCurrentUnitRecitation ? "אין הקלטה למועד זה - הורידו את הקלטות הספר בהעדפות" :
            recitationEnabled ? "הקראה" : "הקראת מילים ופסוקים אינה זמינה";
        SelectionBar.SetRecitationState(recitationEnabled, recitationVisual, hint);

        Shell.SetNavBarIsVisible(this, false);
        ReaderToolbar.IsVisible = !ExitFullScreenButton.IsVisible;
        (Shell.Current as AppShell)?.SetPageNavHidden(this, isSelectionMode);
        Shell.SetBackButtonBehavior(this, new BackButtonBehavior { IsVisible = true });
        if (isSelectionMode)
        {
            var primary = (Color)Microsoft.Maui.Controls.Application.Current!.Resources["Primary"];
            Shell.SetBackgroundColor(this, primary);
            ReaderToolbar.BackgroundColor = primary;
        }
        else
        {
            this.SetAppThemeColor(Shell.BackgroundColorProperty, SharedTopBar.BandLight, SharedTopBar.BandDark);
            ReaderToolbar.SetAppThemeColor(VisualElement.BackgroundColorProperty, SharedTopBar.BandLight, SharedTopBar.BandDark);
        }
        NormalNavigationBar.BarVisible = !isSelectionMode;
        NormalNavigationBar.RefreshBackState();
        SelectionBar.IsVisible = isSelectionMode;
        SelectionBar.SetCount(count);
    }

    private void ClearAllSelections()
    {
        // Closing the focused pasuk keeps playback going (the bar is still
        // visible); leaving selection or moed mode stops it.
        ResetRecitationContext(stopPlayback: _focusedPasuk == null);
        _viewModel.ClearSelected();
        UpdateSelectionBar();
    }

    private void OnSelectionBackClicked(object? sender, EventArgs e)
    {
        ClearAllSelections();
    }

    private async void OnSelectionShareClicked(object? sender, EventArgs e)
    {
        var text = GetSelectedPesukimText();
        if (!string.IsNullOrEmpty(text))
        {
            var selected = _viewModel.GetSelectedPesukim()
                .Select(item => (item.PerekId, PasukNumber: item.Pasuk.PasukNum))
                .ToList();
            var occurrence = _viewModel.GetFirstSelectedReadingOccurrence();
            var linkSelection = occurrence is { } first
                ? new List<(int PerekId, int PasukNumber)> { (first.PerekId, first.PasukNum) }
                : selected;
            var url = ScriptureShareLinkBuilder.ForReadingSelection(
                "מועדים", _viewModel.Unit?.Slug, linkSelection, occurrence?.AnchorScope);
            await Share.RequestAsync(new ShareTextRequest
            {
                Text = ScriptureShareLinkBuilder.AppendToSharedText(text, url),
                Title = _viewModel.Heading,
            });
        }
    }

    private async void OnSelectionCopyClicked(object? sender, EventArgs e)
    {
        var text = GetSelectedPesukimText();
        if (string.IsNullOrEmpty(text))
        {
            return;
        }

        await Clipboard.SetTextAsync(text);
        SelectionHaptics.Trigger();
        // Inline feedback: the bar flashes the clipboard-checkmark glyph.
        await SelectionBar.FlashCopiedAsync();
    }

    private string GetSelectedPesukimText()
    {
        var selected = _viewModel.GetSelectedPesukim();
        if (selected.Count == 0)
        {
            return string.Empty;
        }

        // Shared text names each pasuk's canonical source for the recipient.
        var lines = selected.Select(item =>
            $"{PerekDataService.Instance.GetPerekSource(item.PerekId) ?? string.Empty} {item.Pasuk.PasukNumHeb}. {item.Pasuk.Text}");
        return $"{_viewModel.Heading}\n\n{string.Join("\n", lines)}";
    }
}
