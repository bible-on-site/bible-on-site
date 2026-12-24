# Android downloaded-content continuity design

Researched and implemented for [#4169](https://github.com/bible-on-site/bible-on-site/issues/4169)
phase 2. This document records the empirical content-storage map of the
shipping MAUI Android app, the continuity thesis for the native rewrite, and
the verified harness evidence that downloaded content survives the in-place
MAUI→native upgrade. It complements
[android-firebase-continuity.md](android-firebase-continuity.md) (identity
continuity), [android-migration-continuity.md](android-migration-continuity.md)
(preferences/bookmarks wire contract and harness mechanics), and
[extension-packs.md](extension-packs.md) (delivery lifecycle). Every claim is
traced to donor source, a release artifact, or a device measurement.

## 1. Why downloaded content is a migration dimension

The preferences slice is kilobytes; the downloaded-content slice is hundreds of
megabytes a user paid real network cost for: recitation audio per sefer, the
commentary notes database, and its prebuilt Hebrew search index. The Phase 2
exit gate in [android-rewrite.md](android-rewrite.md) names "downloaded content
references" explicitly because two silent regressions would be unacceptable:

- **loss**: content present before the upgrade becomes invisible after it, and
  the app re-downloads hundreds of megabytes the device already holds;
- **resurrection**: content the user deliberately removed reappears because the
  removal intent — not the payload — was the state that mattered, and it did
  not survive.

The migration-relevant question is never "are the bytes still there" — the
sandbox answer to that is the same OS guarantee the Firebase proof rests on —
but "do the references the new app computes still resolve to those bytes". That
question can only be answered against the exact reference model production
uses, so the map below was built forensically from the `app-v5.1.95` donor
source before any harness work.

## 2. Evidence base: the empirical content-storage map of MAUI 5.1.95

All paths are inside the application sandbox (`/data/user/0/<package>/`);
`files/` is `FileSystem.AppDataDirectory` and `cache/` is
`FileSystem.CacheDirectory` in MAUI terms.

### 2.1 Recitation audio: content-addressed files, no registry

| Aspect | Production fact |
| --- | --- |
| Delivery | Per-sefer zips `recitation_{seferId}.zip` inside Play Asset Delivery on-demand packs, read **directly from Play-managed pack storage** via `AssetPackManager.GetPackLocation(...).AssetsPath()` — the zip bytes never enter the app sandbox |
| Landing path | `files/extensions/recitation/{playbackSha256}.ogg` per perek (or `{audioSha256}.mp3` when a track has no opus variant) |
| Extraction contract | Zip SHA-256 + byte size + exact entry inventory validated against the bundled `recitation-catalog.json`; per-entry SHA-256 verification; atomic rename from a `.download` temp; completed perakim survive cancellation (`RecitationService.cs`) |
| Reference model | **There is no registry, database, or manifest of any kind.** Install state (not-installed / partial / installed) is computed purely from which verified content-addressed files exist on disk. The references ARE file-existence conventions: the catalog names the hash, the file is named the hash, presence plus re-verified hash IS the reference |
| Playback use | Hash re-verified before every playback use; a corrupted file is re-extracted rather than served |
| Orphan sweep | `UpdateAsync` deletes entries the current catalog does not reference — only `{playbackSha256}.ogg` and `{audioSha256}.mp3` shapes are kept; `*.download` fragments are swept |
| Derived clips | `cache/recitation/{playbackSha256}-{intervals}-{pauseMs}` decoded playback clips — a bounded, regenerable derived cache, never referenced as content |

Because the zip rides the PAD pack outside the sandbox and is validated on
every extraction, the only sandbox state with continuity significance is the
extracted per-perek audio files themselves.

### 2.2 Commentary notes database: generation-validated copy plus tombstones

| Aspect | Production fact |
| --- | --- |
| Delivery | PAD pack `perushim_notes` carries **two required payloads**: `sefaria-dump-5784-sivan-4.perushim_notes.sqlite` (111,149,056 bytes, SHA-256 `a5740b13…c9defb`) and `sefaria-dump-5784-sivan-4.hebrew_search.sqlite` (93,368,320 bytes, SHA-256 `3c19dbf2…022874`) — both pinned per-release in `asset-packs.json` |
| Landing path | the notes DB is copied into the files-dir root: `files/sefaria-dump-5784-sivan-4.perushim_notes.sqlite` |
| Validation contract (`_metadata` table) | `schema_version` must be `"2"` for the current reader; `build_timestamp` is unix-epoch seconds and orders generations (a newer store copy replaces the local one); `perush_catalog` is a JSON object `{perushId: name}` compared against the bundled catalog DB for attribution — measured 111 entries in the 5.1.95 payload |
| Removal tombstone | `files/sefaria-dump-5784-sivan-4.perushim_notes.sqlite.removed` — a user deletion writes this marker (contents: an ISO timestamp) because `InitializeCoreAsync` would otherwise silently re-copy the DB from the still-installed store pack on next init ([extension-packs.md](extension-packs.md) removal trap, verified by `ExtensionPackLifecycleTests`). The tombstone is written **before** the database is deleted, so an interrupted removal leaves both on disk — and removal intent strictly dominates: `InitializeCoreAsync` checks the marker before any copy or validation logic and **deletes the leftover database** in that branch, so a tombstoned database never counts as installed content no matter how valid its bytes measure |
| Rejected-generation marker | `files/sefaria-dump-5784-sivan-4.perushim_notes.sqlite.rejected` — contents are the rejected build timestamp; prevents re-adopting a generation already refused |

### 2.3 Search index: staged beside the notes DB, adopted into cache by generation pairing

The prebuilt FTS5 index the device never rebuilds (#2222) follows a two-stage
contract:

1. the pack copy is staged beside the notes DB at
   `files/sefaria-dump-5784-sivan-4.hebrew_search.sqlite`;
2. it is adopted into the cache dir as `cache/hebrew-search.sqlite` only when
   the index's own `search_metadata` row (`fingerprint WHERE name='notes'`)
   matches the notes generation. The fingerprint shape is exactly
   `v4:{buildTimestamp}:n2` — for the 5.1.95 generation
   `v4:1797816147:n2` (MAUI renders the v4 scheme with
   `SearchText.NormalizationVersion` 2). A fat legacy layout is still readable,
   and a cache index whose generation does not pair is never trusted.

The adoption target lives in `cache/` — meaning the OS may reclaim it — but the
staged copy in `files/` is the durable seed, and the pairing fingerprint is
what makes either copy trustworthy.

### 2.4 What Android deliberately does not carry

The forensic map is also negative knowledge:

- **No HTTPS fallback exists on Android.** The release-payload download path in
  `PadDeliveryService` is compiled only for iOS/MacCatalyst/Windows. Android's
  own diagnostics state the boundary: on-demand packs are served for installs
  from Google Play (`installer com.android.vending`); other install sources
  often cannot download PAD. This fact drives the harness design in §4.
- **No `asset_packs/{version}-{build}` extraction cache on Android** — that
  generation-scoped cache exists only on the HTTPS-fallback platforms; Android
  reads pack bytes straight from Play-managed storage.
- **No zip copies in the sandbox** — the archives are validated in place inside
  pack storage and only their extracted entries land app-side.
- **`cache/perek-illustrations/`** is a content-addressed transparent image
  cache: regenerable by construction, correctness-neutral, and therefore not a
  migration dimension (its survival is a free offline optimization under the
  same sandbox guarantee, nothing more).

## 3. The continuity thesis

The thesis has three layers, each now backed by device evidence:

1. **OS layer**: Android preserves the application sandbox across an in-place
   upgrade keyed on application id + signing identity — the same mechanism the
   Firebase continuity proof is built on. Byte survival is therefore expected,
   not hoped.
2. **Reference layer**: because the MAUI reference model is file existence plus
   hash re-verification with no registry anywhere, *nothing needs migrating*.
   There is no database to convert, no manifest to rewrite, no path table to
   fix up. The native implementation must simply compute the same file-existence
   references at the same paths — the content then appears already-installed
   with zero bytes moved.
3. **Intent layer**: the one piece of *user intent* in this slice is removal —
   the `.removed` tombstone. It is a small file inside the same sandbox, so it
   survives under the same OS guarantee; the native implementation must honor
   it so a deliberately deleted hundred-MB pack cannot silently resurrect.

`LegacyDownloadedContentReferences` (main, read-only) pins this contract for
the native side: the exact paths, marker suffixes, metadata keys, the
`v4:{buildTimestamp}:n2` fingerprint shape, the schema-version compatibility
rule, the removal-intent precedence over content presence, and the recitation
entry classification (verified playback / hash-mismatch / fragment /
unrecognized) that mirrors production's orphan sweep keep-list.
`ContentReferencesProbe` (debug-only) measures a device sandbox against that
contract and emits a machine-readable report. Measurement is strictly
non-destructive: the probe's SQLite connections carry an explicit no-op
corruption handler because Android's default handler deletes a corrupt
database file even on a read-only connection — corruption instead degrades to
unreadable metadata in the report, with the measured bytes untouched.

## 4. The verification design: why the donor cannot download, and what the harness does instead

The ideal harness shape would seed content through the real donor app's own
download flows. That path is **impossible**, and the impossibility is itself a
pinned production fact: Android delivery is PAD-only with no HTTPS fallback
(§2.4), PAD serves on-demand packs only for Play-store installs, and the
harness donor is adb-sideloaded by construction. Even if PAD were reachable,
the donor built from a bare tag checkout bundles no recitation zips, no notes
DB, and not even the generated `recitation-catalog.json` — the csproj carries
zips as on-demand `AssetPack` items and bundles them as `MauiAsset` in Debug
only when the `AssetPacks` directory exists, which a bare checkout never
populates (the pack assets are produced by `prepare_recitation_assets.py` in
the packaging pipeline).

The harness therefore replicates MAUI's extraction/validation contract
host-side and seeds the *results* — which is exactly what continuity means for
content whose reference model is file existence (§3): the donor's runtime
behavior cannot alter what must survive, because survival is defined over
files, not over runtime state. The replication is pinned end to end against
genuine production artifacts:

1. **Payload provenance**: the exact bytes production ships are downloaded from
   the `app-v5.1.95` GitHub release — the same release assets the Windows/iOS
   fallback legs consume. Every file is hash-verified against the release's own
   `asset-packs.json` pin manifest before use: a corrupted or substituted
   payload fails the harness before anything touches the device.
2. **Extraction replication**: recitation zips are opened host-side; each entry
   is SHA-256-verified against its content-addressed name and landed at the
   exact MAUI contract path `files/extensions/recitation/{hash}.ogg` — the same
   end state the donor's own extraction would produce, because that end state
   is the contract.
3. **Binary-safe seeding**: payloads are pushed to `/data/local/tmp` staging
   and copied into the donor sandbox through `run-as`, then verified on device
   with the emulator's `sha256sum` applet. Piping binary through `adb shell`
   stdin is not an option: the host adb binary on Windows truncates the stream
   at the first `0x1A` byte — measured empirically as a 481-byte stub of a
   691 KB payload — so every binary transfer rides `adb push`, which is both
   binary-safe and measured at ~100 MB/s.
4. **Content selection**: three sefer packs spanning the shape space —
   `recitation-16.zip` (Obadiah: one perek, one entry), `recitation-22.zip`
   (Haggai: two perakim, two entries), `recitation-25.zip` (Psalms: exactly one
   published track in the 5.1.95 catalog despite the sefer spanning 150
   perakim — the catalog carries only perakim whose aligned recordings have
   been published, and pack validation enforces entry inventory equals the
   catalog's track list per sefer). Pack identities were verified empirically:
   entry counts match sefer perakim counts for complete books (Genesis 50/50,
   Exodus 40/40, Proverbs 31/31).

One consequence of the contract being what it is: the donor in these rows is
never even launched. There is no runtime code path in MAUI that could change
the continuity-relevant end state — install state is computed from the files,
so executing the donor adds nothing but an anonymous Firebase user the row
does not need. This is documented in the harness rather than hidden.

## 5. Empirical verification

### Tier 0 — host contract tests

`LegacyDownloadedContentReferencesTest` pins the shared classifier: path
constants, marker suffixes, schema-version compatibility edges, build-timestamp
ordering, perush-catalog comparison shape, fingerprint construction and parsing
(`v4:1797816147:n2` for the 5.1.95 generation), generation pairing, and the
recitation entry classifier over every shape (ogg playback variant, mp3
fallback, hash mismatch, `.download` fragment, foreign entry).
`ContentReferencesProbeTest` pins the probe's measurement and report logic over
synthetic sandboxes, including the absent/present matrix for database, markers,
and index copies. `DebugContractShellTest` and
`LocalNetworkPermissionPlannerTest` pin the wiring: the probe runs in the
immediate (non-network-gated) set.

### Tier 1 — harness upgrade rows (device-verified)

Two rows extend `app-android/tools/upgrade-harness.mjs` (mechanics in
[android-migration-continuity.md](android-migration-continuity.md)):

| Scenario | Proof |
| --- | --- |
| `upgrade-content-references` | the headline row: the donor sandbox carries the release-pinned notes database (106 MiB), the staged prebuilt search index (89 MiB), and four playback files extracted from three sefer packs; the target replaces the donor with `adb install -r` and the probe reports every payload bit-identical to the release pins — notes metadata readable through sqlite with `schema_version` `"2"`, compatible, the exact generation timestamp, 111 perush-catalog entries, `supportsReuse` true; the staged index fingerprint exactly `v4:{generation}:n2` and pairing with the notes generation, so cache adoption stays viable; every recitation entry classified `verified-playback` with zero mismatches, fragments, or foreign entries |
| `upgrade-content-removed-marker` | the removal-intent row: the donor carries the `.removed` tombstone and no database, plus one kept sefer of recitation; post-upgrade the tombstone survives, the database stays absent, the metadata verdict is not-reusable — the deliberately deleted hundred-MB pack cannot silently resurrect — while the kept recitation references still resolve |

Execution record (first full-matrix run, emulator API 37, Windows host):

```
PASS upgrade-content-references: 4 playback files, notes database (106 MiB),
and search index (89 MiB) survived bit-identical; references resolve through
the contract
PASS upgrade-content-removed-marker: removal tombstone survived; the
deliberately deleted pack cannot silently resurrect
PASS upgrade harness: 9 scenario(s) on emulator-5554
```

The full matrix — 4 fixture rows and all 5 upgrade rows — passes in one run;
the content rows interleave with the identity rows because every row installs
its own donor fresh.

Bit-identity here is a provenance chain, not just a before/after comparison:
the post-upgrade content hash the probe reports on device is compared directly
against the `asset-packs.json` release pin. The bytes the upgraded app sees are
therefore the bytes production published — survival and provenance collapse
into one comparison, with no reference-copy-of-the-trust-anchor anywhere in
the chain.

### What the harness cannot prove (and therefore does not claim)

- **PAD behavior of the native target** — the rows prove content survival and
  reference resolution, not the native implementation's own download, update,
  or sweep behavior. That is Phase 5 scope
  ([android-rewrite.md](android-rewrite.md)), and the continuity contract this
  slice pins is what makes it implementable.
- **Cache-adopted index continuity** — the adoption target `cache/hebrew-search.sqlite`
  is OS-reclaimable by design; the durable artifact is the staged copy in
  `files/`, which the rows do prove. A sandbox carrying an already-adopted
  cache copy keeps it under the same OS guarantee, but nothing depends on that.
- **Production-identity transfer** — same residual as the Firebase proof: the
  harness namespace stands in for production application id and signing. The
  mechanism is identity-keyed, so the transfer argument of
  [android-firebase-continuity.md](android-firebase-continuity.md) §7 tier 2
  applies unchanged.
- **The partial-install and in-flight-download shapes** — a user mid-download
  at upgrade time carries `.download` fragments the sweep will collect. These
  are deliberately transient states; the classified shapes are pinned in the
  host tests but no harness row fabricates a mid-flight PAD transfer, which
  the donor cannot perform anyway (§4).

## 6. Residual risks and open questions

- **Catalog evolution**: the native implementation will ship its own bundled
  recitation catalog. Tracks whose hashes change across a catalog refresh are
  re-downloaded by design in MAUI too (`UpdateAsync` sweep) — this is a feature
  of the reference model, not a migration hazard, but the Phase 5 implementation
  must treat catalog continuity as its own design question.
- **Psalms coverage**: the single-track Psalms pack is a content-pipeline fact
  (recordings publish progressively), not a defect — but it means the 5.1.95
  generation's real-world per-device content skews toward the non-Psalms
  sefarim, which the three-pack harness selection reflects.
- **Encrypted-era notes** — none exists: unlike the Firebase auth store, the
  content contract has no encryption boundary in play.
- **Owner-gated tier 2** — the production-shaped validation checklist in
  [android-firebase-continuity.md](android-firebase-continuity.md) §8 should
  carry one content line item: a production-signed donor device with real
  PAD-delivered content upgraded to the native production candidate, verifying
  install-state computation over the preserved sandbox. Until then, the
  harness-identity evidence in §5 is the strongest available proof, and it is
  green.
