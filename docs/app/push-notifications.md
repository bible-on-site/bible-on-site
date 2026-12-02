# App Notifications (#1097, #3937)

Android and iOS notification delivery is split into two independent lanes:

1. **Daily-perek reminders are local notifications.** The app uses the
   bundled learning schedule to schedule a rolling offline window on the
   device. They do not depend on FCM or on a network connection.
2. **Central system alerts are push notifications.** Operator-authored app
   announcements are published to the FCM topic `system_alerts` only after the
   user explicitly opts in.

The pre-split central `daily_perek` push lane is retained only for old app
versions and for one-time upgrade cleanup. New daily reminders must not be
sent through it.

Web push subscriptions (`/api/push/subscription`, #1096) are a separate
website feature and are outside this document except where routes share
operator credentials.

## User-facing settings

`Settings → על הפרק → התראות` exposes independent switches:

| Switch | ViewModel / preference | Delivery lane |
|---|---|---|
| התראה על הפרק היומי | `PerekPreferencesViewModel.DailyPerekReminderEnabled` / `PreferencesService.DailyPerekReminderEnabled` | local daily reminders |
| התראות מערכת | `PerekPreferencesViewModel.SystemNotificationsEnabled` / `PreferencesService.SystemNotificationsEnabled` | FCM topic `system_alerts` |

The system-alerts preference defaults off. The daily-reminder implementation
intentionally continues to store its value under the existing preference key
`dailyPerekPushEnabled`: on upgrade, a user who had enabled daily central push
already expressed daily-reminder intent, so the same stored value becomes the
local-reminder opt-in. New installs have no key and therefore remain off until
they opt in. The two preferences are independent; every combination is valid.

## Local daily-perek reminders

`DailyPerekReminderService` owns the reminder lifecycle.
`DailyPerekReminderPlanner` is pure logic over `PerekScheduleService` and the
bundled `PerekDataService`:

- resolve the current learning day with the same Jerusalem/tzeit-aware Hebrew
  date rules the rest of the app uses;
- scan forward for future study days only;
- skip Shabbat, weekly review days and inter-cycle gaps exactly as the
  schedule resolves them;
- schedule at most 48 reminders over a bounded forward scan;
- use deterministic notification ids `420000 + perekId` so duplicate logical
  reminders collapse and targeted cancellation is possible;
- plan delivery for 10:00 in the device's current time zone, resolving the
  Jerusalem/tzeit-aware learning day at each delivery instant (a morning in
  America can already belong to the next learning day);
- include title `הפרק היומי - תנ"ך על הפרק`, the resolved sefer/perek body and
  `/929/{perekId}` as tap data.

Because the database is bundled, generation and rescheduling are fully
offline. The platform adapter (`PluginLocalDailyPerekScheduler`) uses
`Plugin.LocalNotification`:

- Android channel `daily_perek_local`, rendered with the same dedicated
  monochrome `notification_book` small icon as central alerts;
- `AndroidScheduleMode.InexactAllowWhileIdle` with `AllowedDelay` capped at the
  tzeit end of the learning day that produced the payload — exact alarm
  permission is not required for this ordinary reminder, Android may batch/defer
  delivery inside that learning day without hitting the plugin's default
  one-minute grace period, and a stale payload is never delivered after tzeit;
- each refresh cancels only pending ids in the daily-perek deterministic range
  before posting the replacement rolling window;
- the plugin manifest merge restores scheduled alarms after boot/package
  replacement, and the app declares `RECEIVE_BOOT_COMPLETED` explicitly;
- Android app/channel authorization is checked before the opt-in is saved, so
  a user-blocked reminder channel cannot make the switch lie;
- while the process is alive, platform time/timezone-change notifications clear
  the .NET time-zone cache and rebuild the rolling wall-clock window. A cold
  time-zone change is caught by the next startup/reconnect reconciliation;
- cold-start taps use the plugin's captured launch details after the service
  subscribes, so process death does not lose the target perek;
- on iOS one composite notification-center delegate forwards plugin-local
  requests to the local-notification lane and remote notifications to Firebase,
  preserving foreground alerts and tap routing in both lanes.

Startup/reconnect/resume reconciliation calls `ApplyEnabledPreferenceAsync`. A
settled launch applies once; a restart or observed time-zone/permission change
builds a fresh rolling window. A bounded occurrence history remembers a
reminder whose first occurrence became due only until that learning day
expires, so a restart cannot post the second copy when a clock transition maps
two mornings to one learning day; canceled future occurrences are removed, so
re-enabling still produces the reader's initial reminder. Turning
the switch off writes the preference first and cancels every deterministic
daily-reminder id. If cancellation itself fails, `reminder.cancel_pending`
makes the next launch retry. Permission revocation does not erase the user's
stored intent: the next launch checks the live permission and reschedules when
permission is granted again. Permission denial during opt-in leaves the
preference off and offers system settings from the UI.

Reminder taps route through the same trusted app-link channel as push taps:
the URL is resolved with the website/app-link parser, and malformed or
off-site targets are ignored.

## Upgrade migration away from legacy daily push

An upgraded installation can be subscribed to the legacy central
`daily_perek` topic even though the current version no longer uses that topic
for new reminders. The migration gate prevents duplicate delivery:

1. `PreferencesService.HasStoredDailyPerekReminderPreference` identifies an
   installation with a pre-split daily preference. A fresh install has no
   legacy subscription to retire.
2. Before the first local window may be scheduled,
   `PushNotificationService.RetireAsync` initializes FCM, unsubscribes
   `daily_perek`, and reconciles central registration for the new
   `system_alerts` shape. If system alerts are off it also best-effort removes
   the central registration row.
3. Only after success does `DailyPerekReminderService` write
   `push.legacy_daily_retired=1` and schedule local reminders.
4. Failure leaves the completion marker absent and stores/refreshes the legacy
   pending-unsubscribe marker. Startup and reconnect retry migration; local
   reminders are not scheduled while retirement is pending.
5. If migration happens because the user opted out, cancellation of local
   reminders still proceeds locally and legacy retirement is retried
   opportunistically.

This exact-once gate is intentionally conservative: a retirement-state error
is treated as not retired rather than risking simultaneous central and local
daily reminders.

## Central system alerts

`PushNotificationService` is now only the central-alert lane:

- FCM topic and Android channel id: `system_alerts`;
- Android channel label: `התראות מערכת`;
- preference: `systemNotificationsEnabled` (default false);
- registration fingerprint and stored topics use `system_alerts`;
- legacy `daily_perek` is kept only as the migration/cleanup topic and as the
  backend sender used by pre-split app versions.

Opt-in requests OS notification permission lazily, subscribes to
`system_alerts`, persists the preference and best-effort POSTs the verified
registration. Opt-out writes the preference first, unsubscribes and best-effort
DELETEs registration. Topic unsubscribe is the real delivery opt-out; registry
cleanup is bookkeeping. A failed unsubscribe is represented in the
multi-topic `push.pending_unsubscribe` marker and retried on launch. That
marker is comma-separated, so a deferred `system_alerts` unsubscribe is not
confused with one-time legacy `daily_perek` migration state.

Startup applies the stored system-alert preference once per launch. Token
rotation and user-identity changes re-sync registration when enabled.

## Identity and device registration

Per the #1097 design, notification identity is not the Advertising ID. The
server verifies the app's silent anonymous Firebase Auth session:

- `user_id` — verified anonymous Firebase Auth uid. The server verifies the
  bearer Firebase Auth ID token and requires its subject to equal `userId`;
  it is stored redundantly as `auth_user_id`.
- `installation_id` — Firebase Installation ID (FID), rotation/migration
  metadata, not a credential.
- `token` — FCM registration token, delivery metadata and possession evidence
  for legacy-row migration, not ownership proof by itself.

`POST /api/push/device` upserts by verified `userId`; `DELETE` removes the
row after the same ownership check. A bearerless DELETE is only the pre-auth
compatibility lane and can remove only rows whose `auth_user_id` is NULL.
`legacyUserId` migration requires an unbound legacy row plus matching
installation id or FCM token, so knowing a legacy id alone cannot claim it.
Registration writes are rate-limited and the table caps new identities at
25,000 rows; existing rows and possession-matched replacements remain
available at capacity.

The stored `topics` array is diagnostic/registration metadata. Delivery uses
FCM topic membership, not per-token fan-out. New registrations normally carry
`["system_alerts"]`; pre-split rows may carry `["daily_perek"]` until their
app migrates.

## Backend senders

All sender routes share `PUSH_SEND_SECRET` and FCM HTTP v1. The Google service
account is supplied as `FCM_SERVICE_ACCOUNT_JSON`; malformed or missing
configuration fails closed.

### Legacy daily sender — keep for old app versions

`POST /api/push/device/daily` publishes the schedule reminder to FCM topic
`daily_perek`. It remains operational because pre-split app versions still
depend on it. Do not point new local-reminder versions at this lane.

An absent body broadcasts; `{ "token": "..." }` targets one controlled test
device. Invalid targeting input fails closed. The workflow
`.github/workflows/app-push-daily.yml` invokes it at 10:00 Jerusalem time on
study weekdays. Reminder payloads expire after at most 12 hours and no later
than the end of the Jerusalem study day.

### System-alert sender

`POST /api/push/device/system` publishes an operator-authored announcement to
FCM topic `system_alerts`. Body:

```json
{
  "title": "עדכון מערכת",
  "body": "תוכן ההודעה",
  "url": "/929/1",
  "token": "optional-controlled-test-token"
}
```

- `title` and `body` are required and length-bounded.
- `url` is optional; it must be an app-routable `/929/{perekId}` perek or
  article link, site-relative or absolute on the website hosts.
- omitting `token` broadcasts to `system_alerts`; supplying it targets exactly
  one device for acceptance testing. An invalid token/body is a 400, never an
  accidental broadcast.
- delivery uses Android channel `system_alerts` and a seven-day TTL.
- a fully failed send answers 502; a targeted send whose token was pruned as
  unregistered answers 404, so operator automation cannot treat a silent miss
  as success.

There is deliberately no schedule for system alerts. They are manual/operator
announcements, distinct from the deterministic daily learning reminder.

## Notification tap routing

Central and local notifications carry a `url`. `ResolveTarget`/the app-link
parser accepts site-relative `/929/{perekId}`/`article` targets and absolute
URLs on the website hosts, then routes through `AppLinkHelper.Request`.
Malformed paths, other hosts and non-web schemes are ignored; notifications
cannot navigate the app to arbitrary content.

On Android, central system-tray deliveries use the `system_alerts` channel and
the dedicated monochrome `@drawable/notification_book` small icon. Foreground
receipts are reposted by Plugin.Firebase.CloudMessaging on the same channel
and icon; cold-start and warm taps reach the plugin through `MainActivity`'s
launch-intent handoff.

## Platform configuration

| Item | Where | Notes |
|---|---|---|
| `POST_NOTIFICATIONS` | `AndroidManifest.xml` | runtime permission for both lanes on Android 13+ |
| default push channel/icon | `AndroidManifest.xml` | `system_alerts`, `@drawable/notification_book` |
| local-reminder boot restore | `AndroidManifest.xml` + plugin manifest merge | `RECEIVE_BOOT_COMPLETED` |
| `aps-environment` | iOS entitlements | required for central push only |
| `UIBackgroundModes → remote-notification` | `Info.plist` | central push/data delivery |
| Firebase config files | checked in | shared `tanah-al-haperek` project |
| `AD_ID` removed | `AndroidManifest.xml` | notifications add no advertising-id usage |

`DISABLE_PUSH` builds compile central push and the plugin-backed local
scheduler to unsupported no-ops. Unit tests use fakes and run without mobile
notification permissions.

## Operator checklist

1. Deploy `FCM_SERVICE_ACCOUNT_JSON` and the existing `PUSH_SEND_SECRET` to
   the website task.
2. Keep the legacy `app-push-daily` workflow enabled while supported
   pre-split app versions remain in use.
3. For system-alert acceptance, opt in on a signed push-enabled device, read
   its FCM token and call `POST /api/push/device/system` with that token.
   Verify background rendering and tap routing. Then use a controlled test
   audience: omit `token` so the send really travels through `system_alerts`,
   and verify an opted-in device receives it while an opted-out control device
   does not. Remove the test devices from the topic afterwards.
4. For daily reminders, verify offline behavior on device: opt in, disable
   network, restart, confirm the rolling local notifications and tap routing.
5. For upgrade acceptance, install an old opted-in build, upgrade, then
   verify legacy `daily_perek` retirement completes before the first local
   reminder is scheduled and no duplicate daily reminder arrives.
