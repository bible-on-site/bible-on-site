# iOS Swift rewrite plan

Tracked in [#4170](https://github.com/bible-on-site/bible-on-site/issues/4170).
The behavioral source of truth is the versioned [app specification](spec/README.md),
not the MAUI implementation or another native rewrite.

## Guardrails

- The MAUI iOS application remains the only shipping iOS application until the
  native cutover phase is complete. Its `app` module detection, packaging,
  signing, version bump, TestFlight, and App Store paths must keep working
  unchanged.
- The rewrite develops under `app-ios/` with the development bundle ID
  `com.tanah.daily929.dev`. It must not use the production bundle ID
  `com.tanah.daily929`, production entitlements, signing assets, store listing,
  or deployment records before the cutover phase.
- `app-ios/` is CI-only for these early phases. Changes there run native Swift
  validation but never produce a release artifact or version bump.
- Implementation order follows user value and upgrade risk, not screen count.
  Every phase keeps Hebrew RTL rendering, offline startup, accessibility, and
  the spec's acceptance criteria in scope rather than deferring them to the end.
- Before consuming the spec for a phase, compare its pinned commit with the
  current MAUI behavior and re-pin it through the documented
  [drift-control process](spec/README.md#revision-and-drift-control) when
  behavior has changed.

## Current scaffold

The current `app-ios/` tree is a foundation scaffold, not a user feature:

- a standalone SwiftUI Xcode project and shared `TanahDaily929` scheme;
- a minimal Hebrew/RTL home surface with stable accessibility identifiers for
  future UI tests;
- a local SwiftPM `TanahFoundation` package with explicit module boundaries:
  `TanahCore` owns the pure-Foundation contracts that Linux CI can test,
  `TanahPlatform` owns the Apple platform adapters and re-exports the core,
  `TanahFeatureState` consumes those typed feature/read models, and the SwiftUI
  application target remains the UI composition edge;
- byte-exact API signing primitives for the shared `key-id:secret` contract,
  with XCTest golden vectors for canonical strings, SHA-256 body hashes, and
  HMAC-SHA256 signatures;
- a signed `URLSession` transport that canonicalizes method/path/body bytes,
  injects timestamp and GUID-N nonce generation behind deterministic test
  seams, emits the required signing headers, and passes requests through
  unsigned when no credential exists;
- typed GraphQL operation models for the first reader milestone: starter
  revision/snapshot, per-perek article summaries, article detail, and reader
  dedications, with deterministic request construction, response decoding,
  and error mapping at the signed transport boundary. Opt-in XCTest
  integration cases execute those operations against a local Rust API supplied
  through `TANAH_API_INTEGRATION_URL`; adding
  `TANAH_API_INTEGRATION_ENFORCING_URL` and
  `TANAH_API_INTEGRATION_SIGNING_CREDENTIAL` also proves that an enforcing API
  rejects the unsigned request and accepts the signed transport. The narrow
  macOS lane does not provision the Rust/MySQL local API, so those cases skip
  there unless the environment is supplied explicitly;
- a layered configuration boundary that mirrors the MAUI endpoint contract:
  trimmed packaged raw assets whose unreadable or non-UTF-8 bytes degrade
  through diagnostics, environment fallbacks, debug virtual-device loopback
  behavior, production release endpoints, local/public asset origins, cached
  one-time probes, and optional signing-credential resolution that keeps
  credential absence unsigned rather than fatal;
- bundled SQLite foundation contracts: the shared raw snapshots copy into the
  development bundle, exact `.srcver` version markers and SHA-256
  content-fingerprint adoption decide whether older copies are kept, changed
  copies publish atomically, schema and catalog build-timestamp validation gate
  trust before replacement, offline copies are retained when packaged bytes are
  absent, unreadable, or contract-invalid, and serialized read-only SQLite
  access treats UTF-8 exactly: malformed bytes and failed text conversions fail
  the query while valid scalars, including leading U+FEFF and UTF-16-backed
  content, round-trip unchanged, and missing or corrupt content degrades
  without crashing;
- structured diagnostics and crash-free degradation contracts: bounded
  low-cardinality machine tokens reject prose, paths, user content, and error
  messages, the platform-log edge remains injectable, recognized blocking
  file-I/O failures degrade through caller-owned fallbacks, and unreadable
  packaged assets or unavailable bundled content opens emit one sanitized
  warning;
- two pull-request and merge-queue CI lanes: the Ubuntu 26.04 package lane runs
  inside a digest-pinned official Swift `resolute` container, enforces the
  toolchain `swift-format` contract, and tests the pure-Foundation SwiftPM
  package; the `macos-26` scaffold lane uses the standard macOS pool's stable
  Xcode, enforces pinned SwiftLint, builds unsigned, runs the XCTest unit and UI
  automation bundles in an available iPhone simulator, and uploads no artifacts.

The scaffold intentionally does not include credential packaging,
feature networking services, feature state persistence, store signing,
recitation playback, extension packs, Firebase, production bundle identity, or
migration logic.

## Phases

### Phase 1 — Project foundation and contracts

Establish the engineering foundation that later feature work can reuse:

1. Define the Swift package/module boundaries for platform services, feature
   state, and UI while keeping the app artifact simple enough for XCTest and
   preview-driven development.
2. Implement the signed `URLSession` transport around the existing signing
   primitive: method/path canonicalization, timestamp and 32-hex-character
   nonce generation, body bytes, required headers, and unsigned development
   behavior when no credential exists.
3. Add typed GraphQL operation models for the contract queries needed by the
   first reader milestone, with API integration tests run against the local
   Rust API where practical.
4. Add bundled SQLite access and content-fingerprint adoption rules matching
   [data contracts](spec/data-contracts.md), using repository fixture data in
   tests rather than production snapshots.
5. Expand CI with Swift formatting/linting and additional test coverage only
   when those checks can run in the existing narrow macOS lane without affecting
   MAUI jobs.

Exit gate: signed and unsigned API contracts are proven, local content loads
without network, and the scaffold still has no release path.

### Phase 2 — Offline shell and core reader

Build the minimum useful native application around the local-first contract:

1. Startup, offline recovery, root navigation, home surface, deep-link model,
   and route restoration from the navigation specs.
2. The perek reader: Hebrew RTL text layout, taamim variants, qri/ktiv,
   divine-name masking, font sizing, reading modes, selection, progress, and
   error recovery.
3. Accessibility as a behavior contract: VoiceOver ordering and labels,
   Dynamic Type, hit targets, reduced-motion handling, and stable e2e
   identifiers.
4. iPhone and iPad layouts, rotation, multitasking-safe scene behavior, and
   screenshot/UI-test coverage for the primary reader flows.
5. Offline-first integration tests using unreachable-network fixtures, matching
   the MAUI mobile-e2e posture.

Exit gate: a fresh install can start offline and complete the specified core
reading flows on supported iPhone and iPad simulators.

### Phase 3 — Feature parity outside the reader

Port the remaining user-facing feature families in spec priority order:

1. Search, scoped result landing, recent searches, and the local FTS contract.
2. Perushim catalog, notes, filtering, inline presentation, and attribution.
3. Learning calendar, parasha/masora/moadim readers, articles, and Tanahpedia.
4. Preferences, bookmarks, durable local state, cloud sync, sharing, analytics,
   and notification behavior.
5. Secondary screens: contact, donations, terms, daily bulletin, and support
   export.

Each family is complete only when its acceptance criteria, edge cases, Hebrew
copy, accessibility behavior, and offline/online transitions are implemented
and covered by unit or UI tests. Gaps in the specs are resolved in the specs
before implementation rather than copied from MAUI by inference.

Exit gate: the native app satisfies the feature inventory except recitation
and store-managed extension-pack behavior.

### Phase 4 — Recitation and extension packs

Implement the media and managed-content systems together because their state
interacts:

1. Recitation catalog adoption, playback state, word timings, audio session,
   lock-screen/control-center behavior, interruption handling, and playback
   preferences.
2. Download, install, resume, remove, and recovery behavior for recitation
   content.
3. Apple Managed Background Assets integration, the required extension or
   platform-supported replacement, app-group storage, verification, update,
   and removal behavior.
4. Storage-pressure, partial-download, offline-resume, and upgrade cases.

Exit gate: the recitation and extension-pack acceptance criteria pass in CI or
in documented device-required validation, without weakening offline reader
behavior.

### Phase 5 — MAUI state migration and upgrade proof

Prepare for in-place replacement while still using non-production distribution:

1. Read or migrate every relevant MAUI durable-state container documented in
   [durable state](spec/durable-state.md): preferences, bookmarks, cached API
   snapshots, database adoption markers, search indexes, downloaded recitation
   content, and notification settings.
2. Preserve deterministic local reminder identifiers and avoid duplicate or
   dropped schedules.
3. Verify upgrade from the released MAUI build to the native build on device:
   first launch, offline restart, downloaded content, bookmarks, preferences,
   and notification recovery.
4. Define rollback and data-safety behavior for failed or partial migration.
   Migration must be idempotent and must not destroy MAUI-readable state until
   the native state is verified.

Exit gate: repeated upgrade tests preserve user state and the application
remains functional when migration is interrupted.

### Phase 6 — Store identity, TestFlight, and cutover

Only after parity and upgrade proof:

1. Continue the monotonic version/build sequence required by
   [platform and release](spec/platform-and-release.md); never restart the
   build number.
2. Move the production bundle ID, entitlements, APNs environment, Firebase
   configuration, signing assets, store listing, and release automation into
   the native pipeline with explicit review of every secret-dependent step.
3. Distribute native builds through TestFlight, validate fresh installs and
   MAUI upgrades on supported devices, and compare behavior against the parity
   matrix.
4. Cut over App Store release automation only when the MAUI delivery path is
   still available as a rollback during the transition.
5. After the native App Store release is verified in production, plan MAUI
   mobile-target removal as separate follow-up work. Removal is not part of
   the cutover validation itself.

Exit gate: users receive the native application as an in-place update with no
loss of bookmarks, preferences, downloaded content, or notification continuity,
while the existing release path remains available until rollback is no longer
needed.

## Parity evidence matrix

Every implementation phase updates its test mapping rather than maintaining a
separate delivery diary here. The release candidate must have evidence for:

- fresh install and in-place MAUI upgrade;
- offline cold start, offline restart, and online-to-offline transitions;
- iPhone and iPad layouts, Dynamic Type, VoiceOver, RTL correctness, and deep
  links;
- recitation playback/download recovery and managed extension-pack state;
- signed production API requests and unsigned development behavior;
- store identity, monotonic version numbers, entitlements, privacy answers,
  TestFlight processing, and App Store release readiness.
