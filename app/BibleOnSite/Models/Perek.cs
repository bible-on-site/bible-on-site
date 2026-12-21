using System.ComponentModel;

namespace BibleOnSite.Models;

/// <summary>
/// Represents a Perek (chapter) in the 929 learning cycle.
/// Implements INotifyPropertyChanged for Pasukim so the UI updates
/// when pasukim are lazy-loaded after the carousel view renders.
/// </summary>
public class Perek : INotifyPropertyChanged
{
    // Codacy: S3264 false positive — event IS invoked via OnPropertyChanged() below.
#pragma warning disable S3264 // Events should be invoked
    public event PropertyChangedEventHandler? PropertyChanged;
#pragma warning restore S3264

    private void OnPropertyChanged(string propertyName) =>
        PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(propertyName));

    /// <summary>
    /// Unique identifier for this perek in the 929 cycle (1-929).
    /// </summary>
    public int PerekId { get; set; }

    /// <summary>
    /// The additional marker for split books (e.g., 1 for שמואל א, 2 for שמואל ב, 70 for עזרא, 50 for נחמיה).
    /// Null for books without splits.
    /// </summary>
    public int? Additional { get; set; }

    /// <summary>
    /// The Gregorian date for this perek (yyyy-MM-dd format).
    /// </summary>
    public required string Date { get; set; }

    /// <summary>
    /// Whether this perek has an audio recording available.
    /// </summary>
    public bool HasRecording { get; set; }

    /// <summary>
    /// Header/title text for this perek.
    /// </summary>
    public string Header { get; set; } = string.Empty;

    /// <summary>
    /// The Hebrew date string (formatted for display).
    /// </summary>
    public required string HebDate { get; set; }

    /// <summary>
    /// The Hebrew date in numeric format YYYYMMDD for comparison.
    /// </summary>
    public int HebDateNumeric { get; set; }

    /// <summary>
    /// The perek number within the sefer.
    /// </summary>
    public int PerekNumber { get; set; }

    /// <summary>
    /// The ID of the sefer this perek belongs to.
    /// </summary>
    public int SeferId { get; set; }

    /// <summary>
    /// The Hebrew name of the sefer.
    /// </summary>
    public required string SeferName { get; set; }

    /// <summary>
    /// The English transliteration name of the sefer.
    /// </summary>
    public required string SeferTanahUsName { get; set; }

    /// <summary>
    /// The tzeis hakochavim (nightfall) time for this date (HH:mm:ss format).
    /// </summary>
    public required string Tseit { get; set; }

    /// <summary>
    /// The count of articles available for this perek.
    /// </summary>
    public int ArticlesCount { get; set; }

    /// <summary>
    /// The pasukim (verses) within this perek.
    /// Setter raises PropertyChanged so the UI rebinds when pasukim are lazy-loaded.
    /// </summary>
    private bool _isOffscreenCarouselPage = true;

    /// <summary>
    /// Neighbour carousel pages stay out of the accessibility tree: they are off
    /// screen, and every XCTest snapshot would otherwise serialize them too.
    /// </summary>
    public bool IsOffscreenCarouselPage
    {
        get => _isOffscreenCarouselPage;
        set
        {
            if (_isOffscreenCarouselPage == value) { return; }
            _isOffscreenCarouselPage = value;
            OnPropertyChanged(nameof(IsOffscreenCarouselPage));
        }
    }

    private List<Pasuk> _pasukim = new();
    public List<Pasuk> Pasukim
    {
        get => _pasukim;
        set
        {
            _pasukim = value;
            OnPropertyChanged(nameof(Pasukim));
        }
    }

    /// <summary>Editorial illustrations attached to this perek in editorial order.</summary>
    private IReadOnlyList<PerekIllustration> _illustrations = [];
    public IReadOnlyList<PerekIllustration> Illustrations
    {
        get => _illustrations;
        set
        {
            _illustrations = value;
            OnPropertyChanged(nameof(Illustrations));
        }
    }

    /// <summary>
    /// Persisted canonical reading metric for the whole chapter (issue #2607);
    /// attached lazily from the packaged sqlite. Null when the pack predates
    /// the metric tables — the badge simply hides.
    /// </summary>
    private ReadingMetric? _readingMetric;
    public ReadingMetric? ReadingMetric
    {
        get => _readingMetric;
        set
        {
            _readingMetric = value;
            OnPropertyChanged(nameof(ReadingMetric));
            OnPropertyChanged(nameof(ReadingTimeBadge));
        }
    }

    /// <summary>Ordered pasuk word counts for word-weighted reading position.</summary>
    private IReadOnlyList<ReadingProgressUnit> _progressUnits = [];
    public IReadOnlyList<ReadingProgressUnit> ProgressUnits
    {
        get => _progressUnits;
        set
        {
            _progressUnits = value;
            OnPropertyChanged(nameof(ProgressUnits));
        }
    }

    /// <summary>"זמן קריאה משוער: X" badge text or null when nothing to show.</summary>
    public string? ReadingTimeBadge =>
        Helpers.ReadingTimeFormatter.FormatReadingTimeLabel(ReadingMetric?.EstimatedSeconds);

    /// <summary>Creates independent reading state for a page on the navigation stack.</summary>
    public Perek CreateReaderCopy() => new()
    {
        PerekId = PerekId,
        Additional = Additional,
        Date = Date,
        HasRecording = HasRecording,
        Header = Header,
        HebDate = HebDate,
        HebDateNumeric = HebDateNumeric,
        PerekNumber = PerekNumber,
        SeferId = SeferId,
        SeferName = SeferName,
        SeferTanahUsName = SeferTanahUsName,
        Tseit = Tseit,
        ArticlesCount = ArticlesCount,
        Illustrations = Illustrations,
        ReadingMetric = ReadingMetric,
        ProgressUnits = ProgressUnits
    };
}
