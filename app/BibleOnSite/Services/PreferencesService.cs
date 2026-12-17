using BibleOnSite.Helpers;
using BibleOnSite.Models;

namespace BibleOnSite.Services;

/// <summary>
/// Enum representing which perek to load on app startup.
/// </summary>
public enum PerekToLoad
{
    Todays = 0,
    LastLearnt = 1
}

/// <summary>
/// Android-only override for the visible in-app Back/Up control (#2467).
/// PlatformDefault and Hide both rely on system Back on Android; Show
/// duplicates it in the app chrome. Other platforms ignore the value —
/// the Android choice must not leak into iOS/Windows behavior.
/// </summary>
public enum InAppBackButtonPreference
{
    PlatformDefault = 0,
    Show = 1,
    Hide = 2
}

/// <summary>
/// Service for managing user preferences.
/// Uses IPreferencesStorage abstraction for testability.
/// </summary>
public class PreferencesService
{
    private static PreferencesService? _instance;
    private static readonly object _lock = new();

    /// <summary>
    /// Gets the singleton instance. For MAUI apps, Initialize should be called first.
    /// For testing, use CreateForTesting instead.
    /// </summary>
    public static PreferencesService Instance
    {
        get
        {
            if (_instance == null)
            {
                throw new InvalidOperationException(
                    "PreferencesService not initialized. Call Initialize() first or use CreateForTesting().");
            }
            return _instance;
        }
    }

    /// <summary>
    /// Initializes the singleton with the provided storage implementation.
    /// Call this once at app startup.
    /// </summary>
    public static void Initialize(IPreferencesStorage storage) =>
        Initialize(storage, null);

    /// <summary>
    /// Initializes the singleton with bookmark names stored in the supplied app-data file.
    /// </summary>
    public static void Initialize(IPreferencesStorage storage, string? bookmarkNamesPath)
    {
        lock (_lock)
        {
            _instance ??= new PreferencesService(storage, bookmarkNamesPath);
        }
    }

    /// <summary>
    /// Creates a new instance for testing purposes. Does not affect the singleton.
    /// </summary>
    public static PreferencesService CreateForTesting(IPreferencesStorage storage) =>
        CreateForTesting(storage, null);

    /// <summary>
    /// Creates a file-backed test instance. Does not affect the singleton.
    /// </summary>
    public static PreferencesService CreateForTesting(IPreferencesStorage storage, string? bookmarkNamesPath)
    {
        return new PreferencesService(storage, bookmarkNamesPath);
    }

    /// <summary>
    /// Resets the singleton instance. Only for testing.
    /// </summary>
    internal static void ResetForTesting()
    {
        lock (_lock)
        {
            _instance = null;
        }
    }

    // Preference storage keys. Synced keys are internal: PreferencesSyncService
    // keys its cloud-merge registry by these exact names (#1095).
    internal const string InlineCommentaryLimitKey = "inlineCommentaryLimit";
    private int _inlineCommentaryLimit = 5;

    public int InlineCommentaryLimit
    {
        get => _inlineCommentaryLimit;
        set
        {
            var normalized = Math.Clamp(value, 1, 100);
            if (_inlineCommentaryLimit == normalized) { return; }
            _inlineCommentaryLimit = normalized;
            _storage.Set(InlineCommentaryLimitKey, normalized);
            OnPreferencesChanged();
        }
    }

    internal const string FontFactorKey = "fontFactor";
    internal const string ReadingLetterSpacingKey = "readingLetterSpacing";
    internal const string PasukFontPercentKey = "pasukFontPercent";
    internal const string PerushFontPercentKey = "perushFontPercent";
    internal const string ArticleFontPercentKey = "articleFontPercent";
    internal const string LastLearntPerekKey = "lastLearntPerek";
    internal const string PerekToLoadKey = "perekToLoad";
    internal const string BookmarkedPerakimKey = "bookmarkedPerakim";
    // Names travel beside the legacy ID array instead of changing that array's
    // shape: older clients keep reading and writing bookmarkedPerakim as int[].
    internal const string BookmarkedPerekNamesKey = "bookmarkedPerekNames";
    internal const string MasoraMenuEnabledKey = "masoraMenuEnabled";
    internal const string TaamimModeKey = "taamimMode";
    internal const string AliyahCustomKey = "aliyahCustom";
    internal const string HaftaraCustomKey = "haftaraCustom";
    // Deliberately NOT synced (#1095): an Android-only device override that
    // must never leak to other platforms.
    private const string InAppBackButtonKey = "inAppBackButton";

    // Deliberately NOT synced (#1095): a Windows-only device override that
    // must never leak to other platforms.
    private const string AlwaysOnTopKey = "alwaysOnTop";

    // הסתר שם השם — stored values mirror the website's divineNameMasking
    // settings (same option spellings), so the policy stays portable.
    internal const string DivineNameMaskingEnabledKey = "divineNameMaskingEnabled";
    internal const string DivineNameMaskElohimKey = "divineNameMaskElohim";
    internal const string DivineNameMaskElohimCustomKey = "divineNameMaskElohimCustom";
    internal const string DivineNameMaskYhwhKey = "divineNameMaskYhwh";
    internal const string DivineNameMaskYhwhCustomKey = "divineNameMaskYhwhCustom";
    internal const string DivineNameMaskElKey = "divineNameMaskEl";
    internal const string DivineNameMaskShaddaiKey = "divineNameMaskShaddai";
    internal const string DivineNameMaskShaddaiCustomKey = "divineNameMaskShaddaiCustom";

    private const int MaxDivineNameCustomLength = 40;

    internal static readonly IReadOnlyDictionary<string, DivineNameMaskOption> MaskOptionNames =
        new Dictionary<string, DivineNameMaskOption>(StringComparer.OrdinalIgnoreCase)
        {
            ["asis"] = DivineNameMaskOption.AsIs,
            ["elokim"] = DivineNameMaskOption.Elokim,
            ["hyphen"] = DivineNameMaskOption.Hyphen,
            ["heh"] = DivineNameMaskOption.Heh,
            ["dalet"] = DivineNameMaskOption.Dalet,
            ["custom"] = DivineNameMaskOption.Custom,
        };

    internal static string MaskOptionName(DivineNameMaskOption option) => option switch
    {
        DivineNameMaskOption.AsIs => "asis",
        DivineNameMaskOption.Elokim => "elokim",
        DivineNameMaskOption.Hyphen => "hyphen",
        DivineNameMaskOption.Heh => "heh",
        DivineNameMaskOption.Dalet => "dalet",
        _ => "custom",
    };

    /// <summary>The options each name allows; out-of-set values fall back to the default.</summary>
    private static readonly DivineNameMaskOption[] ElohimOptions =
        [DivineNameMaskOption.AsIs, DivineNameMaskOption.Elokim, DivineNameMaskOption.Hyphen, DivineNameMaskOption.Custom];
    private static readonly DivineNameMaskOption[] YhwhOptions =
        [DivineNameMaskOption.Heh, DivineNameMaskOption.Dalet, DivineNameMaskOption.Custom];
    private static readonly DivineNameMaskOption[] ElOptions =
        [DivineNameMaskOption.AsIs, DivineNameMaskOption.Hyphen];
    private static readonly DivineNameMaskOption[] ShaddaiOptions =
        [DivineNameMaskOption.AsIs, DivineNameMaskOption.Hyphen, DivineNameMaskOption.Custom];


    internal const string QriynotEnabledKey = "qriynotEnabled";
    private bool _qriynotEnabled = true;

    /// <summary>
    /// Global קריינות switch (העדפות → על הפרק). Default on for new and upgraded
    /// installations — an unset preference resolves to enabled, while a stored
    /// explicit choice (including off) is honored (#2472).
    /// </summary>
    public bool QriynotEnabled
    {
        get => _qriynotEnabled;
        set
        {
            if (_qriynotEnabled == value)
            {
                return;
            }

            _qriynotEnabled = value;
            _storage.Set(QriynotEnabledKey, value);
            OnPreferencesChanged();
        }
    }

    internal const string RecitationSpeedKey = "recitationSpeed";
    internal const string RecitationVolumeKey = "recitationVolume";
    internal const string LessonsVolumeKey = "lessonsVolume";
    internal const string EffectsVolumeKey = "effectsVolume";
    internal const string RecitationVersePauseMsKey = "recitationVersePauseMs";
    internal const string RecitationAutoScrollKey = "recitationAutoScroll";

    private double _recitationSpeed = 1;
    private double _recitationVolume = 1;
    private double _lessonsVolume = 1;
    private double _effectsVolume = 1;
    private double _recitationVersePauseMs = -1;
    private bool _recitationAutoScroll = true;
    // A negative pause preserves the original recording; custom pauses are wall-clock milliseconds.
    public double RecitationSpeed
    {
        get => _recitationSpeed;
        set => SetAudioValue(ref _recitationSpeed, RecitationSpeedKey, Normalize(value, 1, 0.5, 2));
    }
    public double RecitationVolume
    {
        get => _recitationVolume;
        set => SetAudioValue(ref _recitationVolume, RecitationVolumeKey, Normalize(value, 1, 0, 1));
    }
    /// <summary>Recorded-lesson playback volume (article audio/video), independent of קריינות.</summary>
    public double LessonsVolume
    {
        get => _lessonsVolume;
        set => SetAudioValue(ref _lessonsVolume, LessonsVolumeKey, Normalize(value, 1, 0, 1));
    }
    /// <summary>Sound-effects volume, independent of speech playback.</summary>
    public double EffectsVolume
    {
        get => _effectsVolume;
        set => SetAudioValue(ref _effectsVolume, EffectsVolumeKey, Normalize(value, 1, 0, 1));
    }
    public double RecitationVersePauseMs
    {
        get => _recitationVersePauseMs;
        set => SetAudioValue(ref _recitationVersePauseMs, RecitationVersePauseMsKey, Normalize(value, -1, -1, 5000));
    }

    /// <summary>Keep the spoken pasuk in view during קריינות. Missing legacy settings default on (#3890).</summary>
    public bool RecitationAutoScroll
    {
        get => _recitationAutoScroll;
        set
        {
            if (_recitationAutoScroll == value) { return; }
            _recitationAutoScroll = value;
            _storage.Set(RecitationAutoScrollKey, value);
            OnPreferencesChanged();
        }
    }
    private static double Normalize(double value, double fallback, double min, double max) =>
        double.IsFinite(value) ? Math.Clamp(value, min, max) : fallback;
    private void SetAudioValue(ref double field, string key, double value)
    {
        if (Math.Abs(field - value) < 0.000001) { return; }
        field = value;
        _storage.Set(key, value);
        OnPreferencesChanged();
    }

    #region הסתר שם השם

    // #2404: masking ships enabled with אל → א-ל; explicit stored false/asis
    // choices are still honored on Load.
    private bool _divineNameMaskingEnabled = true;
    private DivineNameMaskOption _divineNameMaskElohim = DivineNameMaskOption.Hyphen;
    private string _divineNameMaskElohimCustom = "";
    private DivineNameMaskOption _divineNameMaskYhwh = DivineNameMaskOption.Heh;
    private string _divineNameMaskYhwhCustom = "";
    private DivineNameMaskOption _divineNameMaskEl = DivineNameMaskOption.Hyphen;
    private DivineNameMaskOption _divineNameMaskShaddai = DivineNameMaskOption.AsIs;
    private string _divineNameMaskShaddaiCustom = "";

    /// <summary>
    /// הסתר שם השם master toggle — independent of the per-name choices, which
    /// keep their stored values while masking is off.
    /// </summary>
    public bool DivineNameMaskingEnabled
    {
        get => _divineNameMaskingEnabled;
        set
        {
            if (_divineNameMaskingEnabled == value)
            {
                return;
            }
            _divineNameMaskingEnabled = value;
            _storage.Set(DivineNameMaskingEnabledKey, value);
            OnMaskingChanged();
        }
    }

    /// <summary>אלהים display option (asis/elokim/hyphen/custom).</summary>
    public DivineNameMaskOption DivineNameMaskElohim
    {
        get => _divineNameMaskElohim;
        set => SetMaskOption(ref _divineNameMaskElohim, value, ElohimOptions,
            DivineNameMaskOption.Hyphen, DivineNameMaskElohimKey);
    }

    /// <summary>Custom replacement text for אלהים when "אחר" is chosen.</summary>
    public string DivineNameMaskElohimCustom
    {
        get => _divineNameMaskElohimCustom;
        set => SetMaskCustom(ref _divineNameMaskElohimCustom, value, DivineNameMaskElohimCustomKey);
    }

    /// <summary>יהוה display option (heh/dalet/custom — no as-is).</summary>
    public DivineNameMaskOption DivineNameMaskYhwh
    {
        get => _divineNameMaskYhwh;
        set => SetMaskOption(ref _divineNameMaskYhwh, value, YhwhOptions,
            DivineNameMaskOption.Heh, DivineNameMaskYhwhKey);
    }

    /// <summary>Custom replacement text for יהוה when "אחר" is chosen.</summary>
    public string DivineNameMaskYhwhCustom
    {
        get => _divineNameMaskYhwhCustom;
        set => SetMaskCustom(ref _divineNameMaskYhwhCustom, value, DivineNameMaskYhwhCustomKey);
    }

    /// <summary>אל display option (asis/hyphen — no custom).</summary>
    public DivineNameMaskOption DivineNameMaskEl
    {
        get => _divineNameMaskEl;
        set => SetMaskOption(ref _divineNameMaskEl, value, ElOptions,
            DivineNameMaskOption.Hyphen, DivineNameMaskElKey);
    }

    /// <summary>שדי display option (asis/hyphen/custom).</summary>
    public DivineNameMaskOption DivineNameMaskShaddai
    {
        get => _divineNameMaskShaddai;
        set => SetMaskOption(ref _divineNameMaskShaddai, value, ShaddaiOptions,
            DivineNameMaskOption.AsIs, DivineNameMaskShaddaiKey);
    }

    /// <summary>Custom replacement text for שדי when "אחר" is chosen.</summary>
    public string DivineNameMaskShaddaiCustom
    {
        get => _divineNameMaskShaddaiCustom;
        set => SetMaskCustom(ref _divineNameMaskShaddaiCustom, value, DivineNameMaskShaddaiCustomKey);
    }

    private void SetMaskOption(ref DivineNameMaskOption field, DivineNameMaskOption value,
        DivineNameMaskOption[] allowed, DivineNameMaskOption fallback, string key)
    {
        if (!allowed.Contains(value))
        {
            value = fallback;
        }
        if (field == value)
        {
            return;
        }
        field = value;
        _storage.Set(key, MaskOptionName(value));
        OnMaskingChanged();
    }

    private void SetMaskCustom(ref string field, string value, string key)
    {
        var trimmed = (value ?? "").Trim();
        if (trimmed.Length > MaxDivineNameCustomLength)
        {
            trimmed = trimmed[..MaxDivineNameCustomLength];
        }
        if (field == trimmed)
        {
            return;
        }
        field = trimmed;
        _storage.Set(key, trimmed);
        OnMaskingChanged();
    }

    private static DivineNameMaskOption ParseMaskOption(string stored, DivineNameMaskOption[] allowed,
        DivineNameMaskOption fallback) =>
        MaskOptionNames.TryGetValue(stored, out var option) && allowed.Contains(option)
            ? option
            : fallback;

    /// <summary>Builds the immutable options snapshot consumed by renderers.</summary>
    public DivineNameMaskingOptions GetDivineNameMaskingOptions() => new(
        _divineNameMaskingEnabled,
        _divineNameMaskElohim, _divineNameMaskElohimCustom,
        _divineNameMaskYhwh, _divineNameMaskYhwhCustom,
        _divineNameMaskEl,
        _divineNameMaskShaddai, _divineNameMaskShaddaiCustom);

    /// <summary>
    /// Publishes the current options to <see cref="DivineNameMasking"/> (bumping
    /// its revision so cached renderings rebuild) and notifies preference
    /// listeners so open pages refresh their displayed text.
    /// </summary>
    private void OnMaskingChanged()
    {
        DivineNameMasking.Apply(GetDivineNameMaskingOptions());
        OnPreferencesChanged();
    }

    #endregion

    private InAppBackButtonPreference _inAppBackButton = InAppBackButtonPreference.PlatformDefault;

    /// <summary>
    /// Visible in-app Back/Up chrome preference (#2467). Persisted tri-state;
    /// applied only by the Android chrome policy — iOS/Windows always follow
    /// their platform default. Unset/stale values resolve to PlatformDefault.
    /// </summary>
    public InAppBackButtonPreference InAppBackButton
    {
        get => _inAppBackButton;
        set
        {
            if (!Enum.IsDefined(value))
            {
                value = InAppBackButtonPreference.PlatformDefault;
            }
            if (_inAppBackButton == value)
            {
                return;
            }

            _inAppBackButton = value;
            _storage.Set(InAppBackButtonKey, (int)value);
            OnPreferencesChanged();
        }
    }

    private bool _alwaysOnTop;

    /// <summary>
    /// Windows-only "keep above other windows" display preference (#2766).
    /// Off by default — only an explicit stored choice opts in, so existing
    /// installations keep ordinary window stacking. The Windows chrome layer
    /// applies the stored value to the running window; every other platform
    /// ignores it (mobile has no window z-order).
    /// </summary>
    public bool AlwaysOnTop
    {
        get => _alwaysOnTop;
        set
        {
            if (_alwaysOnTop == value)
            {
                return;
            }

            _alwaysOnTop = value;
            _storage.Set(AlwaysOnTopKey, value);
            OnPreferencesChanged();
        }
    }

    private bool _masoraMenuEnabled;
    private TaamimMode _taamimMode = TaamimMode.Meshulav;
    private string _aliyahCustom = MinhagPreferences.AllCustoms;
    private string _haftaraCustom = MinhagPreferences.AllCustoms;

    /// <summary>Selected aliyah division custom; "all" keeps every published layer visible.</summary>
    public string AliyahCustom
    {
        get => _aliyahCustom;
        set
        {
            value = MinhagPreferences.NormalizeAliyahCustom(value);
            if (_aliyahCustom == value) { return; }
            _aliyahCustom = value;
            _storage.Set(AliyahCustomKey, value);
            OnPreferencesChanged();
        }
    }

    /// <summary>Selected Haftarah reading custom; "all" keeps every published variant visible.</summary>
    public string HaftaraCustom
    {
        get => _haftaraCustom;
        set
        {
            value = MinhagPreferences.NormalizeHaftaraCustom(value);
            if (_haftaraCustom == value) { return; }
            _haftaraCustom = value;
            _storage.Set(HaftaraCustomKey, value);
            OnPreferencesChanged();
        }
    }

    /// <summary>עשרת הדברות cantillation display choice; display-only and persisted.</summary>
    public TaamimMode TaamimMode
    {
        get => _taamimMode;
        set
        {
            if (!Enum.IsDefined(value)) { value = TaamimMode.Meshulav; }
            if (_taamimMode == value) { return; }
            _taamimMode = value;
            _storage.Set(TaamimModeKey, (int)value);
            TaamimVariants.Apply(value);
            OnPreferencesChanged();
        }
    }

    /// <summary>
    /// Whether the מסורה על הפרק flyout menu entry is shown. Opt-in only:
    /// unset resolves to false for fresh installs and upgrades (#2181).
    /// </summary>
    public bool MasoraMenuEnabled
    {
        get => _masoraMenuEnabled;
        set
        {
            if (_masoraMenuEnabled == value)
            {
                return;
            }

            _masoraMenuEnabled = value;
            _storage.Set(MasoraMenuEnabledKey, value);
            OnPreferencesChanged();
        }
    }

    // The pre-split daily-push key intentionally remains the backing key: an
    // upgrade carries the existing reminder intent into the local scheduler (#3937).
    private const string DailyPerekReminderEnabledKey = "dailyPerekPushEnabled";
    private bool _dailyPerekReminderEnabled;

    /// <summary>True when the key existed before this build wrote it — the upgrade-migration signal.</summary>
    internal bool HasStoredDailyPerekReminderPreference => _storage.ContainsKey(DailyPerekReminderEnabledKey);

    /// <summary>
    /// Local daily-perek reminder opt-in. Off by default; written only after
    /// the platform scheduler accepts the reminders so the stored value never
    /// claims a delivery that does not exist.
    /// </summary>
    public bool DailyPerekReminderEnabled
    {
        get => _dailyPerekReminderEnabled;
        set
        {
            if (_dailyPerekReminderEnabled == value)
            {
                return;
            }

            _dailyPerekReminderEnabled = value;
            _storage.Set(DailyPerekReminderEnabledKey, value);
            OnPreferencesChanged();
        }
    }

    private const string SystemNotificationsEnabledKey = "systemNotificationsEnabled";
    private bool _systemNotificationsEnabled;

    /// <summary>Central system-alert opt-in, independent of the local daily reminder (#3937).</summary>
    public bool SystemNotificationsEnabled
    {
        get => _systemNotificationsEnabled;
        set
        {
            if (_systemNotificationsEnabled == value)
            {
                return;
            }
            _systemNotificationsEnabled = value;
            _storage.Set(SystemNotificationsEnabledKey, value);
            OnPreferencesChanged();
        }
    }

    private readonly IPreferencesStorage _storage;
    private readonly string? _bookmarkNamesPath;
    private double _fontFactor = 1.0;
    private double _readingLetterSpacing = TextSpacing.DefaultReading;
    private double _pasukFontPercent = DefaultFontPercent;
    private double _perushFontPercent = DefaultFontPercent;
    private double _articleFontPercent = DefaultFontPercent;
    private int? _lastLearntPerek;
    private PerekToLoad _perekToLoad = PerekToLoad.Todays;
    private HashSet<int> _bookmarkedPerakim = new();
    private Dictionary<int, string> _bookmarkedPerekNames = new();

    public event EventHandler? PreferencesChanged;

    private PreferencesService(IPreferencesStorage storage, string? bookmarkNamesPath = null)
    {
        _storage = storage ?? throw new ArgumentNullException(nameof(storage));
        _bookmarkNamesPath = bookmarkNamesPath;
    }

    /// <summary>
    /// Master font size multiplier for text display.
    /// </summary>
    public double FontFactor
    {
        get => _fontFactor;
        set
        {
            if (Math.Abs(_fontFactor - value) < 0.001)
            {
                return;
            }

            _fontFactor = value;
            _storage.Set(FontFactorKey, value);
            OnPreferencesChanged();
        }
    }

    private const double FontValueTolerance = 0.000001;
    public static double MaxReadingLetterSpacing => 2;

    /// <summary>Extra letter spacing for reading text in device-independent units.
    /// Zero preserves the font's original spacing.</summary>
    public double ReadingLetterSpacing
    {
        get => _readingLetterSpacing;
        set => SetFontValue(ref _readingLetterSpacing, NormalizeReadingLetterSpacing(value), ReadingLetterSpacingKey);
    }

    private static double NormalizeReadingLetterSpacing(double value) =>
        Normalize(value, TextSpacing.DefaultReading, 0, MaxReadingLetterSpacing);

    #region Font category percentages (#2461)

    // Per-reading-category size relative to the master FontFactor:
    // effective factor = FontFactor × percent / 100. 100% means "follow the
    // master"; there is deliberately no perush→pasuk coupling.
    public static double MinFontPercent => 50;
    public static double MaxFontPercent => 200;
    public static double DefaultFontPercent => 100;

    /// <summary>פסוקים body size relative to the master (covers pasuk text
    /// and pasuk-number markers in every reader, including שניים מקרא and
    /// תיקון קוראים).</summary>
    public double PasukFontPercent
    {
        get => _pasukFontPercent;
        set => SetFontPercent(ref _pasukFontPercent, value, PasukFontPercentKey);
    }

    /// <summary>פירושים size relative to the master (perush name and content
    /// in inline and focused-pasuk commentary).</summary>
    public double PerushFontPercent
    {
        get => _perushFontPercent;
        set => SetFontPercent(ref _perushFontPercent, value, PerushFontPercentKey);
    }

    /// <summary>מאמרים body size relative to the master (article detail and
    /// תנ"ךפדיה entry/entity-type pages).</summary>
    public double ArticleFontPercent
    {
        get => _articleFontPercent;
        set => SetFontPercent(ref _articleFontPercent, value, ArticleFontPercentKey);
    }

    /// <summary>Effective pasuk scaling factor: master × pasuk percent.</summary>
    public double PasukFontFactor => FontFactor * PasukFontPercent / 100.0;

    /// <summary>Effective perush scaling factor: master × perush percent.</summary>
    public double PerushFontFactor => FontFactor * PerushFontPercent / 100.0;

    /// <summary>Effective article scaling factor: master × article percent.</summary>
    public double ArticleFontFactor => FontFactor * ArticleFontPercent / 100.0;

    private void SetFontPercent(ref double field, double value, string key) =>
        SetFontValue(ref field, Normalize(value, DefaultFontPercent, MinFontPercent, MaxFontPercent), key);

    private void SetFontValue(ref double field, double normalized, string key)
    {
        if (Math.Abs(field - normalized) < FontValueTolerance)
        {
            return;
        }
        field = normalized;
        _storage.Set(key, normalized);
        OnPreferencesChanged();
    }

    #endregion

    /// <summary>
    /// The last perek the user was learning (perek ID).
    /// </summary>
    public int? LastLearntPerek
    {
        get => _lastLearntPerek;
        set
        {
            if (_lastLearntPerek == value)
            {
                return;
            }

            _lastLearntPerek = value;
            if (value.HasValue)
            {
                _storage.Set(LastLearntPerekKey, value.Value);
            }
            else
            {
                _storage.Remove(LastLearntPerekKey);
            }
            OnPreferencesChanged();
        }
    }

    /// <summary>
    /// Which perek to load on startup.
    /// </summary>
    public PerekToLoad PerekToLoad
    {
        get => _perekToLoad;
        set
        {
            if (_perekToLoad == value)
            {
                return;
            }

            _perekToLoad = value;
            _storage.Set(PerekToLoadKey, (int)value);
            OnPreferencesChanged();
        }
    }

    /// <summary>
    /// Set of bookmarked perek IDs.
    /// </summary>
    public IReadOnlySet<int> BookmarkedPerakim => _bookmarkedPerakim;

    /// <summary>
    /// Optional reader-supplied bookmark names by perek ID. Entries exist only
    /// for IDs in <see cref="BookmarkedPerakim"/>; an absent entry means the
    /// bookmark is shown by its canonical source alone.
    /// </summary>
    public IReadOnlyDictionary<int, string> BookmarkedPerekNames => _bookmarkedPerekNames;

    /// <summary>
    /// Loads preferences from storage.
    /// </summary>
    public void Load()
    {
        _masoraMenuEnabled = _storage.Get(MasoraMenuEnabledKey, false);
        _dailyPerekReminderEnabled = _storage.Get(DailyPerekReminderEnabledKey, false);
        _systemNotificationsEnabled = _storage.Get(SystemNotificationsEnabledKey, false);
        _alwaysOnTop = _storage.Get(AlwaysOnTopKey, false);
        _qriynotEnabled = _storage.Get(QriynotEnabledKey, true);
        _aliyahCustom = MinhagPreferences.NormalizeAliyahCustom(_storage.Get(AliyahCustomKey, MinhagPreferences.AllCustoms));
        _haftaraCustom = MinhagPreferences.NormalizeHaftaraCustom(_storage.Get(HaftaraCustomKey, MinhagPreferences.AllCustoms));
        var storedTaamim = _storage.Get(TaamimModeKey, (int)TaamimMode.Meshulav);
        _taamimMode = Enum.IsDefined((TaamimMode)storedTaamim) ? (TaamimMode)storedTaamim : TaamimMode.Meshulav;
        TaamimVariants.Apply(_taamimMode);
        var storedBackButton = _storage.Get(InAppBackButtonKey, (int)InAppBackButtonPreference.PlatformDefault);
        _inAppBackButton = Enum.IsDefined((InAppBackButtonPreference)storedBackButton)
            ? (InAppBackButtonPreference)storedBackButton
            : InAppBackButtonPreference.PlatformDefault;
        _recitationSpeed = Normalize(_storage.Get(RecitationSpeedKey, 1.0), 1, 0.5, 2);
        _recitationVolume = Normalize(_storage.Get(RecitationVolumeKey, 1.0), 1, 0, 1);
        _lessonsVolume = Normalize(_storage.Get(LessonsVolumeKey, 1.0), 1, 0, 1);
        _effectsVolume = Normalize(_storage.Get(EffectsVolumeKey, 1.0), 1, 0, 1);
        _recitationVersePauseMs = Normalize(_storage.Get(RecitationVersePauseMsKey, -1.0), -1, -1, 5000);
        _recitationAutoScroll = _storage.Get(RecitationAutoScrollKey, true);
        _inlineCommentaryLimit = Math.Clamp(_storage.Get(InlineCommentaryLimitKey, 5), 1, 100);
        _fontFactor = _storage.Get(FontFactorKey, 1.0);
        _readingLetterSpacing = NormalizeReadingLetterSpacing(
            _storage.Get(ReadingLetterSpacingKey, TextSpacing.DefaultReading));
        _pasukFontPercent = Normalize(_storage.Get(PasukFontPercentKey, DefaultFontPercent),
            DefaultFontPercent, MinFontPercent, MaxFontPercent);
        _perushFontPercent = Normalize(_storage.Get(PerushFontPercentKey, DefaultFontPercent),
            DefaultFontPercent, MinFontPercent, MaxFontPercent);
        _articleFontPercent = Normalize(_storage.Get(ArticleFontPercentKey, DefaultFontPercent),
            DefaultFontPercent, MinFontPercent, MaxFontPercent);

        var lastLearnt = _storage.Get(LastLearntPerekKey, -1);
        _lastLearntPerek = lastLearnt >= 0 ? lastLearnt : null;

        _perekToLoad = (PerekToLoad)_storage.Get(PerekToLoadKey, (int)PerekToLoad.Todays);

        _divineNameMaskingEnabled = _storage.Get(DivineNameMaskingEnabledKey, true);
        _divineNameMaskElohim = ParseMaskOption(_storage.Get(DivineNameMaskElohimKey, "hyphen"),
            ElohimOptions, DivineNameMaskOption.Hyphen);
        _divineNameMaskElohimCustom = _storage.Get(DivineNameMaskElohimCustomKey, "");
        _divineNameMaskYhwh = ParseMaskOption(_storage.Get(DivineNameMaskYhwhKey, "heh"),
            YhwhOptions, DivineNameMaskOption.Heh);
        _divineNameMaskYhwhCustom = _storage.Get(DivineNameMaskYhwhCustomKey, "");
        _divineNameMaskEl = ParseMaskOption(_storage.Get(DivineNameMaskElKey, "hyphen"),
            ElOptions, DivineNameMaskOption.Hyphen);
        _divineNameMaskShaddai = ParseMaskOption(_storage.Get(DivineNameMaskShaddaiKey, "asis"),
            ShaddaiOptions, DivineNameMaskOption.AsIs);
        _divineNameMaskShaddaiCustom = _storage.Get(DivineNameMaskShaddaiCustomKey, "");
        var revisionBefore = DivineNameMasking.Revision;
        DivineNameMasking.Apply(GetDivineNameMaskingOptions());
        if (DivineNameMasking.Revision != revisionBefore)
        {
            // Stored masking differs from the ambient state — notify so any
            // already-open page re-renders its displayed text.
            OnPreferencesChanged();
        }

        // Start from an empty set on every load: reloading an externally
        // cleared preference must not leave the previous in-memory bookmarks.
        _bookmarkedPerakim = new HashSet<int>();
        var bookmarksJson = _storage.Get(BookmarkedPerakimKey, string.Empty);
        if (!string.IsNullOrEmpty(bookmarksJson))
        {
            try
            {
                var bookmarks = System.Text.Json.JsonSerializer.Deserialize(bookmarksJson, AppJsonContext.Default.BookmarkedPerakim);
                _bookmarkedPerakim = bookmarks != null ? new HashSet<int>(bookmarks) : new HashSet<int>();
            }
            catch (System.Text.Json.JsonException ex)
            {
                // A corrupt stored value cannot be partially salvaged — reset
                // to empty, but never silently: invisible data loss must leave
                // a diagnostic trace.
                Console.Error.WriteLine(
                    $"Stored perakim bookmarks reset — corrupt JSON ignored ({ex.Message})");
                _bookmarkedPerakim = new HashSet<int>();
            }
        }

        _bookmarkedPerekNames = new Dictionary<int, string>();
        var (bookmarkNamesJson, migrateLegacyNames) = ReadStoredBookmarkNamesJson();
        if (!string.IsNullOrEmpty(bookmarkNamesJson))
        {
            try
            {
                var names = System.Text.Json.JsonSerializer.Deserialize(bookmarkNamesJson, AppJsonContext.Default.IntStringDictionary);
                _bookmarkedPerekNames = CanonicalBookmarkNames(names ?? new Dictionary<int, string>(), _bookmarkedPerakim);
            }
            catch (System.Text.Json.JsonException ex)
            {
                // Names are auxiliary metadata: corrupt JSON loses only the
                // custom labels, never the underlying ID bookmarks.
                Console.Error.WriteLine(
                    $"Stored perek bookmark names reset — corrupt JSON ignored ({ex.Message})");
                _bookmarkedPerekNames = new Dictionary<int, string>();
            }
        }
        if (migrateLegacyNames)
        {
            try
            {
                // Move the legacy single setting into app data once, then leave
                // only the small valid-empty marker in LocalSettings. The move
                // itself is not a rename, so it must not refresh an existing
                // sync stamp or create one before first-sync migration.
                SaveBookmarkNames(_bookmarkedPerekNames, recordSyncWrite: false);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                // The legacy value remains readable, so a failed migration only
                // retries next launch; it must not cancel app startup. The same
                // failure surfaces as either exception type depending on the
                // platform and its cause.
                Console.Error.WriteLine($"Bookmark-name file migration deferred ({ex.Message})");
            }
        }

        // Bulk-loaded state is a change for subscribers that bound earlier
        // (e.g. the Shell flyout content inflates before startup Load runs).
        OnPreferencesChanged();
    }

    /// <summary>
    /// Checks if a perek is bookmarked.
    /// </summary>
    public bool IsBookmarked(int perekId)
    {
        return _bookmarkedPerakim.Contains(perekId);
    }

    /// <summary>
    /// Gets the optional custom bookmark name, or an empty string when the
    /// bookmark is source-only (including when the perek is not bookmarked).
    /// </summary>
    public string GetBookmarkName(int perekId) =>
        _bookmarkedPerekNames.GetValueOrDefault(perekId, string.Empty);

    /// <summary>
    /// Toggles the bookmark status of a perek.
    /// </summary>
    public void ToggleBookmark(int perekId)
    {
        var bookmarks = new HashSet<int>(_bookmarkedPerakim);
        var names = new Dictionary<int, string>(_bookmarkedPerekNames);
        if (!bookmarks.Remove(perekId))
        {
            bookmarks.Add(perekId);
        }
        else
        {
            names.Remove(perekId);
        }
        SaveBookmarks(bookmarks, names);
        _bookmarkedPerakim = bookmarks;
        _bookmarkedPerekNames = names;
        OnPreferencesChanged();
    }

    /// <summary>
    /// Adds a bookmark for a perek.
    /// </summary>
    public void AddBookmark(int perekId)
    {
        if (_bookmarkedPerakim.Contains(perekId))
        {
            return;
        }
        var bookmarks = new HashSet<int>(_bookmarkedPerakim) { perekId };
        SaveBookmarks(bookmarks, _bookmarkedPerekNames);
        _bookmarkedPerakim = bookmarks;
        OnPreferencesChanged();
    }

    /// <summary>
    /// Sets or clears a bookmark's optional custom name. Names cannot be
    /// attached to a perek that is not bookmarked, and surrounding whitespace
    /// is never significant. The in-memory edit commits only after persistence
    /// succeeds, so a failed write cannot show a name that a restart loses.
    /// </summary>
    public void SetBookmarkName(int perekId, string? name)
    {
        if (!_bookmarkedPerakim.Contains(perekId))
        {
            return;
        }

        var normalized = name?.Trim() ?? string.Empty;
        var existing = GetBookmarkName(perekId);
        if (string.Equals(existing, normalized, StringComparison.Ordinal))
        {
            return;
        }

        var updated = new Dictionary<int, string>(_bookmarkedPerekNames);
        if (normalized.Length == 0)
        {
            updated.Remove(perekId);
        }
        else
        {
            updated[perekId] = normalized;
        }
        SaveBookmarkNames(updated);
        _bookmarkedPerekNames = updated;
        OnPreferencesChanged();
    }

    /// <summary>
    /// Replaces the bookmark set in one write — used by cloud sync to apply a
    /// remote winner without a per-bookmark save/notify storm (#1095). Names
    /// for vanished IDs are pruned in the same write so a deletion cannot
    /// leave metadata behind.
    /// </summary>
    internal void ReplaceBookmarks(IEnumerable<int> perekIds)
    {
        var incoming = new HashSet<int>(perekIds ?? []);
        var incomingNames = CanonicalBookmarkNames(_bookmarkedPerekNames, incoming);
        if (incoming.SetEquals(_bookmarkedPerakim)
            && BookmarkNamesEqual(incomingNames, _bookmarkedPerekNames))
        {
            return;
        }
        SaveBookmarks(incoming, incomingNames, recordSyncWrite: false);
        _bookmarkedPerakim = incoming;
        _bookmarkedPerekNames = incomingNames;
        OnPreferencesChanged();
    }

    /// <summary>
    /// Replaces bookmark names in one write — the sync-side counterpart of
    /// <see cref="ReplaceBookmarks"/>. Entries for unbookmarked perakim are
    /// ignored because a name cannot exist without its bookmark.
    /// </summary>
    internal void ReplaceBookmarkNames(IEnumerable<KeyValuePair<int, string>>? names)
    {
        var incoming = CanonicalBookmarkNames(
            names is null ? new Dictionary<int, string>() : new Dictionary<int, string>(names),
            _bookmarkedPerakim);
        if (BookmarkNamesEqual(incoming, _bookmarkedPerekNames))
        {
            return;
        }
        SaveBookmarkNames(incoming, recordSyncWrite: false);
        _bookmarkedPerekNames = incoming;
        OnPreferencesChanged();
    }

    /// <summary>
    /// Removes a bookmark for a perek.
    /// </summary>
    public void RemoveBookmark(int perekId)
    {
        if (!_bookmarkedPerakim.Contains(perekId))
        {
            return;
        }
        var bookmarks = new HashSet<int>(_bookmarkedPerakim);
        var names = new Dictionary<int, string>(_bookmarkedPerekNames);
        bookmarks.Remove(perekId);
        names.Remove(perekId);
        SaveBookmarks(bookmarks, names);
        _bookmarkedPerakim = bookmarks;
        _bookmarkedPerekNames = names;
        OnPreferencesChanged();
    }

    private static Dictionary<int, string> CanonicalBookmarkNames(
        IEnumerable<KeyValuePair<int, string>> names,
        IReadOnlySet<int> bookmarkedPerakim)
    {
        var canonical = new Dictionary<int, string>();
        foreach (var (perekId, name) in names)
        {
            var normalized = name?.Trim() ?? string.Empty;
            if (normalized.Length > 0 && bookmarkedPerakim.Contains(perekId))
            {
                canonical[perekId] = normalized;
            }
        }
        return canonical;
    }

    private static bool BookmarkNamesEqual(
        IReadOnlyDictionary<int, string> left,
        IReadOnlyDictionary<int, string> right) =>
        left.Count == right.Count
        && left.All(pair => right.TryGetValue(pair.Key, out var value)
            && string.Equals(value, pair.Value, StringComparison.Ordinal));

    private void SaveBookmarks(IReadOnlySet<int> bookmarks, IReadOnlyDictionary<int, string> names, bool recordSyncWrite = true)
    {
        // Names are auxiliary and can be large — persist them first. Orphans
        // left by a failed primary-ID write are pruned against the old ID set
        // on the next load; reversing the order could instead lose the primary
        // bookmark edit after its metadata already succeeded.
        SaveBookmarkNames(names, recordSyncWrite);
        var idsJson = System.Text.Json.JsonSerializer.Serialize(
            bookmarks.OrderBy(id => id).ToArray(), AppJsonContext.Default.BookmarkedPerakim);
        SetPreferenceStorage(BookmarkedPerakimKey, idsJson, recordSyncWrite);
    }

    private void SaveBookmarkNames(IReadOnlyDictionary<int, string> names, bool recordSyncWrite = true)
    {
        var ordered = names
            .OrderBy(pair => pair.Key)
            .ToDictionary(pair => pair.Key, pair => pair.Value);
        var namesJson = System.Text.Json.JsonSerializer.Serialize(ordered, AppJsonContext.Default.IntStringDictionary);
        if (_bookmarkNamesPath is not { } path)
        {
            // Unit-test/backstop mode keeps the legacy single-value behavior.
            // production passes an app-data path because packaged Windows
            // LocalSettings caps one value far below a realistic rename set.
            SetPreferenceStorage(BookmarkedPerekNamesKey, namesJson, recordSyncWrite);
            return;
        }

        WriteBookmarkNamesFile(path, namesJson);
        // The preference key stays present as a small sync-write marker: the
        // cloud value itself comes from PreferencesService.BookmarkedPerekNames,
        // while the stamp decorator still observes every local rename. "{}"
        // is deliberately valid legacy JSON so old readers degrade to no names.
        SetPreferenceStorage(BookmarkedPerekNamesKey, "{}", recordSyncWrite);
    }

    private void SetPreferenceStorage<T>(string key, T value, bool recordSyncWrite)
    {
        if (!recordSyncWrite && _storage is SyncStampingPreferencesStorage stampedStorage)
        {
            stampedStorage.SetWithoutSyncStamp(key, value);
            return;
        }
        _storage.Set(key, value);
    }

    private (string Json, bool MigrateLegacy) ReadStoredBookmarkNamesJson()
    {
        var legacyJson = _storage.Get(BookmarkedPerekNamesKey, string.Empty);
        if (_bookmarkNamesPath is not { } path)
        {
            return (legacyJson, false);
        }

        try
        {
            if (!File.Exists(path))
            {
                return string.IsNullOrEmpty(legacyJson) || legacyJson == "{}"
                    ? (string.Empty, false)
                    : (legacyJson, true);
            }
            return (File.ReadAllText(path), false);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // Auxiliary metadata must never make startup unusable. The next
            // successful launch reads the file again; edits still require a
            // successful write before they commit in memory. The same failure
            // surfaces as either exception type depending on the platform.
            Console.Error.WriteLine($"Stored perek bookmark names unreadable ({ex.Message})");
            return (string.Empty, false);
        }
    }

    private static void WriteBookmarkNamesFile(string path, string json)
    {
        var directory = Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(directory))
        {
            Directory.CreateDirectory(directory);
        }
        var tempPath = path + ".tmp";
        File.WriteAllText(tempPath, json);
        File.Move(tempPath, path, overwrite: true);
    }

    private void OnPreferencesChanged()
    {
        PreferencesChanged?.Invoke(this, EventArgs.Empty);
    }
}
