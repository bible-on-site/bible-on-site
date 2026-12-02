#if (ANDROID || IOS) && !DISABLE_PUSH
using Plugin.LocalNotification;
using Plugin.LocalNotification.Core.Models;
using Plugin.LocalNotification.Core.Models.AndroidOption;
#if ANDROID
using Android.App;
using Android.Content;
#endif
#if IOS
using Foundation;
using UserNotifications;
#endif

namespace BibleOnSite.Services;

/// <summary>Plugin.LocalNotification implementation of the local-reminder boundary.</summary>
public sealed class PluginLocalDailyPerekScheduler : ILocalDailyPerekScheduler
{
    internal const string ChannelId = "daily_perek_local";
    private readonly INotificationService _notifications;
#if IOS
    private readonly NSObject? _systemTimeZoneObserver;
#endif

    public PluginLocalDailyPerekScheduler() : this(LocalNotificationCenter.Current) { }

    internal PluginLocalDailyPerekScheduler(INotificationService notifications)
    {
        _notifications = notifications;
        _notifications.NotificationActionTapped += OnNotificationActionTapped;
#if ANDROID
        SystemTimeChangedReceiver.TimeChanged += OnSystemTimeChanged;
        var filter = new IntentFilter();
        filter.AddAction(Intent.ActionTimeChanged);
        filter.AddAction(Intent.ActionTimezoneChanged);
        filter.AddAction(Intent.ActionDateChanged);
        Android.App.Application.Context.RegisterReceiver(new SystemTimeChangedReceiver(), filter);
#endif
#if IOS
        _systemTimeZoneObserver = NSTimeZone.Notifications.ObserveSystemTimeZoneDidChange((_, _) =>
        {
            TimeZoneInfo.ClearCachedData();
            SystemTimeChanged?.Invoke(this, EventArgs.Empty);
        });
#endif
    }

    public bool IsSupported => _notifications.IsSupported;

    public async Task<PushPermissionState> GetPermissionStateAsync(CancellationToken ct)
    {
#if ANDROID
        var manager = (NotificationManager?)Android.App.Application.Context.GetSystemService(Context.NotificationService);
        if (OperatingSystem.IsAndroidVersionAtLeast(33))
        {
            var status = await Permissions.CheckStatusAsync<Permissions.PostNotifications>();
            if (status != PermissionStatus.Granted)
            {
                return PushPermissionState.NotDetermined;
            }
        }
        if (OperatingSystem.IsAndroidVersionAtLeast(24) && manager?.AreNotificationsEnabled() == false)
        {
            return PushPermissionState.Denied;
        }
        if (OperatingSystem.IsAndroidVersionAtLeast(26)
            && manager?.GetNotificationChannel(ChannelId) is { Importance: NotificationImportance.None })
        {
            return PushPermissionState.Denied;
        }
        return PushPermissionState.Granted;
#elif IOS
        var settings = await UNUserNotificationCenter.Current.GetNotificationSettingsAsync().WaitAsync(ct);
        return settings.AuthorizationStatus switch
        {
            UNAuthorizationStatus.Authorized or
            UNAuthorizationStatus.Provisional or
            UNAuthorizationStatus.Ephemeral => PushPermissionState.Granted,
            UNAuthorizationStatus.Denied => PushPermissionState.Denied,
            _ => PushPermissionState.NotDetermined,
        };
#endif
    }

    public async Task<PushPermissionState> RequestPermissionAsync(CancellationToken ct)
    {
#if ANDROID
        if (!OperatingSystem.IsAndroidVersionAtLeast(33))
        {
            return PushPermissionState.Granted;
        }
        var status = await Permissions.RequestAsync<Permissions.PostNotifications>();
        return status == PermissionStatus.Granted
            ? PushPermissionState.Granted
            : PushPermissionState.Denied;
#elif IOS
        var (granted, _) = await UNUserNotificationCenter.Current.RequestAuthorizationAsync(
            UNAuthorizationOptions.Alert | UNAuthorizationOptions.Badge | UNAuthorizationOptions.Sound)
            .WaitAsync(ct);
        return granted ? PushPermissionState.Granted : PushPermissionState.Denied;
#endif
    }

    public async Task ScheduleAsync(IReadOnlyList<PlannedDailyPerekReminder> reminders, CancellationToken ct)
    {
        // Refresh replaces only pending reminders. Delivered reminders remain
        // available to tap until they expire or the reader explicitly opts out.
        await CancelPendingAsync(ct);

        foreach (var reminder in reminders)
        {
            var request = new NotificationRequest
            {
                NotificationId = reminder.NotificationId,
                Title = reminder.Title,
                Description = reminder.Body,
                ReturningData = reminder.Url,
                Group = "daily-perek",
                Schedule = new NotificationRequestSchedule
                {
                    NotifyTime = reminder.NotifyAt,
                    NotifyAutoCancelTime = reminder.ExpiresAt,
                    Android = new AndroidScheduleOptions
                    {
                        // Study reminders are intentionally non-time-critical;
                        // the OS may batch them for battery life (#3937), but
                        // only inside the learning day whose perek the payload
                        // names. The plugin otherwise drops any alarm delivered
                        // over one minute late, so its grace period matches that
                        // same expiry.
                        ScheduleMode = AndroidScheduleMode.InexactAllowWhileIdle,
                        AllowedDelay = reminder.ExpiresAt - reminder.NotifyAt,
                    },
                },
                Android = new AndroidOptions
                {
                    ChannelId = ChannelId,
                    AutoCancel = true,
                    LaunchAppWhenTapped = true,
                    IconSmallName =
                    {
                        ResourceName = "notification_book",
                    },
                },
            };
            if (!await _notifications.Show(request).WaitAsync(ct))
            {
                throw new InvalidOperationException($"local reminder {reminder.NotificationId} was not scheduled");
            }
        }
    }

    public async Task CancelPendingAsync(CancellationToken ct)
    {
        var pending = await _notifications.GetPendingNotificationList().WaitAsync(ct);
        var ours = pending
            .Select(r => r.NotificationId)
            .Where(IsDailyPerekNotificationId)
            .ToArray();
        if (ours.Length > 0)
        {
            _notifications.Cancel(ours);
        }
    }

    public Task CancelAsync(CancellationToken ct)
    {
        var ids = Enumerable.Range(1, 929)
            .Select(perekId => DailyPerekReminderPlanner.NotificationIdBase + perekId)
            .ToArray();
        _notifications.Cancel(ids);
        return Task.CompletedTask;
    }

    private static bool IsDailyPerekNotificationId(int id) =>
        id > DailyPerekReminderPlanner.NotificationIdBase &&
        id <= DailyPerekReminderPlanner.NotificationIdBase + 929;

    private void OnNotificationActionTapped(Plugin.LocalNotification.EventArgs.NotificationActionEventArgs e)
    {
        if (!e.IsTapped || !IsDailyPerekNotificationId(e.Request.NotificationId))
        {
            return;
        }
        if (!string.IsNullOrWhiteSpace(e.Request.ReturningData))
        {
            ReminderTapped?.Invoke(this, e.Request.ReturningData);
        }
    }

    private readonly object _launchConsumptionLock = new();
    private bool _launchReminderConsumed;

    /// <summary>
    /// Replays the plugin's captured cold-start tap once. Android dispatches the
    /// intent during activity creation, before the reminder service can attach
    /// its event handler; LaunchNotificationDetails is the plugin's durable handoff.
    /// </summary>
    public void ConsumeLaunchReminder()
    {
        var details = LocalNotificationCenter.LaunchNotificationDetails;
        if (details?.DidNotificationLaunchApp != true ||
            details.ActionId != Plugin.LocalNotification.EventArgs.NotificationActionEventArgs.TapActionId ||
            details.Request is not { } request ||
            !IsDailyPerekNotificationId(request.NotificationId) ||
            string.IsNullOrWhiteSpace(request.ReturningData))
        {
            return;
        }
        lock (_launchConsumptionLock)
        {
            if (_launchReminderConsumed)
            {
                return;
            }
            _launchReminderConsumed = true;
        }
        ReminderTapped?.Invoke(this, request.ReturningData);
    }

    public event EventHandler<string>? ReminderTapped;
    public event EventHandler? SystemTimeChanged;

#if ANDROID
    private void OnSystemTimeChanged(object? sender, EventArgs e) =>
        SystemTimeChanged?.Invoke(this, EventArgs.Empty);

    /// <summary>Dynamic receiver for wall-clock changes while the app process lives.</summary>
    private sealed class SystemTimeChangedReceiver : BroadcastReceiver
    {
        public static event EventHandler? TimeChanged;

        public override void OnReceive(Context? context, Intent? intent)
        {
            TimeZoneInfo.ClearCachedData();
            TimeChanged?.Invoke(this, EventArgs.Empty);
        }
    }
#endif
}
#endif
