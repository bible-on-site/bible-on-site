# Durable state matrix

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

Every piece of state the app leaves on a device, where it lives, and what
a reimplementation must do about it. This is the migration inventory for
the technology switch: users update in place, and their state must either
be read, migrated, or deliberately reset — never silently lost.

Platform storage primitives at the pinned commit: Android SharedPreferences,
iOS NSUserDefaults, Windows LocalSettings (all via MAUI Preferences),
plus the app-data directory (files) and cache directory per platform.

Android migration fact: MAUI Essentials uses the platform default
SharedPreferences store when no shared name is supplied. For the production
application id that XML file is `com.tanah.daily929_preferences.xml`. The MAUI
storage API writes strings, integers, booleans, longs, and floats using the
matching Android XML element types; doubles are strings rendered with the
invariant culture. Its supported-type surface also has `DateTime` as a long and
`DateTimeOffset` as a string, but the production preference inventory does not
use those types. The public MAUI API does not write string sets; `<set>` remains
only a defensive Android XML shape for a reader. A migration reader must treat
corrupt XML, malformed primitive payloads, and wrong-typed entries as unreadable
input rather than a reason to reset user-authored state.

## 1. Preference keys (platform key/value store)

### User settings — cloud-synced, migration-critical

The full key/default/shape inventory is normative in
[preferences-and-sync.md](preferences-and-sync.md) §2. Headline keys:
`perekToLoad`, `lastLearntPerek`, `inlineCommentaryLimit`, `qriynotEnabled`,
`masoraMenuEnabled`, `taamimMode`, `aliyahCustom`, `haftaraCustom`,
`fontFactor`, `readingLetterSpacing`, `pasukFontPercent`,
`perushFontPercent`, `articleFontPercent`,
`divineNameMaskingEnabled` + 7 per-name mask keys, `recitationSpeed`,
`recitationVolume`, `lessonsVolume`, `effectsVolume`,
`recitationVersePauseMs`, `recitationAutoScroll`, `dailyPerekPushEnabled`,
`systemNotificationsEnabled`, `bookmarkedPerakim`, `bookmarkedPerekNames`.

### Device-local keys — not synced, migration-relevant

| Key | Content | Migration note |
| --- | --- | --- |
| `inAppBackButton` | Android-only back-button tri-state | device-specific by design — read on Android only |
| `alwaysOnTop` | Windows-only window pinning | device-specific by design — read on Windows only and never sync it to other platforms |
| `BibleOnSite.WindowsNavPanePinned` | Windows nav pane collapse | Windows-only; a desktop reimplementation concern |
| `BibleOnSite.WindowsWindowPlacement` | Windows window rectangle/maximized token (`rect\|maximized`) | Windows-only; preserve so the desktop reimplementation restores the same position without inheriting invalid off-screen bounds |
| `cloudSyncDeviceId` | sync device identity (GUID-N) | preserve so the device's sync authorship history stays coherent |
| sync stamp store | per-key timestamps + tombstones (parallel key set written by `SyncStampingPreferencesStorage`) | needed if the rewrite keeps the same sync document semantics; resetting stamps re-uploads everything as new — acceptable but lossy |
| `RecentSearches.v1` | search history JSON | convenience state |
| `push.legacy_daily_retired` | exact-once migration marker | irrelevant in a rewrite (no legacy lane), but reading it costs nothing |
| `push.pending_unsubscribe` | deferred topic unsubscribes | honor or complete at migration |
| `reminder.cancel_pending` | failed-reminder-cancellation retry flag | honor at migration |
| e2e marker files/keys | test-only | ignore |

### Notification scheduling state

Platform-side scheduled notifications (deterministic ids `420000 + perekId`)
live in the OS scheduler, not the app store — a rewrite that re-registers
them must not duplicate or drop the user's rolling window
([notifications.md](notifications.md)).

## 2. App-data directory files

| Path | Content | Owner / spec |
| --- | --- | --- |
| `sefaria-dump-5784-sivan-4.tanah_view.sqlite` (+`.srcver`) | the working copy of the content database | [data-contracts.md](data-contracts.md) — the rewrite may use its own copy; the file format is stable content |
| `sefaria-dump-5784-sivan-4.perushim_catalog.sqlite` (+`.srcver`) | commentary catalog copy | same |
| `sefaria-dump-5784-sivan-4.perushim_notes.sqlite` (+`.removed` tombstone) | commentary notes (pack content) | [extension-packs.md](extension-packs.md) — hundreds of MB; reuse if the pack contract is kept |
| `recitation-catalog.json` copy/cache artifacts | recitation catalog working state | [recitation.md](recitation.md) |
| `extensions/recitation/{playbackSha256}.ogg` or `{audioSha256}.mp3` (+ possible `.download` fragments) | installed recitation audio, hash-named by playback variant ([recitation.md](recitation.md) §1) | reuse: filenames are content hashes — re-verifying is cheap |
| `asset_packs/{version}-{build}/` | generation-scoped extraction caches | disposable — sweep or ignore; current generation only |
| `starter_cache.json` | article/author snapshot including article revisions | readable JSON — reuse or refresh; revision-bearing rows drive cache invalidation |
| `article-content-cache.sqlite` | durable revision-keyed article bodies (`article_content_cache`) | disposable/revalidatable, but preserving it avoids network dependence; never treat a row as current without matching the starter revision ([articles.md](articles.md) §8) |
| `moadim_cache.json` | moadim catalogue snapshot | same |
| `bookmarked-perek-names.json` | bookmark custom names | migration-critical (user-authored data) |
| diagnostic logs | support export state | not migration-relevant |

## 3. Cache directory

| Path | Content | Note |
| --- | --- | --- |
| `hebrew-search.sqlite` (+ delivered-index staging + `.delivered-fat` rejection markers) | derived FTS5 index | disposable by design — the rewrite can rebuild or re-adopt; never migrate blindly because layout generations differ |
| `perek-illustrations/{sha256(s3-key)}.webp` | downloaded editorial illustration display variants | disposable and content-addressed by key hash; safe to preserve as an offline optimization, with zero-length/corrupt candidates replaced ([perek-reader.md](perek-reader.md) §4) |

## 4. OS-held state outside app storage

| State | Where | Migration concern |
| --- | --- | --- |
| Scheduled local notifications | OS scheduler | re-register deterministically (§1) |
| FCM topic subscriptions | Firebase/cloud | keyed to the FCM token, which survives app updates on the same install — re-verify opt-in state at first launch |
| Delivered store asset packs | Play PAD / Apple managed assets / Windows optional packages | store-managed — visible to the same application identity; a rewrite with the same identity keeps them |
| Firebase anonymous auth session | Android: plaintext JSON in the SDK's SharedPreferences store (firebase-auth ≤ 23.2.0, as shipped); iOS: keychain | **critical**: the anonymous uid keys the sync document and push registration. Android continuity design: [../android-firebase-continuity.md](../android-firebase-continuity.md) — losing the uid strands the cloud document (a fresh anonymous user starts empty; last-writer-wins would then erase nothing but also restore nothing) |
| Firebase installation ids | Android: `PersistedInstallation.<persistenceKey>.json` in the app sandbox files directory; iOS: keychain | same continuity concern — the file survives Android in-place upgrade |

## 5. Migration requirements (normative)

1. **Read, don't reset**: every user setting in §1 must migrate. Resetting
   to defaults is a regression users will notice (font sizes, bookmarks,
   masking customs).
2. **Bookmarks are user-authored data** — both ids and custom names.
3. **Downloaded content** (notes DB, recitation audio) should be reused
   where the pack contract is preserved — re-downloading hundreds of MB
   silently is a UX regression, though not data loss.
4. **Cloud continuity**: if the anonymous-uid chain breaks, the rewrite
   must not overwrite the cloud document with empty state. The safe order:
   adopt remote truth first, then merge local migrated state by timestamp.
5. **Never migrate blindly forward**: cache-format generations (search
   index layouts) are deliberately disposable; only the documented stable
   formats carry over.
6. **Verification before trust**: hash-named audio and validated databases
   re-verify before use regardless of migration path — the verification
   contract is unchanged.

## Acceptance criteria

- AC-1: After an in-place update to the reimplementation, the user's font
  sizes, reading position preference, bookmarks (with names), masking
  customs, and audio settings are intact.
- AC-2: Installed recitation audio either plays without re-download or the
  user is clearly informed before a large re-download.
- AC-3: The daily reminder schedule continues without duplication after
  migration.
- AC-4: The cloud sync document converges rather than being overwritten
  with empty/default state.
- AC-5: No stale-generation cache file is read as if current.
- AC-6: On Windows, nav-pane state and window placement restore within
  valid visible bounds after migration; on any platform, a preserved
  article cache row is used only when its starter revision still matches.

## Test mapping

- The migration itself is not testable at the pinned commit (no rewrite
  exists) — this matrix is the acceptance input for the rewrite's migration
  test plan. Existing unit tests pinning the formats: preferences storage
  tests, cache serialization tests, packaged-database marker tests,
  bookmark names file tests.

## Gaps

- Exact platform file-system locations are platform conventions (app-data/
  cache/FileSystem.AppDataDirectory equivalents) — the rewrite targets
  native equivalents.
- The Firebase anonymous-session continuity question (§4) is resolved as a
  design in [../android-firebase-continuity.md](../android-firebase-continuity.md):
  the rewrite pins the production pre-encryption Firebase closure so
  continuity reduces to Android's in-place-upgrade sandbox preservation, with
  a tiered harness proof plan. Production-shaped device evidence remains
  pending behind the owner gate.
