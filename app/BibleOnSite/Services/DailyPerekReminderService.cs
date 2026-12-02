using System.Text.Json;
using System.Text.Json.Serialization;
using BibleOnSite.Helpers;

namespace BibleOnSite.Services;

/// <summary>One local reminder fully resolved from the bundled learning schedule.</summary>
public sealed record PlannedDailyPerekReminder(
    int NotificationId,
    int PerekId,
    string Title,
    string Body,
    string Url,
    DateTimeOffset NotifyAt,
    DateTimeOffset ExpiresAt);

/// <summary>One reminder occurrence carried across rolling-window rebuilds.</summary>
internal sealed record DailyPerekReminderOccurrence(
    int PerekId,
    DateTimeOffset NotifyAt,
    DateTimeOffset ExpiresAt);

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
    /// <summary>Cancels every pending or delivered daily-perek reminder for an explicit opt-out.</summary>
    Task CancelAsync(CancellationToken ct);
    /// <summary>Cancels only pending daily-perek reminders, preserving delivered reminders.</summary>
    Task CancelPendingAsync(CancellationToken ct);

    /// <summary>Replays a cold-start reminder tap captured before the service subscribed.</summary>
    void ConsumeLaunchReminder();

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
        TimeZoneInfo deviceTimeZone) =>
        Build(schedule, perakim, now, deviceTimeZone, Array.Empty<int>());

    public static IReadOnlyList<PlannedDailyPerekReminder> Build(
        PerekScheduleService schedule,
        PerekDataService perakim,
        DateTimeOffset now,
        TimeZoneInfo deviceTimeZone,
        IEnumerable<int> alreadyRemindedPerekIds)
    {
        ArgumentNullException.ThrowIfNull(schedule);
        ArgumentNullException.ThrowIfNull(perakim);
        ArgumentNullException.ThrowIfNull(deviceTimeZone);
        ArgumentNullException.ThrowIfNull(alreadyRemindedPerekIds);

        var jerusalem = TimeZoneInfo.FindSystemTimeZoneById(HebrewDateHelper.GetIsraelTimeZoneId());
        var localNow = TimeZoneInfo.ConvertTime(now, deviceTimeZone);
        var reminders = new List<PlannedDailyPerekReminder>(MaxReminderCount);
        var scheduledPerekIds = new HashSet<int>(alreadyRemindedPerekIds);

        for (var scanned = 0; scanned < ScanDays && reminders.Count < MaxReminderCount; scanned++)
        {
            var localDay = localNow.Date.AddDays(scanned).Add(ReminderTimeOfDay);
            var notifyAt = new DateTimeOffset(localDay, deviceTimeZone.GetUtcOffset(localDay));
            if (notifyAt <= now)
            {
                continue;
            }

            // The payload belongs to the learning day at the delivery instant,
            // not to the civil date on which the schedule row is stored. In
            // America a 10:00 reminder can already be after Jerusalem nightfall,
            // when the reader has advanced to the next perek.
            var jerusalemAtDelivery = TimeZoneInfo.ConvertTime(notifyAt, jerusalem).DateTime;
            var deliveryDateNum = HebrewDateHelper.HebrewDateToNumber(
                HebrewDateHelper.GetTzeitAwareHebrewDate(jerusalemAtDelivery));
            var day = schedule.ResolveDay(deliveryDateNum);
            if (day.Status == PerekScheduleService.DayStatus.Study && day.PerekId is int perekId)
            {
                // Around a spring clock-change, consecutive local mornings can
                // resolve to the same learning day. The notification ID is the
                // perek, so keep the earliest future occurrence; posting both
                // would let the later request replace and postpone the first.
                if (!scheduledPerekIds.Add(perekId))
                {
                    continue;
                }

                var deliveryTzeit = HebrewDateHelper.GetTzeitTimeOfDay(jerusalemAtDelivery);
                var expiryJerusalemDate = jerusalemAtDelivery.Date;
                if (jerusalemAtDelivery.TimeOfDay > deliveryTzeit)
                {
                    expiryJerusalemDate = expiryJerusalemDate.AddDays(1);
                }
                var expiryLocal = expiryJerusalemDate.Add(HebrewDateHelper.GetTzeitTimeOfDay(expiryJerusalemDate));
                var expiresAt = new DateTimeOffset(expiryLocal, jerusalem.GetUtcOffset(expiryLocal));

                var source = perakim.GetPerekSource(perekId) ?? $"פרק {perekId}";
                reminders.Add(new PlannedDailyPerekReminder(
                    NotificationIdBase + perekId,
                    perekId,
                    "הפרק היומי - תנ\"ך על הפרק",
                    $"הפרק של היום: {source}",
                    $"/929/{perekId}",
                    notifyAt,
                    expiresAt));
            }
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
    internal const string ScheduledOccurrencesKey = "reminder.scheduled_occurrences";
    private const string CancelPendingKey = "reminder.cancel_pending";
    private const string RollbackCancelPendingKey = "reminder.rollback_cancel_pending";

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
    private readonly object _migrationLock = new();
    private readonly object _optOutLock = new();
    private Task<bool>? _migrationInFlight;
    private int _optOutVersion;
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
        _scheduler.ConsumeLaunchReminder();
    }

    public bool IsSupported => _scheduler.IsSupported;

    public async Task<PushEnableResult> SetEnabledAsync(bool enabled, CancellationToken ct)
    {
        if (!IsSupported)
        {
            return PushEnableResult.Unsupported;
        }
        // Network migration never sits behind the local scheduling lock: an
        // offline Firebase operation must not prevent a later opt-out from
        // being recorded and cancelling the device-local window.
        return enabled ? await EnableAsync(ct) : await DisableAsync(ct);
    }

    private async Task<PushEnableResult> EnableAsync(CancellationToken ct)
    {
        int optOutVersion;
        lock (_optOutLock)
        {
            optOutVersion = _optOutVersion;
        }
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
            if (!await StartLegacyMigrationAsync().WaitAsync(ct))
            {
                // The old central lane may still deliver. Enabling the local lane
                // now would duplicate reminders, so the toggle reports failure and
                // startup/reconnect retries the retirement.
                return PushEnableResult.Failed;
            }
            await _lifecycleLock.WaitAsync(ct);
            try
            {
                if (!IsCurrentOptInVersion(optOutVersion))
                {
                    return PushEnableResult.Disabled;
                }
                await ScheduleCurrentAsync(ct);
                if (!TryRecordOptIn(optOutVersion))
                {
                    // The opt-out may already have passed through this lock while
                    // migration was in flight; do not leave the window that this
                    // losing enable wrote after it.
                    await CancelWithRetryMarkerAsync(ct);
                    return PushEnableResult.Disabled;
                }
                _appliedThisLaunch = true;
                _scheduledTimeZoneId = _deviceTimeZone().Id;
                _lastObservedPermission = permission;
                return PushEnableResult.Enabled;
            }
            finally
            {
                _lifecycleLock.Release();
            }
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
        RecordOptOut();
        await _lifecycleLock.WaitAsync(ct);
        try
        {
            await CancelWithRetryMarkerAsync(ct);
        }
        finally
        {
            _lifecycleLock.Release();
        }
        // Opting out of the replacement must also finish retiring the legacy
        // lane. That network reconciliation is installation-level background
        // work, not part of the user-visible opt-out latency; failure is
        // retried at launch/reconnect.
        StartLegacyMigrationInBackground();
        return PushEnableResult.Disabled;
    }

    private void RecordOptOut()
    {
        lock (_optOutLock)
        {
            _preferences.DailyPerekReminderEnabled = false;
            _optOutVersion++;
        }
    }

    private bool IsCurrentOptInVersion(int optOutVersion)
    {
        lock (_optOutLock)
        {
            return _optOutVersion == optOutVersion;
        }
    }

    private bool TryRecordOptIn(int optOutVersion)
    {
        lock (_optOutLock)
        {
            if (_optOutVersion != optOutVersion)
            {
                return false;
            }
            _preferences.DailyPerekReminderEnabled = true;
            return true;
        }
    }

    /// <summary>Applies the stored preference and the one-time upgrade migration once per launch.</summary>
    public async Task ApplyEnabledPreferenceAsync(CancellationToken ct)
    {
        if (!IsSupported)
        {
            return;
        }
        bool migrationReady;
        try
        {
            // Firebase retirement is outside the local lifecycle lock. Once it
            // settles, the preference is read again below, so an opt-out made
            // while the device was offline wins the race.
            migrationReady = await StartLegacyMigrationAsync().WaitAsync(ct);
        }
        #pragma warning disable S2221 // Deliberate failure boundary: unknown migration state must not duplicate reminders
        catch (Exception ex) when (ex is not OperationCanceledException) //NOSONAR — unknown migration state must not duplicate reminders.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"[Reminders] migration check failed: {ex.Message}");
            return;
        }

        await _lifecycleLock.WaitAsync(ct);
        try
        {
            await ApplyEnabledPreferenceCoreAsync(migrationReady, ct);
        }
        finally
        {
            _lifecycleLock.Release();
        }
    }

    private async Task ApplyEnabledPreferenceCoreAsync(bool migrationReady, CancellationToken ct)
    {
        if (!_preferences.DailyPerekReminderEnabled)
        {
            await FlushPendingCancelAsync(ct);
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
            // opt-in remains. Observing a return to Granted forces one refresh,
            // while routine resumes with an unchanged granted state stay cheap.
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
    /// Shares one in-flight installation-level migration. The shared operation
    /// deliberately uses no caller token: one settings/startup caller must not
    /// cancel retirement for every other reconciliation lane. Once a task
    /// settles, the next caller re-reads the durable state and retries when
    /// the retirement was not confirmed.
    /// </summary>
    private Task<bool> StartLegacyMigrationAsync()
    {
        lock (_migrationLock)
        {
            if (_migrationInFlight is { IsCompleted: false } inFlight)
            {
                return inFlight;
            }
            _migrationInFlight = EnsureLegacyMigrationReadyAsync(CancellationToken.None);
            return _migrationInFlight;
        }
    }

    private void StartLegacyMigrationInBackground() =>
        _ = ObserveLegacyMigrationAsync();

    private async Task ObserveLegacyMigrationAsync()
    {
        try
        {
            await StartLegacyMigrationAsync();
        }
        #pragma warning disable S2221 // Deliberate failure boundary: migration failure is retried by launch/reconnect reconciliation
        catch (Exception ex) when (ex is not OperationCanceledException) //NOSONAR — migration failure is retried by launch/reconnect reconciliation.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"[Reminders] background migration failed: {ex.Message}");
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

    private Task CancelWithRetryMarkerAsync(CancellationToken ct) =>
        CancelWithRetryMarkerAsync(ct, CancelPendingKey, cancelDelivered: true);

    private Task CancelPendingRollbackWithRetryMarkerAsync(CancellationToken ct) =>
        CancelWithRetryMarkerAsync(ct, RollbackCancelPendingKey, cancelDelivered: false);

    private async Task CancelWithRetryMarkerAsync(CancellationToken ct, string markerKey, bool cancelDelivered)
    {
        try
        {
            await _stateStore.SetAsync(markerKey, "1", ct);
        }
        #pragma warning disable S2221 // Cancellation is still attempted when the retry marker cannot be written.
        catch (Exception ex) when (ex is not OperationCanceledException) //NOSONAR — cancellation is still attempted without durable retry state.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"[Reminders] cancel retry marker unavailable: {ex.Message}");
        }
        try
        {
            if (cancelDelivered)
            {
                await _scheduler.CancelAsync(ct);
            }
            else
            {
                await _scheduler.CancelPendingAsync(ct);
            }
            await RetainElapsedOccurrencesAsync(ct);
            await _stateStore.RemoveAsync(markerKey, ct);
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
        await FlushPendingCancelAsync(ct, CancelPendingKey, cancelDelivered: true);
        await FlushPendingCancelAsync(ct, RollbackCancelPendingKey, cancelDelivered: false);
    }

    private async Task FlushPendingCancelAsync(CancellationToken ct, string markerKey, bool cancelDelivered)
    {
        if (await _stateStore.GetAsync(markerKey, ct) != "1")
        {
            return;
        }
        try
        {
            if (cancelDelivered)
            {
                await _scheduler.CancelAsync(ct);
            }
            else
            {
                await _scheduler.CancelPendingAsync(ct);
            }
            await _stateStore.RemoveAsync(markerKey, ct);
        }
        #pragma warning disable S2221 // Deliberate failure boundary: keep the marker for the next launch
        catch (Exception ex) when (ex is not OperationCanceledException) //NOSONAR — keep the marker for the next launch.
        {
            #pragma warning restore S2221
            Console.Error.WriteLine($"[Reminders] deferred cancel failed: {ex.Message}");
        }
    }

    private async Task RetainElapsedOccurrencesAsync(CancellationToken ct)
    {
        var now = _now();
        var elapsedOccurrences = (await ReadOccurrenceHistoryAsync(ct))
            .Where(occurrence => occurrence.NotifyAt <= now && occurrence.ExpiresAt > now)
            .ToArray();
        if (elapsedOccurrences.Length == 0)
        {
            await _stateStore.RemoveAsync(ScheduledOccurrencesKey, ct);
            return;
        }
        await _stateStore.SetAsync(
            ScheduledOccurrencesKey,
            SerializeOccurrences(elapsedOccurrences),
            ct);
    }

    private static string SerializeOccurrences(DailyPerekReminderOccurrence[] occurrences) =>
        JsonSerializer.Serialize(occurrences, DailyPerekReminderJsonContext.Default.DailyPerekReminderOccurrences);

    private async Task ScheduleCurrentAsync(CancellationToken ct)
    {
        await _perakim.LoadAsync();
        var now = _now();
        var history = await ReadOccurrenceHistoryAsync(ct);
        var elapsedOccurrences = history
            .Where(occurrence => occurrence.NotifyAt <= now && occurrence.ExpiresAt > now)
            .ToArray();
        var reminders = DailyPerekReminderPlanner.Build(
            _schedule,
            _perakim,
            now,
            _deviceTimeZone(),
            elapsedOccurrences.Select(occurrence => occurrence.PerekId));
        try
        {
            await _scheduler.ScheduleAsync(reminders, ct);

            // Future occurrences are replaced with the new window. Elapsed
            // occurrences stay only until their learning day expires; that is what
            // prevents a restart from posting the second copy of a duplicated day.
            var occurrences = elapsedOccurrences
                .Concat(reminders.Select(reminder => new DailyPerekReminderOccurrence(
                    reminder.PerekId, reminder.NotifyAt, reminder.ExpiresAt)))
                .OrderBy(occurrence => occurrence.NotifyAt)
                .ToArray();
            await _stateStore.SetAsync(
                ScheduledOccurrencesKey,
                SerializeOccurrences(occurrences),
                ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // A partially installed window must not survive a failed opt-in or
            // refresh merely because occurrence persistence failed after the
            // platform write. The marker preserves the rollback for next launch
            // when even cancellation cannot complete now.
            await CancelPendingRollbackWithRetryMarkerAsync(CancellationToken.None);
            throw;
        }
    }

    private async Task<DailyPerekReminderOccurrence[]> ReadOccurrenceHistoryAsync(CancellationToken ct)
    {
        var json = await _stateStore.GetAsync(ScheduledOccurrencesKey, ct);
        if (string.IsNullOrWhiteSpace(json))
        {
            return [];
        }
        try
        {
            return JsonSerializer.Deserialize(json, DailyPerekReminderJsonContext.Default.DailyPerekReminderOccurrences) ?? [];
        }
        catch (JsonException ex)
        {
            Console.Error.WriteLine($"[Reminders] occurrence history ignored: {ex.Message}");
            return [];
        }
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
        _ = sender; // The EventHandler<string> signature requires the unused sender.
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

[JsonSourceGenerationOptions(PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase)]
[JsonSerializable(typeof(DailyPerekReminderOccurrence[]), TypeInfoPropertyName = "DailyPerekReminderOccurrences")]
#pragma warning disable S2333 // System.Text.Json source generation supplies this partial implementation.
internal partial class DailyPerekReminderJsonContext : JsonSerializerContext;
#pragma warning restore S2333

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
    public Task CancelPendingAsync(CancellationToken ct) => Task.CompletedTask;
    public void ConsumeLaunchReminder()
    {
        // Unsupported platforms never capture a launch reminder.
    }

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
