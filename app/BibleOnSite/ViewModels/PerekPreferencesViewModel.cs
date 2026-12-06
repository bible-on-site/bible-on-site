using BibleOnSite.Helpers;
using BibleOnSite.Services;
using CommunityToolkit.Mvvm.ComponentModel;
using CommunityToolkit.Mvvm.Input;

namespace BibleOnSite.ViewModels;

/// <summary>
/// על הפרק settings: which perek opens on startup.
/// </summary>
#pragma warning disable S2333 // RelayCommand generates partial implementations.
public partial class PerekPreferencesViewModel : ObservableObject
#pragma warning restore S2333
{
    private readonly PreferencesService _preferencesService;
    private readonly IPushNotificationService? _push;
    private readonly IDailyPerekReminderService? _dailyReminders;
    private readonly IAppNavigator? _navigator;
    private readonly Action _openSystemNotificationSettings;
    private bool _dailyReminderChangeInFlight;
    private bool _systemNotificationChangeInFlight;

    // Lazily resolved so unit tests never reach the app singletons — the
    // parameterless production path resolves Instance on first push use.
    private IPushNotificationService Push => _push ?? PushNotificationService.Instance;
    private IDailyPerekReminderService DailyReminders => _dailyReminders ?? DailyPerekReminderService.Instance;
    private IAppNavigator Navigator => _navigator ?? ShellAppNavigator.Instance;

    public PerekPreferencesViewModel() : this(PreferencesService.Instance)
    {
    }

    public PerekPreferencesViewModel(PreferencesService preferencesService)
        : this(preferencesService, null, null)
    {
    }

    internal PerekPreferencesViewModel(
        PreferencesService preferencesService,
        IPushNotificationService? push,
        IAppNavigator? navigator,
        IDailyPerekReminderService? dailyReminders = null,
        Action? openSystemNotificationSettings = null)
    {
        _preferencesService = preferencesService;
        _push = push;
        _navigator = navigator;
        _dailyReminders = dailyReminders;
        _openSystemNotificationSettings = openSystemNotificationSettings ?? OpenSystemNotificationSettings;
        BibleOnSite.Helpers.WeakPreferencesSubscription.Subscribe(this, _preferencesService, static model => model.OnPreferencesChanged(null, EventArgs.Empty));
    }

    /// <summary>
    /// Which perek to load on startup.
    /// </summary>
    public PerekToLoad PerekToLoad
    {
        get => _preferencesService.PerekToLoad;
        set
        {
            if (_preferencesService.PerekToLoad == value)
            {
                return;
            }
            _preferencesService.PerekToLoad = value;
            OnPropertyChanged();
            OnPropertyChanged(nameof(IsPerekToLoadTodays));
            OnPropertyChanged(nameof(IsPerekToLoadLastLearnt));
        }
    }

    /// <summary>True when startup perek is Today's.</summary>
    public bool IsPerekToLoadTodays
    {
        get => PerekToLoad == PerekToLoad.Todays;
        set
        {
            if (value)
            {
                PerekToLoad = PerekToLoad.Todays;
            }
        }
    }

    /// <summary>True when startup perek is Last learnt.</summary>
    public bool IsPerekToLoadLastLearnt
    {
        get => PerekToLoad == PerekToLoad.LastLearnt;
        set
        {
            if (value)
            {
                PerekToLoad = PerekToLoad.LastLearnt;
            }
        }
    }

    /// <summary>Selects הפרק של היום as the startup perek.</summary>
    [RelayCommand]
    private void SelectTodaysPerek()
    {
        PerekToLoad = PerekToLoad.Todays;
    }

    /// <summary>Selects האחרון שלמדתי as the startup perek.</summary>
    [RelayCommand]
    private void SelectLastLearntPerek()
    {
        PerekToLoad = PerekToLoad.LastLearnt;
    }

    public string[] AliyahCustomOptions { get; } = MinhagPreferences.AliyahCustomLabels;
    public string[] HaftaraCustomOptions { get; } = MinhagPreferences.HaftaraCustomLabels;

    public int AliyahCustomIndex
    {
        get => Array.IndexOf(MinhagPreferences.AliyahCustoms, _preferencesService.AliyahCustom);
        set
        {
            if (value >= 0 && value < MinhagPreferences.AliyahCustoms.Length
                && _preferencesService.AliyahCustom != MinhagPreferences.AliyahCustoms[value])
            {
                _preferencesService.AliyahCustom = MinhagPreferences.AliyahCustoms[value];
                OnPropertyChanged();
            }
        }
    }

    public int HaftaraCustomIndex
    {
        get => Array.IndexOf(MinhagPreferences.HaftaraCustoms, _preferencesService.HaftaraCustom);
        set
        {
            if (value >= 0 && value < MinhagPreferences.HaftaraCustoms.Length
                && _preferencesService.HaftaraCustom != MinhagPreferences.HaftaraCustoms[value])
            {
                _preferencesService.HaftaraCustom = MinhagPreferences.HaftaraCustoms[value];
                OnPropertyChanged();
            }
        }
    }

    /// <summary>
    /// Whether the מסורה על הפרק flyout menu entry is shown (opt-in, #2181).
    /// </summary>
    public bool MasoraMenuEnabled
    {
        get => _preferencesService.MasoraMenuEnabled;
        set
        {
            if (_preferencesService.MasoraMenuEnabled == value)
            {
                return;
            }

            _preferencesService.MasoraMenuEnabled = value;
            OnPropertyChanged();
        }
    }

    /// <summary>
    /// Global קריינות switch (default on, #2472). Off suppresses tap and
    /// automatic recitation and hides the headphones actions in the reader.
    /// </summary>
    public bool QriynotEnabled
    {
        get => _preferencesService.QriynotEnabled;
        set
        {
            if (_preferencesService.QriynotEnabled == value)
            {
                return;
            }

            _preferencesService.QriynotEnabled = value;
            OnPropertyChanged();
        }
    }

    /// <summary>Maximum commentary sources shown across a whole chapter.</summary>
    public double InlineCommentaryLimit
    {
        get => _preferencesService.InlineCommentaryLimit;
        set
        {
            _preferencesService.InlineCommentaryLimit = double.IsFinite(value) ? (int)Math.Clamp(Math.Round(value), 1, 100) : 5;
            OnPropertyChanged();
        }
    }

    /// <summary>Whether this build/platform can show local daily reminders.</summary>
    public bool DailyRemindersSupported => DailyReminders.IsSupported;

    /// <summary>Whether this build/platform can receive central system alerts.</summary>
    public bool SystemNotificationsSupported => Push.IsSupported;

    /// <summary>Local daily-perek reminder opt-in (#3937).</summary>
    public bool DailyPerekReminderEnabled
    {
        get => _preferencesService.DailyPerekReminderEnabled;
        set
        {
            if (_preferencesService.DailyPerekReminderEnabled == value || _dailyReminderChangeInFlight)
            {
                return;
            }
            _ = SetDailyPerekReminderAsync(value);
        }
    }

    /// <summary>Central system-alert opt-in, independent of the daily reminder.</summary>
    public bool SystemNotificationsEnabled
    {
        get => _preferencesService.SystemNotificationsEnabled;
        set
        {
            if (_preferencesService.SystemNotificationsEnabled == value || _systemNotificationChangeInFlight)
            {
                return;
            }
            _ = SetSystemNotificationsAsync(value);
        }
    }

    internal async Task SetDailyPerekReminderAsync(bool enabled)
    {
        _dailyReminderChangeInFlight = true;
        try
        {
            var result = await DailyReminders.SetEnabledAsync(enabled, CancellationToken.None);
            OnPropertyChanged(nameof(DailyPerekReminderEnabled));
            await ReportNotificationResultAsync(enabled, result, "התראה על הפרק היומי");
        }
        #pragma warning disable S2221 // Deliberate failure boundary: a notification flow error re-syncs the toggle
        catch (Exception ex) //NOSONAR — a notification flow error re-syncs the toggle.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"Daily reminder toggle failed: {ex.Message}");
            OnPropertyChanged(nameof(DailyPerekReminderEnabled));
        }
        finally { _dailyReminderChangeInFlight = false; }
    }

    internal async Task SetSystemNotificationsAsync(bool enabled)
    {
        _systemNotificationChangeInFlight = true;
        try
        {
            var result = await Push.SetEnabledAsync(enabled, CancellationToken.None);
            OnPropertyChanged(nameof(SystemNotificationsEnabled));
            await ReportNotificationResultAsync(enabled, result, "התראות מערכת");
        }
        #pragma warning disable S2221 // Deliberate failure boundary: a notification flow error re-syncs the toggle
        catch (Exception ex) //NOSONAR — a notification flow error re-syncs the toggle.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"System notification toggle failed: {ex.Message}");
            OnPropertyChanged(nameof(SystemNotificationsEnabled));
        }
        finally { _systemNotificationChangeInFlight = false; }
    }

    private async Task ReportNotificationResultAsync(bool enabled, PushEnableResult result, string displayName)
    {
        if (enabled && result == PushEnableResult.PermissionDenied)
        {
            var open = await Navigator.DisplayChoiceAsync(
                "התראות חסומות",
                $"כדי לקבל {displayName} צריך לאפשר התראות בהגדרות המכשיר",
                "פתח הגדרות",
                "ביטול");
            if (open)
            {
                _openSystemNotificationSettings();
            }
        }
        else if (enabled && result == PushEnableResult.Failed)
        {
            await Navigator.DisplayAlertAsync(
                "שגיאה", "הפעלת ההתראות נכשלה. נסו שוב מאוחר יותר", "סגור");
        }
    }

    private static void OpenSystemNotificationSettings()
    {
#if ANDROID || IOS
        AppInfo.ShowSettingsUI();
#endif
    }

    private void OnPreferencesChanged(object? sender, EventArgs e)
    {
        OnPropertyChanged(nameof(PerekToLoad));
        OnPropertyChanged(nameof(IsPerekToLoadTodays));
        OnPropertyChanged(nameof(IsPerekToLoadLastLearnt));
        OnPropertyChanged(nameof(AliyahCustomIndex));
        OnPropertyChanged(nameof(HaftaraCustomIndex));
        OnPropertyChanged(nameof(MasoraMenuEnabled));
        OnPropertyChanged(nameof(QriynotEnabled));
        OnPropertyChanged(nameof(InlineCommentaryLimit));
        OnPropertyChanged(nameof(DailyPerekReminderEnabled));
        OnPropertyChanged(nameof(SystemNotificationsEnabled));
    }
}
