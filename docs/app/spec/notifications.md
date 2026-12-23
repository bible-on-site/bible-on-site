# Notifications

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

Two independent lanes (#1097, #3937): **local daily-perek reminders** fully
on-device, and **central system alerts** over FCM after explicit opt-in.
The engineering doc [`docs/app/push-notifications.md`](../push-notifications.md)
carries the full implementation trace; this spec is the behavioral contract.

## 1. User-facing settings

`Settings → על הפרק → התראות` exposes two independent switches; every
combination is valid:

| Switch | Preference key | Default | Lane |
| --- | --- | --- | --- |
| התראה על הפרק היומי | `dailyPerekPushEnabled` | off for new installs | local reminders |
| התראות מערכת | `systemNotificationsEnabled` | off | FCM `system_alerts` |

The daily switch deliberately reuses the pre-split key: an upgraded user
who enabled daily central push already expressed daily-reminder intent, so
their stored value becomes the local-reminder opt-in. New installs have no
key and stay off.

## 2. Local daily-perek reminders (normative)

- Generated **fully offline** from the bundled schedule — no network, no
  FCM dependency.
- Planning rules:
  - learning days resolve with the Jerusalem/tzeit-aware rules of
    [learning-calendar.md](learning-calendar.md) §2;
  - scan forward for **future study days only** — skip Shabbat, weekly
    review days, and inter-cycle gaps exactly as the schedule resolves them;
  - at most **48 reminders** over a bounded forward scan;
  - deterministic notification ids **`420000 + perekId`** — duplicates
    collapse, targeted cancellation is possible;
  - delivery at **10:00 device-local time**, resolving the learning day at
    each delivery instant (a morning in America can already belong to the
    next Jerusalem learning day);
  - payload: title `הפרק היומי - תנ"ך על הפרק`, body with the resolved
    sefer/perek, tap data `/929/{perekId}`.
- Platform delivery:
  - Android channel `daily_perek_local`, monochrome `notification_book`
    small icon (same icon as central alerts);
  - `InexactAllowWhileIdle` scheduling with `AllowedDelay` capped at the
    tzeit end of the producing learning day — no exact-alarm permission
    required, batching inside the learning day is acceptable, and a stale
    payload is never delivered after tzeit;
  - refresh cancels only pending ids in the deterministic range before
    posting the replacement rolling window;
  - boot/package-replacement restoration via the plugin's manifest merge +
    declared `RECEIVE_BOOT_COMPLETED`;
  - the OS notification authorization is checked **before the opt-in is
    saved** — a user-blocked channel cannot make the switch lie; denial
    leaves the preference off and offers system settings;
  - permission revocation does not erase stored intent — the next launch
    re-checks and reschedules when permission returns;
  - time/timezone changes while alive rebuild the rolling wall-clock
    window (the .NET timezone cache is cleared first); cold changes
    reconcile at next startup/reconnect;
  - a bounded occurrence history prevents double-posting when a clock
    transition maps two mornings onto one learning day, without breaking
    re-enable.
- Reconciliation entry points: settled launch (once), restart, reconnect,
  resume, permission change — all funnel to `ApplyEnabledPreferenceAsync`.
- Turning the switch off writes the preference first, then cancels every
  deterministic id; a failed cancellation leaves `reminder.cancel_pending`
  so the next launch retries.
- Taps route through the same trusted app-link channel as push taps —
  malformed or off-site targets are ignored.

## 3. Legacy migration (exactly-once, conservative)

An upgraded install may still be subscribed to the legacy central
`daily_perek` topic. The migration gate prevents duplicate delivery:

1. Only installs with a stored pre-split preference migrate (fresh installs
   have nothing to retire).
2. **Before the first local window is scheduled**, FCM unsubscribes
   `daily_perek` and reconciles central registration for the new shape.
3. Only after success is the completion marker `push.legacy_daily_retired=1`
   written and local scheduling proceeds.
4. Failure leaves the marker absent (state errors count as *not retired*)
   and startup/reconnect retry — local reminders are never scheduled while
   retirement is pending.
5. The deferred-unsubscribe marker `push.pending_unsubscribe` is
   comma-separated per topic — a deferred `system_alerts` unsubscribe is
   never confused with legacy migration state.

## 4. Central system alerts

- FCM topic + Android channel: `system_alerts` (channel label
  `התראות מערכת`); seven-day TTL; monochrome book icon.
- Opt-in: requests OS permission lazily → subscribes the topic → persists
  the preference → best-effort POSTs the verified device registration.
- Opt-out: writes the preference first → unsubscribes → best-effort DELETE.
  Topic unsubscribe is the real delivery opt-out; registry cleanup is
  bookkeeping. Failed unsubscribes persist in the pending marker and retry
  on launch.
- Startup applies the stored preference once per launch (idempotent
  re-subscribe covers reinstalls/token churn); token rotation and
  user-identity changes re-sync when enabled.
- Content: operator-authored manual announcements — deliberately **no
  schedule**. Server-side body contract: required length-bounded
  title/body, optional `/929/{perekId}`-family url, optional single-device
  test token (invalid input is a 400, never an accidental broadcast).

## 5. Device registration contract

Notification identity is **not** the Advertising ID (AD_ID is explicitly
removed from the manifest):

- `user_id` — the verified anonymous Firebase Auth uid (the server verifies
  the bearer ID token's subject matches);
- `installation_id` — Firebase Installation ID (rotation/migration
  metadata, not a credential);
- `token` — FCM registration token (delivery metadata).
- `POST /api/push/device` upserts by verified userId; `DELETE` after the
  same ownership check. Legacy-row migration requires an unbound legacy row
  plus matching installation id or FCM token — knowing a legacy id alone
  cannot claim it. Table caps at 25,000 rows.
- The stored `topics` array is diagnostic metadata — delivery uses FCM
  topic membership, not per-token fan-out.

## 6. Notification tap routing (normative)

All notification taps carry a `url` validated by the app-link parser
([navigation.md](navigation.md) §6): site-relative `/929/...` targets or
absolute URLs on the website hosts. Malformed paths, other hosts, and
non-web schemes are **ignored** — notifications can never navigate the app
to arbitrary content. Cold-start taps survive process death through the
plugin's captured launch details; on iOS one composite notification-center
delegate forwards plugin-local requests to the local lane and remote
notifications to Firebase, preserving foreground alerts and tap routing in
both lanes.

## 7. Platform configuration contract

| Item | Value |
| --- | --- |
| Android permission | `POST_NOTIFICATIONS` (runtime, Android 13+) — requested lazily at opt-in |
| Android boot restore | `RECEIVE_BOOT_COMPLETED` declared |
| Default FCM channel/icon | `system_alerts` / `@drawable/notification_book` |
| iOS background mode | `remote-notification` |
| iOS push environment | development in debug entitlements, production in distribution |
| Compile flag | `DISABLE_PUSH` builds compile both lanes to unsupported no-ops |

## Acceptance criteria

- AC-1: Opting in to daily reminders and disabling network still produces
  the rolling reminders after restart — fully offline.
- AC-2: A reminder fires at 10:00 device-local on study days only, never on
  Shabbat/review days/gaps.
- AC-3: Tapping a reminder opens the reader at the correct perek — including
  cold start.
- AC-4: Upgrading a legacy subscribed install never produces duplicate
  daily reminders: local scheduling waits for confirmed retirement.
- AC-5: Blocking notifications at the OS level while opting in leaves the
  switch off and offers system settings.
- AC-6: Revoking and re-granting permission restores reminders without
  losing the stored preference.
- AC-7: An opted-out device never receives a system-alerts broadcast; an
  invalid operator payload never accidentally broadcasts.
- AC-8: A notification carrying `https://evil.example/x` or a malformed url
  does nothing on tap.

## Test mapping

- Unit: `DailyPerekReminderService`/planner tests (schedule resolution,
  id determinism, occurrence history, cancel-pending), `PushNotification*`
  tests (migration gate matrix, pending-unsubscribe topics),
  `PluginLocalDailyPerekScheduler` tests.
- Manual/device-only: real FCM delivery and boot restoration (the operator
  acceptance checklist in the engineering doc).

## Gaps

- Server-side operator tooling and workflows are infrastructure, specified
  here only where the app contract depends on them.
- Exact notification visual layout is platform-rendered; the contract is
  channel/icon/title/body/tap data.
