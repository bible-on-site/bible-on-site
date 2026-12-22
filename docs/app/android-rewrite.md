# Native Android rewrite plan

This is the phased plan for reimplementing the Android app in Kotlin while
users continue to receive the production .NET MAUI app. It is a plan and a
safety boundary, not a parity claim.

## Current state

The production Android application remains the MAUI application under `app/`.
Its Google Play identity, signing, versioning, packaging, release automation,
and store listing are unchanged.

A native Kotlin scaffold exists under `app-android/` as an isolated development
project:

| Area | Current native scaffold state |
| --- | --- |
| Application identity | `com.tanah.daily929.dev`, deliberately distinct from production `com.tanah.daily929` so it cannot be delivered as an update or conflict with the installed production app |
| Release posture | Debug-oriented scaffold only; no production signing configuration, Play deployment lane, store metadata, asset packs, Firebase configuration, or release secrets |
| Platform floor | `minSdk` 24, matching the MAUI Android minimum |
| Platform compile target | compile/target SDK 37 through the current stable Android Gradle plugin line |
| Launchable shell | One minimal RTL `MainActivity`; it is not a reader and does not implement feature behavior |
| Contract foundations | Deterministic Kotlin ports and host-unit tests for the API HMAC canonical string/signature contract, the Android integer build-number formula and component ceilings, the legacy bookmark id/name JSON shapes, the API network signing boundary (cached environment/packaged credential resolution, exact immutable body bytes, URI-path canonicalization, unsigned pass-through, and platform HTTP loopback integration), the read-only MAUI Android SharedPreferences XML primitive shapes, the first reading-position/bookmark migration reader, the bundled SQLite content-access/adoption contract (build-time reuse of the shared raw snapshots without copying them into `app-android`, atomic packaged-copy refresh, `.srcver` fingerprint handling, client-schema validation, catalog build-timestamp validation, and crash-free missing/corrupt degradation), the structured diagnostics/crash-free degradation seam (low-cardinality machine tokens, exception types without messages, blocking-I/O degradation capture, platform-log edge, and packaged-config/content-database integration), the layered endpoint/asset configuration contract (trimmed packaged `api-config.txt` override precedence, environment fallbacks, debug virtual-device loopback lanes through the MAUI Essentials build-signal heuristic, production release endpoints, local/public shared-assets origins, once-per-file cached packaged probes, and the Mapbox token channel), the typed reader GraphQL operation contract (starter revision/snapshot, per-perek article summaries, article detail/progress, and dedications documents mirroring the current MAUI reader selections, deterministic sorted-key POST bytes composed with the exact signing boundary, typed response models matching the Rust schema nullability, and explicit HTTP/GraphQL/missing-data/malformed failure mapping that never converts GraphQL errors into empty success), and the wired reader GraphQL service contract (once-per-client layered endpoint composition, shared request-URI validation, injected signing/pass-through transport preservation, operation-specific low-cardinality failure diagnostics without server messages or variables, caller-owned failure propagation, and the Android runtime factory edge) |
| Migration storage foundation | Read-only host-testable decoding of the production MAUI default SharedPreferences file `com.tanah.daily929_preferences.xml`; it reads without writing or claiming the migration is complete. The first adopted slice covers `perekToLoad`, `lastLearntPerek`, `bookmarkedPerakim`, and `bookmarkedPerekNames`/file precedence |
| CI | The reusable `Native Android CI` workflow is selected by central change detection and blocks Cross Module CI while compiling, running detekt Kotlin static analysis, Android-linting, and host-unit-testing the debug scaffold without entering the MAUI package, store-release, version-bump, or mobile-e2e lanes |

The Kotlin static-analysis gate runs detekt's default rule set over production,
host-test, and Gradle Kotlin-script sources, strengthens the Codacy documentation
and complexity rules so test sources are not exempt, and fails on configuration
warnings. It uses detekt's light analysis mode rather than type resolution:
upstream detekt cannot yet run Kotlin compiler plugins such as kotlinx.serialization
during type-resolved analysis, so forcing that mode would make generated
`serializer()` references unresolved and the results inaccurate. This is a
documented tool boundary, not a finding baseline or suppression.

The scaffold's `0.1.0` development version is not a release version. Production
native numbering must continue the MAUI sequence when the release path is
implemented; it must never restart at a lower integer build number.

## Non-negotiable migration invariants

A production native Android app may replace the MAUI app only when all of
these invariants are implemented and verified:

1. **Identity and signing**: production `applicationId` remains
   `com.tanah.daily929`, and the production signing chain remains the existing
   Google Play signing chain. The store must treat the native app as an in-place
   update, never as a new application.
2. **Build-number continuity**: `versionCode` continues
   `major*10^7 + minor*10^5 + patch` from the MAUI sequence and strictly
   increases.
3. **Durable local state**: Android SharedPreferences keys, the
   `bookmarked-perek-names.json` app-data file, cached databases, downloaded
   recitation audio, and pack extraction state are read or deliberately
   migrated according to [spec/durable-state.md](spec/durable-state.md).
   Bookmarks and bookmark names are user-authored data.
4. **Cloud continuity**: the Firebase anonymous-auth uid, Firebase installation
   identity, Firestore preference document, sync timestamps/tombstones, and FCM
   registration must converge without overwriting existing cloud state with an
   empty local state.
5. **Offline content**: the bundled Tanah/commentary SQLite contracts remain
   atomic, content-versioned, verifiable, and available offline.
6. **Server contracts**: GraphQL operations, REST push registration, API
   request signing, cache corruption behavior, and timeout/degradation rules
   remain compatible with [spec/data-contracts.md](spec/data-contracts.md).
7. **Store content delivery**: Play Asset Delivery pack names and update
   semantics stay compatible: `perushim_notes` and `recitation_<seferId>`.
   Existing installed packs or extracted payload files must be reused or
   re-verified rather than silently re-downloaded.
8. **Links and notifications**: verified Android App Links for the punycode
   `/929` grammar, in-content link classification, deterministic local
   notification ids (`420000 + perekId`), and notification tap behavior match
   [spec/navigation.md](spec/navigation.md) and
   [spec/notifications.md](spec/notifications.md).
9. **Accessibility and automation**: Hebrew RTL reading, font scaling,
   TalkBack semantics, and the automation-id inventory used by the mobile-e2e
   suite remain intentional test/accessibility seams. Native resource ids may
   differ internally only when a compatibility mapping keeps the e2e contract
   explicit.
10. **Release quality**: the native AAB satisfies Play's size and optimization
    expectations with the native toolchain, and no debug, emulator, coverage,
    or disabled-analytics seam reaches production.

## Phase map

### Phase 0 — isolated scaffold

**Status: complete.**

Purpose: establish a safe Kotlin project and deterministic contract beachhead
with zero ability to reach the production store lane.

Exit criteria already required for this phase:

- distinct debug application identity;
- no release signing/deploy wiring;
- merge-gated compile, Android-lint, and host-unit-test CI scoped to
  `app-android/**` and its reusable workflow;
- golden-vector coverage for API signing, integer versioning, and bookmark JSON
  boundary behavior;
- no MAUI package, version bump, store deployment, or mobile-e2e mutation.

### Phase 1 — architecture and platform contracts

**Status: in progress.** The API network signing boundary,
preference/file storage adapter slice, bundled SQLite content-access
contract, structured diagnostics/crash-free degradation seam, layered
endpoint/asset configuration contract, typed reader GraphQL operation
contract, wired reader GraphQL service composition/diagnostics boundary, and
Kotlin static analysis beyond the existing Android lint gate are implemented.
Gradle build-type/flavor boundaries, explicit dependency/version policy and
Gradle dependency-graph integration, and exercising the contract layer from the
debug shell remain open.

Purpose: choose the native architecture and implement the platform-facing
contract layer before feature screens.

Scope:

- Gradle build types and flavor boundaries that keep debug, internal, and
  production identities explicit;
- dependency/version policy, Gradle dependency submission/review integration,
  and static analysis;
- network client with the signing credential channel and pass-through behavior;
- SQLite access layer for the bundled content databases;
- preference/file storage adapters that can read the exact MAUI shapes;
- logging, crash-free degradation, and test seams.

Exit gate: the contract layer is covered by host tests and can be exercised
from a debug shell, but no feature-parity claim is made.

### Phase 2 — migration continuity proof

Purpose: prove the riskiest upgrade behavior before building the full UI.

Scope:

- identify the exact SharedPreferences file names, value types, and defaults
  written by MAUI Essentials on Android;
- read legacy scalar keys such as `perekToLoad` and `lastLearntPerek` without
  rewriting them prematurely;
- read `bookmarkedPerakim`, `bookmarkedPerekNames`, and
  `bookmarked-perek-names.json`, including corrupt and legacy migration
  shapes;
- investigate whether the MAUI Firebase SDK and native Firebase Android SDK
  share compatible anonymous-auth/installation state when the application id
  and signing identity are unchanged;
- if the uid does not survive naturally, design a migration that adopts remote
  truth first and never overwrites it with empty state;
- build a repeatable upgrade harness from a released MAUI artifact to a native
  artifact with representative local/cloud state.

Exit gate: an in-place upgrade preserves preferences, bookmarks, bookmark
names, downloaded content references, sync convergence, and the anonymous uid
or an explicitly approved equivalent continuity design. This gate is the
largest technical risk in the rewrite.

### Phase 3 — offline reader core

Purpose: implement the offline-first shell, home navigation, perek reader,
Hebrew RTL text rendering, qri/ktiv presentation, typography controls, and
accessibility semantics over the bundled database.

Scope:

- home-screen navigation model and Back/exit policy;
- reader state restoration and deep-link pending-target channel;
- database adoption/refresh with atomic verification;
- accessibility ordering, TalkBack labels, font scaling, and automation-id
  compatibility inventory;
- offline startup with no network.

Exit gate: clean offline launch reaches home and the reader; core reader
behavior passes unit, screenshot/accessibility, and device tests against the
specification.

### Phase 4 — dynamic content and API behavior

Purpose: implement GraphQL/REST-backed surfaces while preserving offline
degradation.

Scope:

- starter snapshot and cache formats;
- articles, authors, dedications, moadim, Tanahpedia, and search endpoints;
- API request signing in release credentials and unsigned debug pass-through;
- online-to-offline transitions, bounded timeouts, cache corruption recovery,
  and error logging.

Exit gate: integration tests run against a local API, signed golden requests
match the server verifier, and network failure never blocks offline reading.

### Phase 5 — commentary, recitation, and asset packs

Purpose: implement large-content delivery and playback without data loss or
silent large re-downloads.

Scope:

- Play Asset Delivery implementation for `perushim_notes` and
  `recitation_<seferId>`;
- debug asset fallback for non-store installs;
- catalog/build-timestamp compatibility checks;
- hash-named recitation payload reuse and atomic extraction;
- playback, recitation speed/volume/pause preferences, progress, cancellation,
  and removal;
- prebuilt Hebrew search index adoption without trusting stale generations.

Exit gate: upgrade tests reuse or deliberately migrate existing pack state,
fresh installs download complete verified payloads, interrupted downloads never
serve partial files, and playback behavior matches the recitation specs.

### Phase 6 — notifications and links

Purpose: restore time-based and external entry points.

Scope:

- local reminder scheduling with deterministic ids and boot restoration;
- FCM registration, topic subscriptions, pending unsubscribe/cancel migration,
  and push registration bearer-token behavior;
- verified App Links on `xn--febl3a.co.il` and `xn--febl3a.com` for `/929`;
- in-content `/929` and `/pedia` link classification;
- notification tap routing and validation.

Exit gate: upgrade does not duplicate or drop reminders, cold and warm App
Links reach the specified perek/pasuk/article target, and push registration
uses the existing backend contract.

### Phase 7 — feature completion

Purpose: complete every user-facing surface in the Android specification set,
including reading plans/calendar, search UX, sharing, authors, moadim,
Tanahpedia, preferences, donation/contact/terms surfaces, blocking dialogs, and
all feature flags that apply to Android.

Exit gate: every applicable spec has an explicit implementation status and
test mapping. Any intentional divergence is documented and approved before the
cutover gate; absence of implementation is never described as parity.

### Phase 8 — hardening and repeatable validation

Purpose: make the native app reproducibly testable at production quality.

Scope:

- unit, integration, device, upgrade, offline, accessibility, performance, and
  startup tests in CI;
- repeatable emulator/device matrix for supported Android versions and screen
  shapes;
- memory, battery, startup, database, playback, and search performance gates;
- R8/shrinking/resource optimization validation and native symbol/mapping
  retention;
- release-candidate artifact audits.

Exit gate: CI produces repeatable debug and release-candidate artifacts with
meaningful test evidence; known failures are fixed rather than suppressed.

### Phase 9 — owner-gated production cutover

Purpose: connect the production identity, signing, versioning, and Play lane
only after parity and migration evidence exist.

Required owner approvals before this phase starts:

- approval to use production `com.tanah.daily929` in native release builds;
- approval of the signing-certificate/channel design;
- approval of the initial track, rollout percentage, rollback trigger, and
  store-listing/privacy answers;
- approval of the Firebase continuity evidence and any backend-assisted
  migration fallback;
- approval of the exact first native version number continuing the MAUI
  `versionCode` sequence.

Exit gate: a staged Google Play release can be produced, verified, rolled
back, and monitored while the MAUI release path remains available.

### Phase 10 — MAUI Android retirement decision

Purpose: retire the MAUI Android target only after the native production
cutover is proven. This is a separate owner-gated decision, not an implied
part of native development.

Exit gate: native production stability and migration evidence are accepted,
the MAUI rollback decision is explicitly closed, and only then MAUI mobile
removal work is unblocked.

## Continuity risk register

| Risk | Why it matters | Required proof or control |
| --- | --- | --- |
| Firebase anonymous uid continuity | The uid keys the Firestore preference document and push registration. Losing it can strand the existing cloud document; blindly uploading empty defaults would be data loss. This is the single biggest migration risk. | Device upgrade proof with the same application id/signing, plus a documented fallback that adopts remote truth before merging local state by timestamp |
| SharedPreferences implementation details | MAUI Essentials chooses platform storage file names and serialized types. Assuming rather than inspecting them can lose every preference. | Contract tests against a real released MAUI install and native reads of the exact keys/types |
| Bookmark names dual storage | Production writes the aggregate to `bookmarked-perek-names.json` and keeps `bookmarkedPerekNames` as a small valid legacy marker. | Legacy preference-only, file-backed, corrupt, blank, orphan, and large-aggregate migration tests |
| PAD/asset-pack state | Notes and recitation payloads can be hundreds of MB. Store-managed pack visibility depends on the same application identity, while extracted files have their own generation rules. | Upgrade tests for installed, partially downloaded, extracted, missing, and corrupt pack states |
| App Link verification | `assetlinks.json` binds host verification to the production package and signing certificate. A debug or differently signed artifact cannot prove production behavior. | Production-signed pre-release verification on both punycode hosts before cutover |
| Production signing | Losing or changing the signing chain makes in-place updates impossible. | Owner-approved signing design and CI secret handling; no scaffold access to production secrets |
| API signing credential | Release traffic must use the existing `key-id:secret` channel without exposing the secret in source or debug artifacts. | Packaging tests equivalent to the MAUI signing-key audit and unsigned debug pass-through tests |
| Automation/accessibility selectors | Mobile-e2e coverage depends on stable semantic selectors; native view reimplementation can silently lose them. | A versioned automation-id inventory and compatibility mapping reviewed with the first UI phase |
| Version numbering | Restarting or regressing the integer build number blocks store delivery or update ordering. | Unit-tested formula plus release-lane monotonicity validation against the latest MAUI release |
| Owner-gated cutover | A technically buildable artifact is not authorization to replace the production app. | Explicit owner approval recorded before production identity/signing/store deployment is wired |

## Development boundaries until cutover

- `app-android/` must not use production `com.tanah.daily929` outside the
  explicitly approved cutover phase.
- The MAUI application remains the supported production implementation and its
  delivery path stays operational.
- Native scaffold/debug builds must not bundle production signing secrets,
  production API signing credentials, or production Firebase configuration
  unless the relevant phase gate explicitly approves that channel.
- No phase may describe itself as feature parity merely because its screens
  compile. Parity requires the phase exit gates and spec-linked tests above.
