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
| Application identity | Three explicit build-type lane identities: debug `com.tanah.daily929.dev` (the original validation identity), internal `com.tanah.daily929.dev.internal`, and production-shaped `com.tanah.daily929.dev.production`. Every lane is deliberately distinct from production `com.tanah.daily929` so no scaffold artifact can be delivered as an update or conflict with the installed production app |
| Release posture | Debug is debuggable; internal is a release-like validation lane signed only with the local debug key; the production-shaped lane is unsigned validation scaffolding. There is no production signing configuration, Play deployment lane, store metadata, asset packs, Firebase configuration, or release secrets. The owner-gated production application id, signing chain, R8/shrinking posture, and store lane remain unimplemented |
| Platform floor | `minSdk` 24, matching the MAUI Android minimum |
| Platform compile target | compile/target SDK 37 through the current stable Android Gradle plugin line |
| Launchable shell | One minimal RTL `MainActivity`; it is not a reader and does not implement feature behavior |
| Contract foundations | Deterministic Kotlin ports and host-unit tests for the API HMAC canonical string/signature contract, the Android integer build-number formula and component ceilings, the legacy bookmark id/name JSON shapes, the API network signing boundary (cached environment/packaged credential resolution, exact immutable body bytes, URI-path canonicalization, unsigned pass-through, and platform HTTP loopback integration), the read-only MAUI Android SharedPreferences XML primitive shapes, the first reading-position/bookmark migration reader, the bundled SQLite content-access/adoption contract (build-time reuse of the shared raw snapshots without copying them into `app-android`, atomic packaged-copy refresh, `.srcver` fingerprint handling, client-schema validation, catalog build-timestamp validation, and crash-free missing/corrupt degradation), the structured diagnostics/crash-free degradation seam (low-cardinality machine tokens, exception types without messages, blocking-I/O degradation capture, platform-log edge, and packaged-config/content-database integration), the layered endpoint/asset configuration contract (trimmed packaged `api-config.txt` override precedence, environment fallbacks, debug virtual-device loopback lanes through the MAUI Essentials build-signal heuristic, production release endpoints, local/public shared-assets origins, once-per-file cached packaged probes, and the Mapbox token channel), the typed reader GraphQL operation contract (starter revision/snapshot, per-perek article summaries, article detail/progress, and dedications documents mirroring the current MAUI reader selections, deterministic sorted-key POST bytes composed with the exact signing boundary, typed response models matching the Rust schema nullability, and explicit HTTP/GraphQL/missing-data/malformed failure mapping that never converts GraphQL errors into empty success), and the wired reader GraphQL service contract (once-per-client layered endpoint composition, shared request-URI validation, injected signing/pass-through transport preservation, operation-specific low-cardinality failure diagnostics without server messages or variables, caller-owned failure propagation, and the Android runtime factory edge), and the Gradle build-type lane contract (exact debug/internal/production lanes, distinct non-production scaffold application ids, release-like internal/production-shaped posture, fail-closed runtime lane mapping, an empty-product-flavor boundary, and per-lane generated-artifact host tests) |
| Migration storage foundation | Read-only host-testable decoding of the production MAUI default SharedPreferences file `com.tanah.daily929_preferences.xml`; it reads without writing or claiming the migration is complete. The first adopted slice covers `perekToLoad`, `lastLearntPerek`, `bookmarkedPerakim`, and `bookmarkedPerekNames`/file precedence |
| CI | The reusable `Native Android CI` workflow is selected by central change detection and blocks Cross Module CI while compiling, running detekt Kotlin static analysis, Android-linting the debug artifact, host-unit-testing every enabled build lane, and assembling the debug scaffold without entering the MAUI package, store-release, version-bump, or mobile-e2e lanes |

The Kotlin static-analysis gate runs detekt's default rule set over production,
host-test, and Gradle Kotlin-script sources, strengthens the Codacy documentation
and complexity rules so test sources are not exempt, and fails on configuration
warnings. It uses detekt's light analysis mode rather than type resolution:
upstream detekt cannot yet run Kotlin compiler plugins such as kotlinx.serialization
during type-resolved analysis, so forcing that mode would make generated
`serializer()` references unresolved and the results inaccurate. This is a
documented tool boundary, not a finding baseline or suppression.

External Gradle dependency versions are centralized in
`app-android/gradle/libs.versions.toml` as exact immutable pins; build scripts
use catalog accessors rather than inline coordinates. Application dependency
configurations and the root buildscript classpath use Gradle dependency locking
in `STRICT` mode, and the generated lockfiles are source-controlled so catalog
and resolved-graph updates remain one atomic reviewable change. The application
boundary is the variant, unit-test, and Android-test compile/runtime classpaths.
Build-tool implementation classpaths such as compiler execution, AGP lint and
detekt are not application dependency configurations. Their exact plugin/tool
versions remain catalog-controlled. Security-relevant implementation transitives
that upstream tools have not raised use catalog entries prefixed `buildtool-`,
bundled as `buildtool-security`, and applied only as constraints to the root
buildscript classpath plus the project-owned `androidLintTool`/`detekt`
configurations. This keeps the floors out of the application runtime and lock
boundary while giving Dependabot and Renovate updatable manifest coordinates.
The unmaintained `org.lz4:lz4-java` coordinate is substituted with the
maintained drop-in continuation `at.yawk.lz4:lz4-java` in those tool graphs.
Dependency submission still resolves and reports those complete tool graphs for
security review. Regenerate all
lock state with the full lane contract, not the dependency-report task alone,
because AGP creates some internal configurations only while lane tasks execute
and the report can print failed resolutions while still exiting successfully.
Gradle writes updated lockfiles only when the build finishes, while the policy
host tests read the files already on disk. Keep tests out of the generation
invocation, then validate the regenerated state in a second invocation:

```text
cd app-android
./gradlew --no-daemon validateDependencyResolution lintDebug lintInternal lintProduction assembleDebug assembleInternal assembleProduction --write-locks
./gradlew --no-daemon test lintDebug lintInternal lintProduction assembleDebug assembleInternal assembleProduction
```

Metadata-only resolution is lenient about unresolved edges: a
stale-lock probe made even the dependency-graph extraction task exit zero while
omitting the unresolved module. `validateDependencyResolution` therefore scans
the same resolution metadata for `UnresolvedDependencyResult` values without
resolving artifacts, and dependency submission runs it before extraction when
the checked-out tree provides it. This keeps strict-lock drift fail-closed
without reinstalling the Android SDK in the graph lane.

Ordinary Renovate Gradle updates are grouped separately and are not
auto-merged because the hosted updater cannot execute the repository wrapper
to regenerate lock state. Dependabot remains security-update-only. Any Gradle
version update is incomplete until the catalog and every lockfile are
regenerated and validated in the same change. Gradle dependency
verification metadata is deliberately outside this slice: a generated
checksum-only file is trust-on-first-use and proves later integrity rather
than publisher authenticity, while neither hosted update path can regenerate
it atomically with the strict lock state. Adopting checksums/signatures
requires a reviewed trust bootstrap and update contract in
[#4270](https://github.com/bible-on-site/bible-on-site/issues/4270). The
dependency submission workflow submits the scaffold's Gradle graph through
`gradle/actions/dependency-submission` with the same immutable base/head SHA
and ref provenance as NuGet. Component Detection's Gradle detector is not the
graph source: its lockfile scan is a flat Maven inventory with no dependency
edges or explicit/direct dependency markers.

The delivery-lane boundary keeps debug, internal, and production-shaped builds
in Gradle build types because those lanes control compilation, debuggability,
signing, and packaging posture. Product flavors are intentionally empty: the
scaffold has no independent product axis, and a Gradle variant guard fails if a
flavor appears rather than letting environment/release posture multiply into an
unreviewed matrix. AGP's implicit `release` variant is disabled so it cannot
become an ambiguous fourth lane; the internal and production-shaped lanes copy
only its release-like compile posture. The internal lane uses the ordinary
debug signing key so validation artifacts can install beside debug, while the
production-shaped lane remains unsigned. Neither artifact can update the
production application, and no store publishing lane exists. Because internal
validates release behavior rather than local development, both release-like
lanes use the release endpoint configuration; only the debug lane uses the
virtual-device loopback development defaults. The runtime configuration maps
the exact build type through a fail-closed Kotlin lane contract, and the
host-unit suite runs once in each enabled lane so generated
application ids, debug posture, version continuity, and endpoint-lane mapping
are pinned by the same contract tests. The Android lint gate also verifies
that every explicit lane exposes assemble, lint, and host-test tasks; the
variant guard itself rejects the implicit release lane if its disabling is
removed.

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

**Status: complete.** The API network signing boundary,
preference/file storage adapter slice, bundled SQLite content-access
contract, structured diagnostics/crash-free degradation seam, layered
endpoint/asset configuration contract, typed reader GraphQL operation
contract, wired reader GraphQL service composition/diagnostics boundary,
Kotlin static analysis beyond the existing Android lint gate, Gradle
build-type/flavor lane boundaries, the explicit dependency/version policy
with Gradle dependency-graph integration, and the debug-only shell exercising
those contracts are implemented.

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
  and signing identity are unchanged — the evidence record, version decision,
  and verification plan are in
  [android-firebase-continuity.md](android-firebase-continuity.md);
- if the uid does not survive naturally, design a migration that adopts remote
  truth first and never overwrites it with empty state;
- build a repeatable upgrade harness from a released MAUI artifact to a native
  artifact with representative local/cloud state.

The first read-only slice of this phase — the production preference/bookmark
wire contract, golden real-shape fixtures, and the repeatable debug-only
upgrade harness — is documented in
[android-migration-continuity.md](android-migration-continuity.md). The second
slice adds the genuine in-place upgrade proof at harness identity: the real
release-tag MAUI artifact is installed, signs in anonymously against the live
backend, is replaced in place by the native target, and the probe evidence
shows the anonymous uid, the installations fid, and every seeded migration
dimension surviving — including a successful `users/{uid}` read through the
production security rules with the restored session. The execution record and
the exact residual operator-gated items are in
[android-firebase-continuity.md](android-firebase-continuity.md) §7–§8.

Exit gate: an in-place upgrade preserves preferences, bookmarks, bookmark
names, downloaded content references, sync convergence, and the anonymous uid
or an explicitly approved equivalent continuity design. This gate is the
largest technical risk in the rewrite. Harness-identity evidence for the uid,
fid, preferences, bookmarks, bookmark names, and downloaded-content
references now exists — the content proof covers bit-identical survival of
the release-pinned notes database, staged search index, and recitation
playback files, reference resolution through the production contract, and
removal-tombstone continuity; see
[android-content-continuity.md](android-content-continuity.md). Sync
convergence of the native sync implementation (not yet built) and the
production-identity transfer remain open within this gate.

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

The first slice of this phase — the offline shell: startup orchestration over
the adopted bundled database, the home screen with its featured-card states
and tile destinations, the cascading index picker, the Back/exit-consumption
pipeline, verified deep links through the pending-target channel, process-death
restoration, and the automation-id compatibility inventory — is documented in
[android-offline-shell.md](android-offline-shell.md). The reader surface in
this slice is an honest scaffold that exercises the restoration and deep-link
channels end to end; perek rendering lands with its own slice.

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
| Firebase anonymous uid continuity | The uid keys the Firestore preference document and push registration. Losing it can strand the existing cloud document; blindly uploading empty defaults would be data loss. This is the single biggest migration risk. | [android-firebase-continuity.md](android-firebase-continuity.md): production Firebase closure pinned pre-encryption, harness-namespace upgrade proof, then production-shaped device proof with the same application id/signing before cutover |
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
