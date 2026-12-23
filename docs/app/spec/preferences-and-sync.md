# Preferences, bookmarks, and cloud sync

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

Every user-facing setting, its storage key, default, range, and the
cross-device synchronization contract. This spec is normative for durable
state migration in a reimplementation.

Evidence: [`Services/PreferencesService.cs`](../../../app/BibleOnSite/Services/PreferencesService.cs),
[`Services/PreferencesSyncService.cs`](../../../app/BibleOnSite/Services/PreferencesSyncService.cs),
[`Services/SyncStampingPreferencesStorage.cs`](../../../app/BibleOnSite/Services/SyncStampingPreferencesStorage.cs),
[`Helpers/MinhagPreferences.cs`](../../../app/BibleOnSite/Helpers/MinhagPreferences.cs),
[`Pages/PreferencesPage.xaml`](../../../app/BibleOnSite/Pages/PreferencesPage.xaml).

## 1. Storage architecture

- Settings persist in **MAUI Preferences** (platform-native key/value
  stores: Android SharedPreferences, iOS NSUserDefaults, Windows
  LocalSettings) through the `IPreferencesStorage` abstraction.
- At startup the storage is wrapped in the **sync-stamping decorator**
  (`SyncStampingPreferencesStorage`): every write/delete stamps the key
  with a UTC-ms timestamp (+ tombstone flag for deletes) in a parallel
  stamp store — the raw material of cloud sync.
- **Bookmark names** additionally live in a file in the app-data directory
  (`bookmarked-perek-names.json` — the path is injected as
  `bookmarkNamesPath`), because user-authored names can exceed platform
  preference-size comfort; a legacy migration path reads older storage.
- All preference changes raise a single `PreferencesChanged` event;
  readers/pages subscribe and re-render live. Writes normalize and clamp at
  the service boundary — corrupt/out-of-range stored values can never
  produce invalid state.

## 2. Key inventory (normative)

Types are the canonical stored shapes. "Synced" = cloud-synced (#1095);
the one deliberate exception is marked.

### Reading

| Key | Type | Default | Range/values | Synced |
| --- | --- | --- | --- | --- |
| `perekToLoad` | int | 0 (Todays) | 0=today's perek, 1=last learnt | yes |
| `lastLearntPerek` | int | absent | 1-929; absent = none (deletion is tombstoned) | yes |
| `inlineCommentaryLimit` | int | 5 | clamp 1-100 | yes |
| `qriynotEnabled` | bool | true | קריינות master toggle | yes |
| `masoraMenuEnabled` | bool | false | masora tile/menu visibility | yes |
| `taamimMode` | int | 0 (Meshulav) | 0/1/2 = meshulav/tachton/elyon; invalid → meshulav | yes |
| `aliyahCustom` | string | `all` | `all`, `חב"ד`, `עדות המזרח`, `אשכנז` — invalid → `all` | yes |
| `haftaraCustom` | string | `all` | `all`, `sefaradi`, `ashkenazi`, `temani` — invalid → `all` | yes |

Minhag labels: aliyah picker shows `כל המנהגים` plus the three customs;
haftara picker `כל המנהגים`, `ספרדים`, `אשכנזים`, `תימנים`. Variants whose
id names several customs are shared; when a parasha publishes no variant
for the custom, **all** published variants stay visible as the documented
fallback rather than dropping the reading.

### Display

| Key | Type | Default | Range | Synced |
| --- | --- | --- | --- | --- |
| `fontFactor` | double | 1.0 | master scale | yes |
| `readingLetterSpacing` | double | 0.65 | clamp 0-2 | yes |
| `pasukFontPercent` | double | 100 | clamp 50-200 | yes |
| `perushFontPercent` | double | 100 | clamp 50-200 | yes |
| `articleFontPercent` | double | 100 | clamp 50-200 | yes |
| `inAppBackButton` | int | 0 (PlatformDefault) | 0/1/2 = default/show/hide; **Android-only device override, explicitly NOT synced** | **no** |
| `alwaysOnTop` | bool | false | Windows-only window pinning; **explicitly NOT synced so it cannot leak to other platforms** | **no** |

### Divine-name masking

| Key | Type | Default | Values | Synced |
| --- | --- | --- | --- | --- |
| `divineNameMaskingEnabled` | bool | true | master toggle | yes |
| `divineNameMaskElohim` | string | `hyphen` | per-name option names (`asis`/`elokim`/`hyphen`/…) | yes |
| `divineNameMaskElohimCustom` | string | "" | custom replacement | yes |
| `divineNameMaskYhwh` | string | `heh` | no `asis` allowed for yhwh | yes |
| `divineNameMaskYhwhCustom` | string | "" | | yes |
| `divineNameMaskEl` | string | `hyphen` | no custom for el | yes |
| `divineNameMaskShaddai` | string | `asis` | | yes |
| `divineNameMaskShaddaiCustom` | string | "" | | yes |

Masking ships **enabled** with אל → א-ל (#2404); explicit stored choices
are honored on load. Stored options apply at load time and re-render open
pages when they differ from ambient state.

### Audio

| Key | Type | Default | Range | Synced |
| --- | --- | --- | --- | --- |
| `recitationSpeed` | double | 1.0 | clamp 0.5-2.0 | yes |
| `recitationVolume` | double | 1.0 | clamp 0-1 | yes |
| `lessonsVolume` | double | 1.0 | clamp 0-1 | yes |
| `effectsVolume` | double | 1.0 | clamp 0-1 | yes |
| `recitationVersePauseMs` | double | -1 | -1 = original gaps; custom clamp ≤5000 | yes |
| `recitationAutoScroll` | bool | true | missing legacy settings default on (#3890) | yes |

### Notifications

| Key | Type | Default | Synced |
| --- | --- | --- | --- |
| `dailyPerekPushEnabled` | bool | (see [notifications.md](notifications.md)) | yes |
| `systemNotificationsEnabled` | bool | (same) | yes |

### Bookmarks

| Key | Type | Notes | Synced |
| --- | --- | --- | --- |
| `bookmarkedPerakim` | JSON int array (sorted) | the bookmark ids; corrupt JSON resets to empty **with a diagnostic trace** — never silent loss | yes |
| `bookmarkedPerekNames` | JSON dict int→string (app-data file) | user-authored custom names; canonicalized to drop entries without a matching bookmark id; corrupt JSON loses only the labels, never the ids | yes |

### Other stored keys in the same container

- `RecentSearches.v1` — search history ([search.md](search.md)) — **not** synced.
- `cloudSyncDeviceId` — the sync device identity (§4) — not synced itself.
- `BibleOnSite.WindowsNavPanePinned` — Windows-only nav-pane collapse state — not synced.
- `BibleOnSite.WindowsWindowPlacement` — Windows-only window rectangle/maximized token ([navigation.md](navigation.md) §8) — not synced.
- The sync stamp store itself (parallel key set).
- Notification scheduling state — see [notifications.md](notifications.md).

## 3. Preferences screens

### Overview page (PreferencesPage)

Category rows with icon, title, live summary line, chevron:

| Row | Summary content | Destination |
| --- | --- | --- |
| תצוגה | `גודל גופן {P0}` | DisplayPreferencesPage — font master + category percents, letter spacing, in-app-back tri-state (Android), always-on-top (Windows) |
| על הפרק | perek-to-load summary | PerekPreferencesPage — today's/last-learnt choice, inline commentary limit, qriynot toggle, masora menu, taamim mode, aliyah/haftara customs, divine-name masking options |
| סימניות | bookmarks count summary | BookmarksPage |
| חבילות הרחבה | pack states summary | ExtensionPacks management (same-instance swap, below) |
| קריינות | playback summary | RecitationPreferencesPage — speed, verse pause, auto-scroll, per-sefer install management |
| שמע | volumes summary | SoundPreferencesPage — recitation/lessons/effects volumes |
| תמיכה | — | SupportPreferencesPage — accessibility statement, log export, contact ([misc-screens.md](misc-screens.md)) |

### The `?section=packs` contract

Navigating to `PreferencesPage?section=packs` swaps the overview content
for the ExtensionPacksView **on the same page instance** (used by
download-deep-links, e.g. `startPerushimDownload` auto-triggers the
perushim download). A later section-less entry must restore the overview —
the packs view must never trap the page (#2926).

### BookmarksPage

- Lists bookmarked perakim with their (custom or canonical) names;
  tapping opens the reader at the perek.
- Rename affordance edits the custom name; remove deletes the bookmark.
- Ordering: canonical perek order unless customized — see gaps.

## 4. Cloud sync contract (#1095)

Firestore on Android/iOS; local-only elsewhere (the sync service runs but
the cloud store is a no-op implementation).

### Identity

- Users are **anonymous Firebase Auth** — there is no login UI. Anonymous
  users never sync until the anonymous session exists.
- Device identity: `cloudSyncDeviceId` — a random GUID (format `N`)
  generated once per install, stored locally, never synced.

### Document shape

One document per user in Firestore: a map of key → entry
`{ value, updatedAtMs, deviceId, tombstone? }`. Values use the canonical
shapes the local storage layer writes (ints, doubles, bools, strings, the
bookmark JSON strings). Unknown remote keys (written by a newer app
version) pass through the merge untouched — re-uploaded but never applied
locally (**forward compatibility is contractual**).

### Merge semantics (normative)

1. **Field-level last-writer-wins** by per-key timestamp. On equal stamps
   the remote wins (the remote document is already converged — no extra
   write needed).
2. **Tombstones**: deleting a key (e.g. clearing last-learnt) records a
   tombstone so the delete wins by timestamp instead of resurrecting an
   older value from another device.
3. **First sync after upgrade**: keys existing locally with no stamp are
   stamped "now" — existing local preferences become the cloud truth (the
   triage decision: never wipe a user's existing settings).
4. **Rejected-value healing**: a remote winner whose value fails local
   validation is not applied; the local canonical value re-enters the
   document **with the winner's original stamp** so the convergence math
   stays honest.
5. **Bookmark invariant reconciliation**: ids apply before names (a name
   for a not-yet-existing bookmark is invalid); after independent
   field-level merges the names map is reconciled against the merged ids —
   a name cannot exist without its bookmark, so the canonical local repair
   replaces the merged names entry instead of resurrecting metadata for a
   deleted perek. Older clients continue to see the untouched id-array
   format. JSON spelling differences (escaping/key order/whitespace) are
   not edits.
6. Winners' stamps are recorded verbatim — the next round compares against
   the remote truth, not the apply moment.
7. Local writes trigger a **debounced** re-sync; sync failures keep local
   state and retry on the next change/launch.
8. Sync starts at app startup (`StartAsync`) fire-and-forget — never
   blocking first navigation.

## 5. Failure and corruption handling (normative)

- Corrupt JSON in stored bookmarks/names resets the affected value with a
  console diagnostic — invisible data loss must leave a trace.
- Enum-typed values falling outside defined members normalize to defaults.
- All numeric writes clamp at write time; reads normalize too, so manual
  store edits can't produce invalid state.
- A reimplementation must treat the stored keys as a **migration source**:
  users upgrading from the MAUI app carry these exact key names and shapes
  — see [durable-state.md](durable-state.md).

## Acceptance criteria

- AC-1: Changing a font size re-renders open readers without restart and
  persists across restarts.
- AC-2: Setting an out-of-range value programmatically clamps; corrupt JSON
  bookmarks reset with a diagnostic trace.
- AC-3: Two devices sharing an account converge: last writer wins per key;
  a deletion on one device deletes everywhere.
- AC-4: A fresh install on a second device adopts the cloud document
  without destroying it (unknown keys survive round-trips).
- AC-5: `inAppBackButton` set on Android never appears on the user's iOS
  device.
- AC-6: Clearing last-learnt on one device propagates as a deletion, not a
  resurrection of the older value.
- AC-7: Sync never blocks startup and never wipes settings on a failed
  fetch.
- AC-8: The packs-section navigation swap restores the overview on re-entry.

## Test mapping

- Unit: `PreferencesServiceTests` (defaults/clamping/normalization/
  corruption), `PreferencesSyncServiceTests` (merge matrix, tombstones,
  healing, bookmark reconciliation, forward-compat pass-through),
  `SyncStampingPreferencesStorageTests`, `MinhagPreferences` tests.
- Mobile e2e: preferences round-trip scenarios; Firebase-emulator sync
  scenarios.

## Gaps

- Exact per-page layout of preference detail pages (control types, stepper
  granularity) is design detail; the value contracts are specified.
- Bookmark custom ordering is not a feature at the pinned commit.
- The Firestore security rules / collection path live server-side — see
  [data-contracts.md](data-contracts.md) gaps.
