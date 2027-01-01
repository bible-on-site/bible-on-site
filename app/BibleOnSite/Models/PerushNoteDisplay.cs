using CommunityToolkit.Mvvm.ComponentModel;

namespace BibleOnSite.Models;

/// <summary>
/// Perush name + its note contents for display under a pasuk.
/// Used to render commentary inline with the text.
/// </summary>
public partial class PerushNoteDisplay : ObservableObject
{
    /// <summary>Hebrew name of the commentary (e.g. רש"י).</summary>
    public required string PerushName { get; set; }

    /// <summary>
    /// Commentary id — kept on the display so a search hit can re-identify the
    /// exact perush after notes were grouped and combined for rendering (#2078).
    /// </summary>
    public int PerushId { get; set; }

    /// <summary>
    /// Persisted reading metric for this perush's notes on the current perek
    /// (issue #2607); null when the notes pack predates the metric tables.
    /// </summary>
    [ObservableProperty]
    [NotifyPropertyChangedFor(nameof(ReadingTimeBadge))]
    private ReadingMetric? _readingMetric;

    /// <summary>"זמן קריאה משוער: X" badge text or null when nothing to show.</summary>
    public string? ReadingTimeBadge =>
        Helpers.ReadingTimeFormatter.FormatReadingTimeLabel(ReadingMetric?.EstimatedSeconds);

    /// <summary>Loads only this source and verse when its native cell is realized.</summary>
    public Func<Task<List<string>>>? ContentLoader { get; set; }

    /// <summary>List of note contents for this perush on this pasuk.</summary>
    public List<string> NoteContents { get; set; } = new();

    /// <summary>Combined HTML content for display (notes joined).</summary>
    public string DisplayContent => NoteContents.Count == 0
        ? string.Empty
        : string.Join(" ", NoteContents);
}
