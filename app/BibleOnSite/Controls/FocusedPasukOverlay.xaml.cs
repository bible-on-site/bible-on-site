using System.Collections;
using BibleOnSite.Helpers;
using BibleOnSite.Services;

namespace BibleOnSite.Controls;

/// <summary>
/// The reader's focused-pasuk overlay shared by the perek and parasha readers:
/// the pasuk source + text + recitation hint header and the pasuk's perushim
/// list with the IsContentReady flicker gate (#2451). The page owns the data —
/// it sets the pasuk text (including word-tap spans on <see cref="PasukText"/>)
/// and the perushim items, and answers <see cref="PlayRequested"/>.
/// </summary>
#pragma warning disable S2333 // MAUI XAML generates the other partial declaration.
public partial class FocusedPasukOverlay : Grid
#pragma warning restore S2333
{
#if WINDOWS
    private readonly PopupFocusScope _focusScope;
#endif

    /// <summary>קריינות play button tapped — the page starts pasuk playback.</summary>
#pragma warning disable S3264 // Subscribed by the reader pages' code-behind; Codacy's per-file analysis misses them.
    public event EventHandler? PlayRequested;
#pragma warning restore S3264

    /// <summary>Desktop close button pressed — the page owns the same teardown as Back/Escape.</summary>
    public event EventHandler? CloseRequested;

    /// <summary>
    /// The pasuk text label — the page sets FormattedText with per-word
    /// tap gestures when word-level recitation is available.
    /// </summary>
    public Label PasukText => PasukTextLabel;

    public FocusedPasukOverlay()
    {
        DebugLog.Write("[Startup] FocusedPasukOverlay InitializeComponent");
        InitializeComponent();
#if WINDOWS
        CloseButton.IsVisible = true;
        _focusScope = new PopupFocusScope(this, CloseButton);
#endif
        DebugLog.Write("[Startup] FocusedPasukOverlay constructed");
    }

    /// <summary>Header text — the focused pasuk's full source (sefer/perek/pasuk).</summary>
    public string? SourceText
    {
        get => SourceLabel.Text;
        set => SourceLabel.Text = value;
    }

    /// <summary>Recitation hint under the pasuk text; empty hides it.</summary>
    public string HintText
    {
        get => RecitationHintLabel.Text ?? string.Empty;
        set
        {
            RecitationHintLabel.Text = value;
            RecitationHintLabel.IsVisible = !string.IsNullOrEmpty(value);
        }
    }

    /// <summary>The pasuk's perushim rows.</summary>
    public IEnumerable? PerushimSource
    {
        get => PerushimList.ItemsSource;
        set => PerushimList.ItemsSource = value;
    }

    private bool _playButtonVisible;

    /// <summary>Shows/hides the קריינות play button (hidden = no recording).</summary>
    public bool PlayButtonVisible
    {
        get => _playButtonVisible;
        set
        {
            _playButtonVisible = value;
            PlayButton.IsVisible = value && !PlayButtonBusy;
        }
    }

    /// <summary>
    /// Swaps the play button for a spinner while its tap's request downloads
    /// (#3704) — the button's enabled state is untouched meanwhile.
    /// </summary>
    public bool PlayButtonBusy
    {
        get => PlaySpinner.IsVisible;
        set
        {
            PlaySpinner.IsVisible = value;
            PlayButton.IsVisible = _playButtonVisible && !value;
        }
    }

    /// <summary>Enables/dims the קריינות play button.</summary>
    public bool PlayButtonEnabled
    {
        get => PlayButton.IsEnabled;
        set
        {
            PlayButton.IsEnabled = value;
            PlayButton.Opacity = value ? 1 : 0.4;
        }
    }

    /// <summary>Moves Windows keyboard focus into the transient reading surface.</summary>
    internal void EnterDesktopFocusScope()
    {
#if WINDOWS
        _focusScope.Entered();
#endif
    }

    /// <summary>Restores the row focus captured before this surface opened.</summary>
    internal void ExitDesktopFocusScope()
    {
#if WINDOWS
        _focusScope.Exited();
#endif
    }

    private void OnPlayClicked(object? sender, EventArgs e) =>
        PlayRequested?.Invoke(this, EventArgs.Empty);

    private void OnCloseClicked(object? sender, EventArgs e) =>
        CloseRequested?.Invoke(this, EventArgs.Empty);

    /// <summary>
    /// Links inside rendered note content: /929/ targets navigate natively,
    /// /pedia/ slugs open the Tanahpedia entry page, the rest open in the
    /// browser (#1227).
    /// </summary>
    private async void OnContentLinkTapped(object? sender, LinkTappedEventArgs e)
    {
        e.Handled = true;
        try
        {
            await AppLinkHelper.FollowHtmlLinkAsync(e.Url, Launcher.Default, ShellAppNavigator.Instance);
        }
        #pragma warning disable S2221 // Deliberate failure boundary: link navigation/launcher failure must not crash the reader
        catch (Exception ex) //NOSONAR — link navigation/launcher failure must not crash the reader.
        {
            #pragma warning restore S2221
            // async void - an unhandled navigation/launcher exception is a crash.
            Console.Error.WriteLine($"Content link navigation failed for {e.Url}: {ex}");
        }
    }
}
