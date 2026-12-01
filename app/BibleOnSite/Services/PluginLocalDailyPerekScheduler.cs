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
#endif

namespace BibleOnSite.Services;

/// <summary>Plugin.LocalNotification implementation of the local-reminder boundary.</summary>
public sealed class PluginLocalDailyPerekScheduler : ILocalDailyPerekScheduler
{
    internal const string ChannelId = "daily_perek_local";
    private readonly INotificationService _notifications;
#if IOS
    private NSObject? _systemTimeZoneObserver;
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
        Application.Context.RegisterReceiver(new SystemTimeChangedReceiver(), filter);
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

    public async Task<PushPermissionState> GetPermissionStateAsync(CancellationToken ct) =>
        await _notifications.AreNotificationsEnabled().WaitAsync(ct)
            ? PushPermissionState.Granted
            : PushPermissionState.NotDetermined;

    public async Task<PushPermissionState> RequestPermissionAsync(CancellationToken ct) =>
        await _notifications.RequestNotificationPermission().WaitAsync(ct)
            ? PushPermissionState.Granted
            : PushPermissionState.Denied;

    public async Task ScheduleAsync(IReadOnlyList<PlannedDailyPerekReminder> reminders, CancellationToken ct)
    {
        // Cancel only pending reminders in our deterministic ID range. Delivered
        // reminders are left in the notification center when the rolling window
        // is refreshed after app launch.
        var pending = await _notifications.GetPendingNotificationList().WaitAsync(ct);
        var ours = pending
            .Select(r => r.NotificationId)
            .Where(IsDailyPerekNotificationId)
            .ToArray();
        if (ours.Length > 0)
        {
            _notifications.Cancel(ours);
        }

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
                    NotifyAutoCancelTime = reminder.NotifyAt.AddDays(1),
                    Android = new AndroidScheduleOptions
                    {
                        // Study reminders are intentionally non-time-critical;
                        // the OS may batch them for battery life (#3937).
                        ScheduleMode = AndroidScheduleMode.InexactAllowWhileIdle,
                    },
                },
                Android = new AndroidOptions
                {
                    ChannelId = ChannelId,
                    AutoCancel = true,
                    LaunchAppWhenTapped = true,
                },
            };
            if (!await _notifications.Show(request).WaitAsync(ct))
            {
                throw new InvalidOperationException($"local reminder {reminder.NotificationId} was not scheduled");
            }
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
        id is > DailyPerekReminderPlanner.NotificationIdBase and <= DailyPerekReminderPlanner.NotificationIdBase + 929;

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
