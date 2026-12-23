# Extension packs: delivery, lifecycle, removal

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

Large optional content — commentary notes and recitation audio — ships as
store-delivered extension packs so the base app stays small. The detailed
engineering doc is [`docs/app/extension-packs.md`](../extension-packs.md);
this spec extracts the **behavioral contract** a reimplementation must
preserve (the engineering doc remains the reference for packaging/release
mechanics, which are infrastructure rather than app behavior).

## 1. Pack inventory

| Pack | Payload | Delivery per platform |
| --- | --- | --- |
| Commentary notes | `….perushim_notes.sqlite` (current generation includes note/perush reading-metric tables) + `….hebrew_search.sqlite` (prebuilt FTS5 index — the device never rebuilds it, #2222) | Android: PAD on-demand pack `perushim_notes` inside the AAB. iOS: Apple-hosted managed pack `perushim-notes-slim`. Windows: MSIX optional package / Store durable add-on, with HTTPS release-payload fallback |
| Recitation audio ×39 sefarim | `recitation_{seferId}.zip` of SHA-named playback files — `{playbackSha256}.ogg` for the catalogued 24 kbps ogg-opus variant, or `{audioSha256}.mp3` when no derived variant exists. The opus variant is catalogued for Android/iOS packaging; Windows packs carry the archival MP3 | Android: PAD `recitation_{seferId}`. iOS: managed `recitation-{seferId}`. Windows: optional packages/add-ons + fallback |
| Commentary catalog (~40 KB) | perush metadata | **bundled in the app**, refreshed by hash — never a pack |
| Recitation catalog | `recitation-catalog.json` tracks/hashes/timings | **bundled in the app** — never a pack |

- Pack naming is charset-constrained per store: underscores on Android
  (`recitation_1`), hyphens on Apple (`recitation-1`) and in MSIX identity
  names (`54181DoradSoft.929-.recitation-1`).
- **Debug builds bundle the payloads** because local/simulator installs
  cannot reach store delivery; store release builds never do.
- The notes pack carries the **slim** search-index layout (`notes_documents`
  stores note identity only; hit bodies resolve from `note_blob` rows —
  #3309). Older fat-layout indexes are still read from legacy caches and
  swapped out when the slim pack (re)delivers. Incompatible layouts use
  **distinct pack identifiers** (`perushim-notes` vs `perushim-notes-slim`)
  because Apple serves the current pack version to older app builds too —
  an immutable compatibility rule for any future layout change.

## 2. Install paths (user-facing behavior)

- **Commentary**: when the OS has already delivered the pack, the DB copies
  into app-data on first use — no user action, no download. The Preferences
  download button explicitly fetches the pack (`הורדת חבילת פירושים`),
  then validates the copy against the bundled catalog before marking it
  available. Validation failure = unavailable, never partial use.
- **Recitation**: installing resolves the selected perakim to their sefer
  packs, fetches each zip, verifies zip SHA-256 + size + exact entry
  inventory against the bundled catalog, then extracts tracks to
  `extensions/recitation/{playbackSha256}.ogg` (or `{audioSha256}.mp3`
  without a derived variant) with per-file hash verification and atomic
  rename. **Completed chapters survive cancellation.**
- Download progress is visible in the extension-packs management UI
  (Preferences → packs) and in the reader's in-place download states
  ([recitation.md](recitation.md) §2).
- Delivery failures degrade to "not installed" with retry — never to
  corrupt or partial content.

## 3. Update behavior

- Pack data is **app-release-coupled**: catalogs bundle with the app; pack
  bytes ride the same release. There is no independent server-side content
  channel.
- On app update the stores redeliver changed packs automatically.
  Commentary compares `build_timestamp` on every init and replaces the
  local DB when the store copy is newer. Recitation reuses local playback
  files whose hash still matches the new catalog and re-extracts only
  changed books; when a new derived ogg-opus variant appears, the install
  state follows the playback file, while the archival MP3 is retained only
  until its verified replacement installs and is then swept as obsolete.
  Word timings live in the bundled catalog so
  timing fixes ride app releases without re-downloading unchanged audio.
- Extraction caches are generation-scoped (`asset_packs/{version}-{build}`)
  so an updated app re-extracts rather than trusting stale copies; prior
  generations are swept. `UpdateAsync` also sweeps audio files the current
  catalog no longer references plus aborted `.download` fragments — never
  while a download holds its gate.
- The iOS release pipeline reuses unchanged pack versions server-side
  (receipt-proven content equality, never inferred from identifiers) — this
  is release infrastructure; the app-side contract is only that a changed
  pack must preserve the read contract of older builds on the same channel.

## 4. Removal semantics (normative, #2098)

- **Recitation removal is clean**: deleted playback files stay deleted
  until the user downloads again — init never re-downloads audio on its own.
- **Commentary removal needs a tombstone**: because the store keeps its
  copy delivered, deleting the app-data DB alone is silently undone on the
  next init. Deliberate removal writes a persistent `.removed` marker
  honored by initialization; reinstalling clears it.
- The OS may evict or the user may remove store-side copies independently
  (Windows optional packages are removable from Settings → Apps); the app
  treats that as "not delivered" and offers download again — app-owned
  extracted/cached copies never resurrect.
- Platform truth: Android PAD has no pack-deletion API (bytes are
  Play-managed until uninstall); iOS managed packs support removal and
  system eviction under storage pressure.

## 5. State model exposed to the user

- `RecitationService.IsInstalled` means only "catalog loaded" — true on
  every properly packaged release even with zero audio. The user-facing
  three-state summary (**not installed / partial / installed**) is computed
  purely from verified on-disk files, never from delivery bookkeeping or
  the playback preference.
- The extension-packs management screen (Preferences → packs, or the
  `?section=packs` swap-in) shows per-pack state, sizes, progress, and the
  download/remove actions. Exact screen behavior:
  [preferences-and-sync.md](preferences-and-sync.md) §screens.

## 6. Fallback delivery (HTTPS release payloads)

On runtimes without managed delivery — iOS < 26, unsigned/dev builds,
sideloaded or Store-unconfigured Windows installs — the same payload bytes
download over HTTPS from the `app-v{version}` GitHub release assets into
the same generation-scoped cache. Fetches stream through `.download` temp
files with atomic rename; every listed payload file is required (a release
missing either perushim file fails the fetch rather than caching a
half-payload). **Update-compatibility note for reimplementation**: older
installs depend on old-release assets never being deleted or relocated.

## Acceptance criteria

- AC-1: Fresh store install downloads neither pack automatically beyond
  store-managed delivery; reading works fully without them.
- AC-2: Installing the commentary pack makes perushim available without an
  app restart; removing it (with tombstone) keeps it absent across restarts
  until deliberately reinstalled.
- AC-3: Cancelling a recitation download mid-sefer keeps the completed
  perakim playable.
- AC-4: Corrupt or tampered payload bytes (hash mismatch) never become
  playable/usable content.
- AC-5: An app update that changes only word timings does not re-download
  unchanged audio.
- AC-6: Repeated install/remove cycles never accumulate orphaned payload
  files beyond the current generation.

## Test mapping

- Unit: `RecitationServiceTests`, `PerushimNotesServiceTests`,
  `NotesDeliveryTests`, `AssetPackCacheTests`, `PerushimAttributionTests`,
  `ExtensionPackLifecycleTests`, `ReleasePayloadDownloadTests`,
  `WindowsExtensionPackTests`, `WindowsExtensionPackMapTests` —
  `app/BibleOnSite.Tests` / `app/devops.Tests`.
- Release verification: `verify_recitation_assets.py`,
  `asset-pack-upload.test.mjs`, `audit-android-aab-size.mjs` (infrastructure).
- **Known unverifiable-at-CI areas** (from the engineering doc): real PAD
  fetch transitions, real iOS managed-pack purge cycles, real Windows Store
  add-on installs. These are explicitly out of automated coverage — a
  reimplementation must treat them as manual-verification surfaces.

## Gaps

- Exact byte budgets and store-side release mechanics: see the engineering
  doc; they are packaging infrastructure, not runtime behavior.
- Whether a native rewrite can reuse the same store pack identifiers is a
  store-console decision outside this spec; the app-side contract (payload
  validation by hash against the bundled catalog) must hold regardless of
  delivery channel.
