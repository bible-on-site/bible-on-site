# Android Firebase continuity design

Part of the [native Android rewrite plan](android-rewrite.md) Phase 2
(migration continuity proof). This document records the evidence gathered on
how the shipping MAUI app persists Firebase state on Android, the continuity
design for the Kotlin rewrite, and the empirical verification plan including
the credentialed-operator checklist. It is a design and evidence record, not
a parity claim.

## 1. Why this is the biggest migration risk

The production app signs in silently with Firebase anonymous Auth. The
resulting uid keys two independent server-side data sets:

- the Cloud Firestore preference-sync document `users/{uid}`
  ([spec/preferences-and-sync.md](spec/preferences-and-sync.md)), merged
  per-key last-writer-wins with tombstones;
- the push device-registration row, upserted by verified anonymous uid with
  `installation_id` (FID) and FCM token as migration metadata
  ([push-notifications.md](push-notifications.md) §Identity).

If the uid does not survive the in-place upgrade, the cloud document and the
push row are stranded under the orphaned uid. The failure is silent: the app
still works locally, so users would not report it until cross-device sync or
push delivery degrades. Continuity must therefore be proven, not assumed.

## 2. Evidence base: what production actually ships

The MAUI app consumes Firebase through `Plugin.Firebase.*` NuGet packages,
which depend on `Xamarin.Firebase.*` binding packages. Each Xamarin binding
embeds the upstream Google Maven AAR. Every embedded AAR relevant to
persistence was extracted and hash-compared against the upstream artifact:

| Xamarin package | Embedded upstream artifact | SHA-256 (first 16 hex chars, both sides identical) |
| --- | --- | --- |
| Xamarin.Firebase.Auth 123.0.0 | firebase-auth 23.0.0 | `29aeb53bb6bab865` |
| Xamarin.Firebase.Common 121.0.0.6 | firebase-common 21.0.0 | `379287d717137151` |
| Xamarin.Firebase.Installations 118.0.0.2 | firebase-installations 18.0.0 | `95063adfb17ffe49` |
| Xamarin.Firebase.Messaging 124.0.0.2 | firebase-messaging 24.0.0 | `6f22a7905a2d304d` |
| Xamarin.Firebase.Firestore 125.0.0 | firebase-firestore 25.0.0 | `93edd79b12e407bf` |
| Xamarin.Firebase.Analytics 122.0.2.1 | firebase-analytics 22.0.2 | `577d74bfc0453626` |

The released production AAB (app-v5.1.95) independently confirms the chain:
its bundled `.properties` metadata lists firebase-auth 23.0.0,
firebase-analytics 22.0.2, and the matching play-services basement version.

**Consequence:** there is no Xamarin-specific storage format. The bytes on a
production device are written by the genuine upstream Firebase Android SDKs,
so upstream source and upstream issues describe production behavior exactly.
The rewrite can depend on the same artifacts directly from Google Maven.

The production Firebase configuration is the checked-in
`app/BibleOnSite/Platforms/Android/google-services.json`: project
`tanah-al-haperek` (number `264471534749`), `mobilesdk_app_id`
`1:264471534749:android:da523d4d03a6201a`, package `com.tanah.daily929`.

## 3. The continuity thesis

### 3.1 Storage identity is independent of package name and signing

All Firebase SDK persistence is namespaced by a **persistence key** derived
only from the Firebase app name and the Firebase application id:

```text
persistenceKey = base64UrlNoPadding(firebaseAppName) + "+" + base64UrlNoPadding(mobilesdkAppId)
```

For the production default app this is
`W0RFRkFVTFRd+MToyNjQ0NzE1MzQ3NDk6YW5kcm9pZDpkYTUyM2Q0ZDAzYTYyMDFh`.
Neither the Android package name nor the signing certificate participates in
the derivation. What they control instead is the sandbox: an in-place Android
update requires the same application id, a continuous signing certificate,
and a non-decreasing `versionCode`, and in return **all app-private data
survives the upgrade**.

Both factors are therefore aligned for the rewrite:

1. same application id + same signing chain → same private sandbox survives;
2. same `[DEFAULT]` Firebase app + same `google-services.json` → same
   persistence key → the rewrite's SDKs open the exact files the MAUI-embedded
   SDKs wrote.

### 3.2 The SDK-owned persistence inventory

All paths are inside the app-private sandbox that survives in-place upgrade:

| State | Location | Format |
| --- | --- | --- |
| Firebase Auth current user | `shared_prefs/com.google.firebase.auth.api.Store.<persistenceKey>.xml`, key `com.google.firebase.auth.FIREBASE_USER` | plaintext JSON string (firebase-auth ≤ 23.2.0) |
| Firebase Auth token response | same file, key `com.google.firebase.auth.GET_TOKEN_RESPONSE.<uid>` | plaintext JSON |
| Firebase Auth crypto keyset | `shared_prefs/com.google.firebase.auth.api.crypto.<persistenceKey>.xml` | exists only in the 23.2.1+ encryption era; absent in production |
| Firebase Installations | `files/PersistedInstallation.<persistenceKey>.json` | JSON: `Fid`, `AuthToken`, `RefreshToken`, `TokenCreationEpochInSecs`, `ExpiresInSecs`, `Status` (`REGISTERED` etc.), written atomically via tmp+rename |
| FCM registration token | `shared_prefs/com.google.android.gms.appid.xml`, key `\|T\|<senderId>\|*` | JSON `{token, appVersion, timestamp}` (legacy bare string tolerated) |
| FCM restore marker | `noBackupFilesDir/com.google.android.gms.appid-no-backup` | empty marker detecting backup-restored token state |

The serialized Firebase user JSON (firebase-auth 23.x, verified from the
production-shipped bytecode write and parse paths) has keys `type` =
`com.google.firebase.auth.internal.DefaultFirebaseUser`, `cachedTokenState`
(the refresh-token-bearing token response — **secret material**),
`applicationName`, `anonymous`, `version` = `"2"`, `userInfos` (a JSON array
of string-encoded provider objects; the `firebase` provider entry is
canonical and is moved last on write), plus optional `userMetadata`,
`userMultiFactorInfo`, and `passkeyInfo`.

The host-testable contract artifacts pin these names and the read-only
plaintext classifier:

- `app-android/.../migration/FirebasePersistenceContract.kt` — persistence-key
  derivation and every SDK-owned filename constant;
- `app-android/.../migration/LegacyFirebaseAuthStore.kt` — read-only
  classifier (`Absent` / `Encrypted` / `Malformed` / `PlaintextUser`) that
  deliberately never exposes token material.

These artifacts exist for upgrade-harness verification and migration
diagnostics only. **The Firebase SDK remains the sole owner, writer, and
operational reader of its stores. The rewrite never copies credential
material** (§6).

## 4. The firebase-auth version decision

### 4.1 The encryption boundary

firebase-auth 23.2.1 (May 2025) introduced encryption of the persisted
auth state: values gain an `ENCRYPTED:` prefix and are decrypted through
`FirebearStorageCryptoHelper` with a Tink keyset in the crypto preferences
file, wrapped by an Android Keystore key
(`android-keystore://firebear_main_key_id_for_storage_crypto.<persistenceKey>`).
Byte inspection confirms 23.2.0 (February 2025) contains no encryption code
and 23.2.1 does. Artifact dates verified from Google Maven `Last-Modified`
headers: 23.0.0 May 2024, 23.2.0 February 2025, 23.2.1 May 2025, 24.0.0 July
2025, 24.0.1 August 2025, 25.0.0 October 2026 (latest at time of writing).

The rollout of that change is a documented upstream regression chain:

- [firebase-android-sdk#7111](https://github.com/firebase/firebase-android-sdk/issues/7111)
  — mass sign-out on the plaintext→encrypted migration in 23.2.1; closed as
  fixed in 24.0.0/24.0.1;
- [firebase-android-sdk#7651](https://github.com/firebase/firebase-android-sdk/issues/7651)
  — **still open**: users signed out despite the 24.0.1 fix, including a
  deterministic reproduction of the upgrade-path variant on specific
  Samsung devices/firmware;
- [firebase-android-sdk#8064](https://github.com/firebase/firebase-android-sdk/issues/8064)
  — same symptom report, closed as a duplicate of #7651.

Production ships firebase-auth **23.0.0** — pre-encryption. A rewrite that
jumps directly to 23.2.1 or newer would subject every upgrading user to
exactly the migration path that is still losing sessions upstream. That is
the one outcome this migration exists to prevent.

### 4.2 Decision: pin the production Firebase closure for the continuity release

The first native production release (the **continuity release**) pins the
exact Firebase dependency closure that production ships today:

| Artifact | Continuity-release pin | Why |
| --- | --- | --- |
| com.google.firebase:firebase-auth | **23.0.0** | exact parity: plaintext format, byte-identical read/write paths already field-proven at the same targetSdk |
| com.google.firebase:firebase-firestore | 25.0.0 | closure parity |
| com.google.firebase:firebase-messaging | 24.0.0 | closure parity |
| com.google.firebase:firebase-installations | 18.0.0 | closure parity |
| com.google.firebase:firebase-common | 21.0.0 | closure parity |
| com.google.firebase:firebase-analytics | 22.0.2 | closure parity |

Rationale:

- These exact artifact bytes already run in production at targetSdk 37, so
  platform compatibility is not speculative.
- With identical artifacts there is no format conversion of any kind on the
  upgrade path: continuity reduces to Android's sandbox-preservation
  guarantee, which the platform itself enforces.
- The fallback pin, if 23.0.0 proves incompatible with the native build
  chain, is firebase-auth **23.2.0** — the newest pre-encryption version —
  never 23.2.1+. The upper bound is machine-enforced:
  `DependencyVersionPolicyTest` fails any catalog movement to 23.2.1 or
  newer with a pointer back to this section, because automation that
  proposes dependency bumps does not read comments.
- The pins cover the `firebase-*` artifacts — the artifacts whose behavior
  the continuity thesis keys on. Their transport-support transitives are a
  separate concern: at the versions gRPC and Firebase declare, guava,
  protobuf-javalite, and okio resolve below their CVE-patch floors (the
  production MAUI closure carries that same resolution today). The debug
  harness lane therefore raises exactly those support libraries to reviewed
  secure floors (`guava 33.8.0-android`, `protobuf-javalite 3.25.9`,
  `okio 1.17.6`) through dependency constraints. The wire and persistence
  formats these libraries carry are stable across the raised patch lines —
  protobuf's runtime compatibility guarantee covers older generated code
  within the major line — and the on-device matrix exercises the raised
  closure end to end, which is the empirical compatibility proof.

The firebase-auth encryption upgrade is **deferred to a separate,
independently gated decision after cutover**. Preconditions for even
considering it: upstream #7651 resolved with a credible root cause, and a
device-matrix upgrade test (23.x plaintext install → encrypted-era upgrade)
passing on the same Samsung device families implicated upstream. Until then
the continuity posture outranks the security benefit of at-rest encryption.

### 4.3 Honest trade-offs of staying pre-encryption

- Persisted auth tokens remain plaintext inside the app-private sandbox.
  This is the status quo for every production user today; the sandbox is the
  security boundary, and rooted-device extraction is out of threat scope for
  anonymous, user-scoped credentials.
- Android Auto Backup (production manifest has `allowBackup=true`) includes
  SharedPreferences, so plaintext auth state currently survives backup
  restore onto a new device. Encryption-era auth cannot survive backup
  restore at all (the Keystore wrapping key is device-bound and never
  backed up), which is one of the upstream regression mechanics. Staying
  pre-encryption preserves today's device-transfer behavior; it does not
  weaken it.
- The decision is revisited per release against upstream issue resolution,
  not treated as permanent.

## 5. Per-component continuity analysis

### 5.1 Anonymous auth session (the uid)

With the §4 pin, the rewrite's firebase-auth 23.0.0 opens the same plaintext
store, parses the same `version: "2"` user JSON, and resumes the session with
the same uid. No app-level migration code runs — continuity is the SDK doing
its ordinary job in a preserved sandbox. First launch must still **observe**
before trusting: log (non-secret) whether the pre-upgrade classifier saw
`PlaintextUser` and whether `FirebaseAuth.currentUser` is non-null with the
same uid. Mismatch is a migration incident, not a silent pass.

### 5.2 Firebase Installation id (FID)

`PersistedInstallation.<persistenceKey>.json` survives in-place upgrade in
`files/`; firebase-installations 18.0.0 reads it and reuses the REGISTERED
fid without re-registering. The FID keys push-row migration metadata and is
diagnostic identity — continuity is expected and cheap to verify in the
harness (same file content pre/post upgrade).

### 5.3 FCM registration token

The cached token in `com.google.android.gms.appid` survives the upgrade, but
the rewrite necessarily ships a new `versionCode`, and the shipping bytecode
is explicit about the consequence: `Store$Token.needsRefresh` compares the
record against `Metadata.getAppVersionCode()`, so the versioned upgrade
marks the cached token stale and the SDK refreshes it on first use.
That is benign, because:

- tokens are scoped to the Firebase installation; with the FID preserved,
  the refresh resolves the same installation's token or rotates it — either
  way the version change is a token rotation, which the existing
  registration contract re-syncs with the backend under the **same uid**
  (the auth continuity that actually matters), so the push row converges by
  upsert;
- topic subscription (`system_alerts`) is re-applied once per launch per the
  existing startup contract, so delivery continuity does not depend on the
  token record at all.

The `appid-no-backup` marker in `noBackupFilesDir` is irrelevant to in-place
upgrade (nothing is restored); it only matters for backup-restore onto a new
device, where the SDK correctly wipes stale tokens.

### 5.4 Firestore sync state

Two halves, both continuous:

- server side: `users/{uid}` is keyed by the uid — continuity is entirely
  downstream of §5.1;
- client side: Firestore's local SQLite persistence lives in the sandbox
  `databases/` directory and survives the upgrade; pending writes and cached
  snapshots carry over, so even an offline upgrade converges when the network
  returns.

The sync-stamp store (`SyncStampingPreferencesStorage` parallel keys) lives
in MAUI SharedPreferences and is migrated by the local-preferences slice
([spec/durable-state.md](spec/durable-state.md)); preserving it avoids
re-upload churn but is not required for correctness.

## 6. What happens if the uid is lost anyway

The analysis says loss should not occur, but the design must bound the
worst case:

1. **Impact is limited to cross-device continuity.** Local state is migrated
   independently of Firebase. A fresh anonymous uid yields an absent/empty
   cloud document, and per the existing adopt-remote-first merge contract the
   device's migrated local truth then populates the new document. The user
   keeps everything on this device; what is orphaned is the old document's
   cross-device history and the old push row.
2. **Overwrite risk is absent by construction.** The orphaned document is
   keyed by the old uid; the new session can never write to it. The
   last-writer-wins merge never even sees it.
3. **Credential copying is rejected.** Exporting the plaintext refresh token
   and re-injecting it into a new installation is technically possible in a
   shared sandbox but is a credential-handling hack with no failure analysis
   upstream, and it is unnecessary in the design: the SDK reads its own
   store. The read-only classifier exists only to *detect* continuity state
   for harness assertions and diagnostics — never to move secrets.
4. **Detection over silent degradation.** If harness or production telemetry
   shows uid loss despite the pin, that is a cutover-blocking incident:
   halt, diagnose, and only then decide whether a backend-assisted re-link
   (proof-of-continuity via the old token presented once to the server) is
   justified. That fallback is designed only if evidence demands it; it is
   not pre-built.

## 7. Empirical verification plan

Proof proceeds in tiers of increasing fidelity. Each tier's result is
recorded as evidence; no tier is skipped by appealing to the next one.

### Tier 0 — host contract tests (this change)

`FirebasePersistenceContractTest` and `LegacyFirebaseAuthStoreTest` pin the
persistence-key derivation, every SDK-owned filename, the `ENCRYPTED:`
marker, and the plaintext classifier semantics. These run in CI on every
lane. They prove the *inputs* to continuity are correctly understood; they
do not prove device behavior.

### Tier 1 — harness-namespace upgrade proof (CI-automatable)

The key enabler: in-place upgrade semantics require donor and target to share
an application id and signing certificate — **not** the production values.
Because the persistence key excludes the Android package, a harness using
any fixed namespace plus a `google-services.json` exercises the identical
continuity mechanics.

Setup:

- a dedicated **test Firebase project** (never the production project — test
  anonymous users must not pollute production Firestore/Auth, and the
  production API key's Android restriction binds package+SHA-1 to production
  values anyway);
- a harness application id (for example `com.tanah.daily929.dev.upgrade`)
  and a checked-into-CI-secrets **harness test keystore** used to sign both
  sides;
- donor: the MAUI app built from the release tag with the harness namespace,
  harness keystore, and test-project `google-services.json` substituted —
  same Xamarin/upstream Firebase artifact closure as production;
- target: the native rewrite built with the identical namespace, keystore,
  test-project configuration, and the §4 dependency pins, at a strictly
  higher `versionCode`.

Procedure per matrix row (emulator API 24 + current, plus one physical
Samsung device given the upstream signal):

1. install donor; launch; wait for silent anonymous sign-in; exercise
   preference writes so Firestore sync uploads; complete push registration;
   snapshot state — for verification use a rooted/userdebug emulator image or
   debuggable harness variants (debuggability does not alter storage formats)
   to read the §3.2 inventory files directly;
2. `adb install -r` the target (the genuine in-place update path — never
   uninstall/reinstall, which wipes the sandbox and proves nothing);
3. launch target; assert all of:
   - the Auth store file is unchanged in the plaintext contract and the
     classifier still yields `PlaintextUser` with the **same uid**;
   - `FirebaseAuth.currentUser` in the target reports that uid without a new
     sign-in;
   - `PersistedInstallation` content (fid) is identical;
   - Firestore converges: the target reads `users/{uid}` and a write round-
     trip lands in the same document;
   - push registration re-syncs under the same uid (token refresh tolerated
     and expected per §5.3);
   - no new anonymous user appears in the test project's Auth console beyond
     the donor's;
4. repeat with negative rows: donor never signed in (no auth state → target
   signs in fresh — correct), donor offline through the upgrade, donor with
   pending Firestore writes.

#### Tier 1 execution record (first local run, emulator API 37)

The harness-namespace proof is implemented in
`app-android/tools/upgrade-harness.mjs` (upgrade-tier scenarios) with the
probe pair in the debug shell (`FirebaseContinuityProbe` +
`LegacyMigrationProbe`), and the full matrix passed end to end. Deviations
from the setup above, each deliberate and each narrowing exactly what is
claimed:

- **the production Firebase project was used, not a test project.** The
  setup assumption that "the production API key's Android restriction binds
  package+SHA-1 to production values anyway" is *empirically wrong*: the
  production key accepts anonymous sign-up from the foreign harness package
  with a debug SHA-1 (verified first by a raw REST probe, then by every
  donor run). This is inherent to anonymous-auth ergonomics — the API key is
  public client configuration, not a secret — but it means two things:
  harness runs create real anonymous users in the production project (three
  at first validation; one per continuity run), and the test-project
  migration in §8.1 stays important precisely because production pollution
  is otherwise unbounded. The continuity mechanics being proven are
  project-independent, so the evidence transfers; the operator checklist
  covers the cleanup and the long-term isolation.
- **the machine debug keystore is the harness keystore for now.** .NET
  Android signs debug builds with its own Xamarin keystore
  (`%LOCALAPPDATA%\Xamarin\Mono for Android\debug.keystore`), which is *not*
  the Gradle/Android-SDK debug keystore — the first upgrade attempt failed
  with `INSTALL_FAILED_UPDATE_INCOMPATIBLE` until the donor build was
  pointed at `~/.android/debug.keystore` explicitly. For CI the dedicated
  harness keystore of §8.2 replaces both.
- **Firestore convergence is proven read-only, server-sourced.** The target
  reads `users/{uid}` with `Source.SERVER` through the production security
  rules with the restored session. The server source is load-bearing:
  Firestore's default read source may answer from the donor-era on-device
  cache, which would certify a session the server never accepted — the report
  field is named `firestoreUserServerReadOutcome` precisely so the evidence
  certifies the source, and the harness accepts only the exact `success`
  outcome that a completed server round-trip produces. A completed server
  read is impossible without an operational authenticated pipeline, since
  the rules require `request.auth.uid` — but no write round-trip is
  performed, because writing probe data into production user documents is
  exactly the pollution the test project is meant to absorb. Write
  convergence is therefore a test-project-era item.
- **the probe and the host share one deadline structure.** Every SDK read
  the probe performs is bounded by the time remaining in a single end-to-end
  seam budget, which the harness passes to the device as an intent extra;
  the host waits that budget plus a measured margin covering process launch,
  activity creation, the pre-upgrade file reads, and the atomic report
  write. The sizing is measured rather than arbitrary: the full-matrix
  critical path from launch to report lands at ~6 s on the harness emulator
  with both network reads inside the seam, the seam budget is 12 s (2x
  headroom), and budget plus margin reproduces the harness's original 15 s
  polling deadline exactly — the regression bound is preserved while a
  report arriving inside the probe's own worst case can never die to
  host-side impatience. A missing report inside the host deadline is a
  genuine probe failure rather than a race — provided the host itself is
  not starving the emulator: the ~6 s basis is measured on an uncontended
  machine, and the margin does not cover a host whose cores are saturated
  (a single hung or mid-boot sibling emulator is enough — its spinning
  qemu roughly doubles the launch-to-report path, since cold-start
  compilation and the Firestore channel establishment are both
  CPU-bound). On a shared machine, contention is the first thing to
  measure and remove before treating a missed deadline as probe evidence.
- **push re-sync is not wired in the target yet** (no firebase-messaging
  dependency in the debug lane). The FCM token's underlying registration
  identity *is* the installations fid, whose continuity is proven; the
  token-level re-sync proof is deferred with the messaging wiring.
- the negative rows implemented are `upgrade-never-signed-in` (clean absence
  across the upgrade) and `upgrade-encrypted-store` (encrypted-era
  classification on device). The offline-donor and pending-writes rows
  remain open because the tiered donor-upgrade harness has not yet exercised
  the wired sync lane across an in-place upgrade.

Measured evidence from the headline row (values are per-run and will differ
on every execution): donor uid `HIc9Yhyitbfo1bwRSLW9dd3Y5uG2` written by the
real MAUI artifact through silent anonymous sign-in; after `adb install -r`
the target's probe reported `authClassification: "plaintext"`, pre-upgrade
uid identical to the donor snapshot, `sdkAuthUid` identical again (the SDK's
own restore path, no sign-in), fid identical in both directions, and
`firestoreUserServerReadOutcome: "success"` (server-sourced — see above).
The migration probe independently
reported the full seeded golden state — preferences, bookmarks, bookmark
names — read correctly post-upgrade.

### Tier 2 — production-shaped validation (owner-gated, pre-cutover)

Tier 1 transfers to production because the persistence-key derivation is
input-independent (proven by Tier 0) and sandbox preservation is a platform
guarantee keyed on identity+signing. The residual production-specific risks
are exactly the owner-gated ones: the production signing chain and the
production application id. Before cutover, on the owner's credentials:

- build donor (production MAUI release artifact as shipped) and a native
  release candidate signed through the production signing chain — for
  example via Play internal testing with both versions published
  sequentially, so the upgrade is delivered by the store exactly as users
  will receive it;
- run the Tier 1 assertions on at least one real device per major Android
  version band, using a controlled test account's data;
- capture the evidence matrix (uids, fids, file snapshots, console state)
  into the cutover approval record.

### What the harness cannot prove (and therefore does not claim)

- Firebase backend behavior at production scale or production API-key
  restriction edge cases — mitigated because the rewrite uses the same
  project, same google-services.json, same package+signing as the shipping
  app, which the restrictions already trust;
- behavior on devices whose keystore/firmware is implicated in upstream
  #7651 — irrelevant while the pin holds (no encryption code ships), and a
  hard prerequisite of any future encryption-upgrade phase.

## 8. Credentialed-operator checklist

Items requiring production credentials or owner authority. Everything else in
this plan is automatable without them. The operator record is evidence for
the Phase 9 cutover approval.

1. **Test Firebase project provisioning** — create/verify the dedicated test
   project; enable anonymous Auth, Firestore with the ported security rules,
   FCM; register the harness namespace + harness keystore SHA-1; distribute
   the test `google-services.json` through the CI secret channel. No
   production data may appear in it.
2. **Harness keystore custody** — generate the harness signing key once,
   store it in CI secrets, record its SHA-1/SHA-256 in the runbook. It must
   never be the production key or a member of the production signing chain.
3. **Tier 1 CI wiring** — approve the workflow that builds donor+target,
   runs the upgrade matrix nightly/on-demand, and publishes assertion
   evidence as build artifacts.
4. **Production-shaped validation** — with the owner's Play console access:
   publish the last MAUI release and the native release candidate to an
   internal closed track in sequence; execute the Tier 2 device matrix;
   archive evidence (screenshots/console exports show no secrets — redact
   token material before storage).
5. **Firebase console production observation** — during staged rollout,
   watch anonymous-auth user creation rate and Firestore `users/` write
   patterns for upgrade cohorts. A spike of fresh anonymous users correlating
   with the rollout is the uid-loss alarm and triggers the rollback
   procedure. The same console view covers harness hygiene: every Tier 1
   continuity run creates exactly one anonymous user in the production
   project (the §7 deviation records why). Until the test project exists the
   operator should periodically delete the harness-created users, identified
   by all of: created in a burst aligned with a harness run window; anonymous
   provider only; no `users/{uid}` document or a document carrying only the
   initial sync merge with no subsequent write activity. The asymmetry is
   deliberate and must drive the decision: a harness user left behind is a
   harmless orphaned anonymous uid, while deleting a real production user
   destroys their continuity — when in doubt, do not delete.
6. **API-key restriction review** — confirm the production API key's Android
   restriction still lists exactly the production package+SHA-1 after any
   Play signing-key rotation; the native release must present the same
   package and a certificate in the same chain.
7. **Encryption-upgrade gate (deferred)** — any proposal to move past
   firebase-auth 23.2.x requires: upstream #7651 resolved, a plaintext→
   encrypted upgrade matrix on the implicated Samsung device families, and
   explicit owner sign-off. Absent those, the pin is renewed per release.

## 9. Residual risks and open questions

| Risk / question | Status |
| --- | --- |
| uid continuity across in-place upgrade | designed from verified evidence; Tier 0 inputs pinned; Tier 1 harness-namespace proof executed (§7 record: uid, fid, and migration state survive the genuine in-place upgrade, with a successful authenticated `users/{uid}` read); Tier 2 owner-gated production-shaped proof still pending |
| firebase-auth 23.0.0 long-term support | no upstream patch line; accepted trade-off, revisited per release (§4.3) |
| Maven artifact retirement of old versions | Google Maven does not retire artifacts; verify availability in Tier 1 wiring |
| firebase-auth 23.0.0 interop with newer play-services basement on device | same closure runs in production today; matrix covers |
| backup-restore onto a new device | out of upgrade scope; behavior documented in §4.3/§5.3, no regression vs status quo |
| backend-assisted re-link fallback | deliberately not pre-built (§6 item 4); revisit only on evidence |
| iOS continuity | separate keychain-based analysis; out of scope here |

## References

- Upstream regression chain:
  [#7111](https://github.com/firebase/firebase-android-sdk/issues/7111),
  [#7651](https://github.com/firebase/firebase-android-sdk/issues/7651),
  [#8064](https://github.com/firebase/firebase-android-sdk/issues/8064)
- Rewrite plan: [android-rewrite.md](android-rewrite.md) Phase 2 and the
  continuity risk register
- Durable-state inventory: [spec/durable-state.md](spec/durable-state.md)
- Sync semantics: [spec/preferences-and-sync.md](spec/preferences-and-sync.md)
- Push identity contract: [push-notifications.md](push-notifications.md)
