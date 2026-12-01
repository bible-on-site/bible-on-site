using BibleOnSite.Helpers;

namespace BibleOnSite.Services;

/// <summary>One local reminder fully resolved from the bundled learning schedule.</summary>
public sealed record PlannedDailyPerekReminder(
    int NotificationId,
    int PerekId,
    string Title,
    string Body,
    string Url,
    DateTimeOffset NotifyAt);

/// <summary>Platform boundary for local daily-perek reminders.</summary>
public interface ILocalDailyPerekScheduler
{
    /// <summary>True when this platform can schedule local notifications.</summary>
    bool IsSupported { get; }
    /// <summary>Current notification authorization without prompting.</summary>
    Task<PushPermissionState> GetPermissionStateAsync(CancellationToken ct);
    /// <summary>Requests notification authorization where the platform prompts.</summary>
    Task<PushPermissionState> RequestPermissionAsync(CancellationToken ct);
    /// <summary>Replaces the pending rolling reminder window.</summary>
    Task ScheduleAsync(IReadOnlyList<PlannedDailyPerekReminder> reminders, CancellationToken ct);
    /// <summary>Cancels every pending daily-perek reminder.</summary>
    Task CancelAsync(CancellationToken ct);

    /// <summary>Raised with the reminder URL when the user taps a local reminder.</summary>
    event EventHandler<string>? ReminderTapped;

    /// <summary>Raised when device wall-clock time or time zone changes.</summary>
    event EventHandler? SystemTimeChanged;
}

/// <summary>Retires the pre-split central daily-perek delivery lane.</summary>
public interface ILegacyDailyPerekPushRetirement
{
    /// <summary>Returns true when the legacy topic is confirmed retired for this installation.</summary>
    Task<bool> RetireAsync(CancellationToken ct);
}

/// <summary>The reminder lifecycle consumed by settings and app wiring.</summary>
public interface IDailyPerekReminderService
{
    /// <summary>True when this platform can schedule local notifications.</summary>
    bool IsSupported { get; }
    /// <summary>Applies the user's local-reminder opt-in/out choice.</summary>
    Task<PushEnableResult> SetEnabledAsync(bool enabled, CancellationToken ct);
    /// <summary>Reconciles migration, permission, cancellation and the rolling window.</summary>
    Task ApplyEnabledPreferenceAsync(CancellationToken ct);
}

/// <summary>Pure planner for the rolling local-reminder window.</summary>
public static class DailyPerekReminderPlanner
{
    public static int NotificationIdBase => 420_000;
    public static int MaxReminderCount => 48;
    private const int ScanDays = 160;
    private static readonly TimeSpan ReminderTimeOfDay = new(10, 0, 0);

    /// <summary>
    /// Resolves the next study days from the bundled schedule. Review days,
    /// Shabbat and inter-cycle gaps produce no reminder. Delivery is at 10:00
    /// in the device's current time zone; the learning day itself remains the
    /// Jerusalem/tzeit-aware schedule day used by the rest of the app.
    /// </summary>
    public static IReadOnlyList<PlannedDailyPerekReminder> Build(
        PerekScheduleService schedule,
        PerekDataService perakim,
        DateTimeOffset now,
        TimeZoneInfo deviceTimeZone)
    {
        ArgumentNullException.ThrowIfNull(schedule);
        ArgumentNullException.ThrowIfNull(perakim);
        ArgumentNullException.ThrowIfNull(deviceTimeZone);

        var jerusalem = TimeZoneInfo.FindSystemTimeZoneById(HebrewDateHelper.GetIsraelTimeZoneId());
        var jerusalemNow = TimeZoneInfo.ConvertTime(now, jerusalem);
        var hebrewNow = HebrewDateHelper.GetTzeitAwareHebrewDate(jerusalemNow.DateTime);
        var dateNum = HebrewDateHelper.HebrewDateToNumber(hebrewNow);
        var reminders = new List<PlannedDailyPerekReminder>(MaxReminderCount);

        for (var scanned = 0; scanned < ScanDays && reminders.Count < MaxReminderCount; scanned++)
        {
            var day = schedule.ResolveDay(dateNum);
            if (day.Status == PerekScheduleService.DayStatus.Study && day.PerekId is int perekId)
            {
                var gregorian = HebrewDateHelper.ToGregorianDate(dateNum).Date.Add(ReminderTimeOfDay);
                var notifyAt = new DateTimeOffset(gregorian, deviceTimeZone.GetUtcOffset(gregorian));
                if (notifyAt > now)
                {
                    var source = perakim.GetPerekSource(perekId) ?? $"פרק {perekId}";
                    reminders.Add(new PlannedDailyPerekReminder(
                        NotificationIdBase + perekId,
                        perekId,
                        "הפרק היומי - תנ\"ך על הפרק",
                        $"הפרק של היום: {source}",
                        $"/929/{perekId}",
                        notifyAt));
                }
            }
            dateNum = HebrewDateHelper.AddDays(dateNum, 1);
        }
        return reminders;
    }
}

/// <summary>
/// Local daily-perek reminder lifecycle (#3937). Scheduling is device-local and
/// offline; an upgraded installation first retires the legacy central daily
/// topic exactly once, so the two reminder lanes cannot intentionally overlap.
/// </summary>
public sealed class DailyPerekReminderService : IDailyPerekReminderService, IDisposable
{
    internal const string LegacyMigrationCompleteKey = "push.legacy_daily_retired";
    private const string CancelPendingKey = "reminder.cancel_pending";

    private static DailyPerekReminderService? _instance;
    public static DailyPerekReminderService Instance => _instance ??= CreateDefault();
    internal static void ResetForTesting() => _instance = null;

    private readonly ILocalDailyPerekScheduler _scheduler;
    private readonly PreferencesService _preferences;
    private readonly IPushStateStore _stateStore;
    private readonly ILegacyDailyPerekPushRetirement _legacyRetirement;
    private readonly PerekScheduleService _schedule;
    private readonly PerekDataService _perakim;
    private readonly Func<DateTimeOffset> _now;
    private readonly Func<TimeZoneInfo> _deviceTimeZone;
    private readonly SemaphoreSlim _lifecycleLock = new(1, 1);
    private bool _appliedThisLaunch;
    private string? _scheduledTimeZoneId;
    private PushPermissionState? _lastObservedPermission;

    public DailyPerekReminderService(
        ILocalDailyPerekScheduler scheduler,
        PreferencesService preferences,
        IPushStateStore stateStore,
        ILegacyDailyPerekPushRetirement legacyRetirement,
        PerekScheduleService schedule,
        PerekDataService perakim)
        : this(scheduler, preferences, stateStore, legacyRetirement, schedule, perakim, () => DateTimeOffset.Now, static () => TimeZoneInfo.Local) { }

    public DailyPerekReminderService(
        ILocalDailyPerekScheduler scheduler,
        PreferencesService preferences,
        IPushStateStore stateStore,
        ILegacyDailyPerekPushRetirement legacyRetirement,
        PerekScheduleService schedule,
        PerekDataService perakim,
        Func<DateTimeOffset> now,
        TimeZoneInfo deviceTimeZone)
        : this(scheduler, preferences, stateStore, legacyRetirement, schedule, perakim, now, () => deviceTimeZone) { }

    public DailyPerekReminderService(
        ILocalDailyPerekScheduler scheduler,
        PreferencesService preferences,
        IPushStateStore stateStore,
        ILegacyDailyPerekPushRetirement legacyRetirement,
        PerekScheduleService schedule,
        PerekDataService perakim,
        Func<DateTimeOffset> now,
        Func<TimeZoneInfo> deviceTimeZone)
    {
        _scheduler = scheduler ?? throw new ArgumentNullException(nameof(scheduler));
        _preferences = preferences ?? throw new ArgumentNullException(nameof(preferences));
        _stateStore = stateStore ?? throw new ArgumentNullException(nameof(stateStore));
        _legacyRetirement = legacyRetirement ?? throw new ArgumentNullException(nameof(legacyRetirement));
        _schedule = schedule ?? throw new ArgumentNullException(nameof(schedule));
        _perakim = perakim ?? throw new ArgumentNullException(nameof(perakim));
        _now = now ?? throw new ArgumentNullException(nameof(now));
        _deviceTimeZone = deviceTimeZone ?? throw new ArgumentNullException(nameof(deviceTimeZone));
        _scheduler.ReminderTapped += OnReminderTapped;
        _scheduler.SystemTimeChanged += OnSystemTimeChanged;
    }

    public bool IsSupported => _scheduler.IsSupported;

    public async Task<PushEnableResult> SetEnabledAsync(bool enabled, CancellationToken ct)
    {
        if (!IsSupported)
        {
            return PushEnableResult.Unsupported;
        }
        // Startup/reconnect reconciliation and user toggles write the same
        // migration, preference and platform-window state. Serialize the lane
        // so an overlapping apply cannot interleave an enable with an opt-out.
        await _lifecycleLock.WaitAsync(ct);
        try
        {
            return enabled ? await EnableAsync(ct) : await DisableAsync(ct);
        }
        finally
        {
            _lifecycleLock.Release();
        }
    }

    private async Task<PushEnableResult> EnableAsync(CancellationToken ct)
    {
        var permission = await _scheduler.GetPermissionStateAsync(ct);
        if (permission == PushPermissionState.NotDetermined)
        {
            permission = await _scheduler.RequestPermissionAsync(ct);
        }
        if (permission == PushPermissionState.Denied)
        {
            return PushEnableResult.PermissionDenied;
        }
        if (permission == PushPermissionState.Unsupported)
        {
            return PushEnableResult.Unsupported;
        }
        try
        {
            if (!await EnsureLegacyMigrationReadyAsync(ct))
            {
                // The old central lane may still deliver. Enabling the local lane
                // now would duplicate reminders, so the toggle reports failure and
                // startup/reconnect retries the retirement.
                return PushEnableResult.Failed;
            }
            await ScheduleCurrentAsync(ct);
            _preferences.DailyPerekReminderEnabled = true;
            _appliedThisLaunch = true;
            _scheduledTimeZoneId = _deviceTimeZone().Id;
            _lastObservedPermission = permission;
            return PushEnableResult.Enabled;
        }
        #pragma warning disable S2221 // Deliberate failure boundary: scheduling failure reports Failed to the caller
        catch (Exception ex) when (ex is not OperationCanceledException) //NOSONAR — scheduling failure reports Failed to the caller.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"[Reminders] scheduling failed: {ex.Message}");
            return PushEnableResult.Failed;
        }
    }

    private async Task<PushEnableResult> DisableAsync(CancellationToken ct)
    {
        _preferences.DailyPerekReminderEnabled = false;
        await CancelWithRetryMarkerAsync(ct);
        // Opting out of the replacement must also finish retiring the legacy
        // lane; otherwise upgrading and immediately switching off would keep
        // the old central subscription alive. Failure is retried at launch/reconnect.
        _ = await EnsureLegacyMigrationReadyAsync(ct);
        return PushEnableResult.Disabled;
    }

    /// <summary>Applies the stored preference and the one-time upgrade migration once per launch.</summary>
    public async Task ApplyEnabledPreferenceAsync(CancellationToken ct)
    {
        if (!IsSupported)
        {
            return;
        }
        await _lifecycleLock.WaitAsync(ct);
        try
        {
            await ApplyEnabledPreferenceCoreAsync(ct);
        }
        finally
        {
            _lifecycleLock.Release();
        }
    }

    private async Task ApplyEnabledPreferenceCoreAsync(CancellationToken ct)
    {
        bool migrationReady;
        try
        {
            migrationReady = await EnsureLegacyMigrationReadyAsync(ct);
            if (!_preferences.DailyPerekReminderEnabled)
            {
                await FlushPendingCancelAsync(ct);
                return;
            }
        }
        #pragma warning disable S2221 // Deliberate failure boundary: unknown migration state must not duplicate reminders
        catch (Exception ex) when (ex is not OperationCanceledException) //NOSONAR — unknown migration state must not duplicate reminders.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"[Reminders] migration check failed: {ex.Message}");
            return;
        }

        var currentTimeZoneId = _deviceTimeZone().Id;
        if (!migrationReady)
        {
            return;
        }
        try
        {
            var permission = await _scheduler.GetPermissionStateAsync(ct);
            if (permission != PushPermissionState.Granted)
            {
                _lastObservedPermission = permission;
                Console.WriteLine($"[Reminders] opt-in kept but permission is {permission}");
                return;
            }
            // Revoking notification permission can remove pending local
            // reminders on mobile platforms even though the user's stored
            // opt-in remains. Observing a return to Granted forces one refresh;
            // routine resumes with an unchanged granted state stay cheap.
            var permissionRegained = _lastObservedPermission is PushPermissionState.Denied or PushPermissionState.NotDetermined;
            _lastObservedPermission = permission;
            if (_appliedThisLaunch && currentTimeZoneId == _scheduledTimeZoneId && !permissionRegained)
            {
                return;
            }
            await ScheduleCurrentAsync(ct);
            _appliedThisLaunch = true;
            _scheduledTimeZoneId = currentTimeZoneId;
        }
        #pragma warning disable S2221 // Deliberate failure boundary: a startup apply failure is log-only — the opt-in persists
        catch (Exception ex) when (ex is not OperationCanceledException) //NOSONAR — a startup apply failure is log-only; the opt-in persists.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"[Reminders] startup apply failed: {ex.Message}");
        }
    }

    /// <summary>
    /// True when no legacy retirement can be needed, or after the retirement is
    /// confirmed. Only a pre-existing daily-preference key names an upgrade from
    /// the central-push generation; a fresh install has no legacy subscription to retire.
    /// </summary>
    private async Task<bool> EnsureLegacyMigrationReadyAsync(CancellationToken ct)
    {
        if (await IsLegacyMigrationCompleteAsync(ct))
        {
            return true;
        }
        if (!_preferences.HasStoredDailyPerekReminderPreference)
        {
            await _stateStore.SetAsync(LegacyMigrationCompleteKey, "1", ct);
            return true;
        }
        var retired = await _legacyRetirement.RetireAsync(ct);
        if (retired)
        {
            await _stateStore.SetAsync(LegacyMigrationCompleteKey, "1", ct);
        }
        return retired;
    }

    private async Task<bool> IsLegacyMigrationCompleteAsync(CancellationToken ct) =>
        await _stateStore.GetAsync(LegacyMigrationCompleteKey, ct) == "1";

    private async Task CancelWithRetryMarkerAsync(CancellationToken ct)
    {
        try
        {
            await _stateStore.SetAsync(CancelPendingKey, "1", ct);
            await _scheduler.CancelAsync(ct);
            await _stateStore.RemoveAsync(CancelPendingKey, ct);
        }
        #pragma warning disable S2221 // Deliberate failure boundary: the marker retries cancellation on the next launch
        catch (Exception ex) when (ex is not OperationCanceledException) //NOSONAR — the marker retries cancellation on the next launch.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"[Reminders] cancel deferred: {ex.Message}");
        }
    }

    private async Task FlushPendingCancelAsync(CancellationToken ct)
    {
        if (await _stateStore.GetAsync(CancelPendingKey, ct) != "1")
        {
            return;
        }
        try
        {
            await _scheduler.CancelAsync(ct);
            await _stateStore.RemoveAsync(CancelPendingKey, ct);
        }
        #pragma warning disable S2221 // Deliberate failure boundary: keep the marker for the next launch
        catch (Exception ex) when (ex is not OperationCanceledException) //NOSONAR — keep the marker for the next launch.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"[Reminders] deferred cancel failed: {ex.Message}");
        }
    }

    private async Task ScheduleCurrentAsync(CancellationToken ct)
    {
        await _perakim.LoadAsync();
        var reminders = DailyPerekReminderPlanner.Build(_schedule, _perakim, _now(), _deviceTimeZone());
        await _scheduler.ScheduleAsync(reminders, ct);
    }

    private void OnSystemTimeChanged(object? sender, EventArgs e) =>
        _ = HandleSystemTimeChangedAsync();

    internal Task HandleSystemTimeChangedAsync()
    {
        // Android alarms are instants and .NET/iOS cache local-zone data, so a
        // wall-clock reminder window must be recomputed after time/timezone
        // changes. Apply is serialized; clearing the settled flag lets this
        // launch refresh the same logical window rather than duplicating it.
        TimeZoneInfo.ClearCachedData();
        _appliedThisLaunch = false;
        return ApplyEnabledPreferenceAsync(CancellationToken.None);
    }

    private static void OnReminderTapped(object? sender, string url)
    {
        var target = PushNotificationService.ResolveTarget(
            new Dictionary<string, string> { ["url"] = url });
        if (target is { } appLinkTarget)
        {
            AppLinkHelper.Request(appLinkTarget);
        }
    }

    public void Dispose()
    {
        _scheduler.ReminderTapped -= OnReminderTapped;
        _scheduler.SystemTimeChanged -= OnSystemTimeChanged;
        _lifecycleLock.Dispose();
    }

    private static DailyPerekReminderService CreateDefault() =>
        new(
            CreateScheduler(),
            PreferencesService.Instance,
            CreateStateStore(),
            PushNotificationService.Instance,
            PerekScheduleService.Instance,
            PerekDataService.Instance);

    private static ILocalDailyPerekScheduler CreateScheduler()
    {
#if (ANDROID || IOS) && !DISABLE_PUSH
        return new PluginLocalDailyPerekScheduler();
#else
        return NullLocalDailyPerekScheduler.Instance;
#endif
    }

    private static IPushStateStore CreateStateStore()
    {
#if MAUI
        return new MauiPushStateStore();
#else
        return new InMemoryPushStateStore();
#endif
    }
}

/// <summary>No-op local scheduler for desktop, tests and DISABLE_PUSH builds.</summary>
public sealed class NullLocalDailyPerekScheduler : ILocalDailyPerekScheduler
{
    public static readonly NullLocalDailyPerekScheduler Instance = new();
    public bool IsSupported => false;
    public Task<PushPermissionState> GetPermissionStateAsync(CancellationToken ct) =>
        Task.FromResult(PushPermissionState.Unsupported);
    public Task<PushPermissionState> RequestPermissionAsync(CancellationToken ct) =>
        Task.FromResult(PushPermissionState.Unsupported);
    public Task ScheduleAsync(IReadOnlyList<PlannedDailyPerekReminder> reminders, CancellationToken ct) => Task.CompletedTask;
    public Task CancelAsync(CancellationToken ct) => Task.CompletedTask;

    private EventHandler<string>? _reminderTapped;
    public event EventHandler<string>? ReminderTapped
    {
        add => _reminderTapped += value;
        remove => _reminderTapped -= value;
    }
    public void RaiseTapped(string url) => _reminderTapped?.Invoke(this, url);

#pragma warning disable S1144 // Interface-required no-op event on the unsupported scheduler.
    private EventHandler? _systemTimeChanged;
#pragma warning restore S1144
    public event EventHandler? SystemTimeChanged
    {
        add => _systemTimeChanged += value;
        remove => _systemTimeChanged -= value;
    }
}
