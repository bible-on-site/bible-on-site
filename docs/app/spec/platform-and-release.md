# Platform, build, release, and store contract

> Part of the [app specification](README.md) at pinned commit
> `6279840a283d1c6e2d1522a99f915323e448edc5`.

This spec captures what a reimplementation must reproduce about application
identity, versioning, packaging, store presence, and update compatibility —
the things users and stores see regardless of UI behavior.

## 1. Application identities

| Platform | Identity | Value |
| --- | --- | --- |
| Android | applicationId | `com.tanah.daily929` |
| iOS / MacCatalyst | bundle id | `com.tanah.daily929` |
| Windows | MSIX package name | `54181DoradSoft.929-` |
| Windows | publisher | `CN=89549FF8-687E-4A0E-B9EB-D872BBFFE2B6` |
| Windows | phone product id | `972C538D-A678-4BCD-8FF1-501794C5380B` |
| All | display title | `929 - תנ"ך על הפרק` (must match the Partner Center reserved name on Windows) |

Evidence: [`app/BibleOnSite/BibleOnSite.csproj`](../../../app/BibleOnSite/BibleOnSite.csproj)
(`ApplicationId`, `ApplicationTitle`),
[`Package.appxmanifest`](../../../app/BibleOnSite/Platforms/Windows/Package.appxmanifest).

- The identity must never change across reimplementation: store listings,
  update continuity, Android App Link verification, Firebase registration
  (project `tanah-al-haperek`), Apple app group `group.com.tanah.daily929.assets`,
  and the Windows Store reservation are all keyed to it.
- The shared Firebase project is `tanah-al-haperek` (Android
  `google-services.json`, Apple `GoogleService-Info.plist` are both bundled;
  see [analytics.md](analytics.md) and [notifications.md](notifications.md)).

## 2. Versioning contract

At the pinned commit `ApplicationDisplayVersion` is `5.1.96`.

| Platform | Version fields | Rule |
| --- | --- | --- |
| Android | `versionName` = display version; `versionCode` = `major*10^7 + minor*10^5 + patch` (5.1.96 → `50100096`) | versionCode must strictly increase; it continues the Play Store's legacy base (40000017-era), so the formula never regresses across marketing-version bumps |
| iOS / MacCatalyst | `CFBundleShortVersionString` = display version; `CFBundleVersion` = same computed integer (`50100096`) | must never regress |
| Windows | MSIX 4-part version `major.minor.patch.0` (e.g. `5.1.96.0`) | the Store owns the revision component; the NUKE packer pins it to 0. Leading marketing version keeps packages strictly increasing (`5.1.0.0 > 5.0.224.0`) |

Evidence: the version block and comments in
[`BibleOnSite.csproj`](../../../app/BibleOnSite/BibleOnSite.csproj) (lines
~105-120). Version bumping is automated by the NUKE `BumpVersion` target
([`app/devops/Build.Package.cs`](../../../app/devops/Build.Package.cs)).

**Reimplementation note**: the integer build number must keep increasing
across the technology switch. A native rewrite should continue the same
`major*10^7 + minor*10^5 + patch` sequence from whatever version it starts
at — never restart numbering.

## 3. Target frameworks and minimum OS versions

| Platform | TFM | Minimum | Notes |
| --- | --- | --- | --- |
| Android | `net11.0-android` | API 24 (Android 7.0) | .NET 11 always runs CoreCLR on Android (no MonoVM); Release APKs embed assemblies |
| iOS | `net11.0-ios` | iOS 15.0 | iPhone + iPad (`UIDeviceFamily` 1,2), arm64 only, all orientations (iPad also upside-down portrait) |
| MacCatalyst | `net11.0-maccatalyst` | macOS 17.0 (Catalyst ABI) | compiles; **not store-shipping** — see §8 |
| Windows | `net11.0-windows10.0.19041.0` | Windows 10 17763 | `runFullTrust` capability; single-instance desktop app |
| Tizen | — | — | target framework commented out in the csproj; **not a shipping platform** |

Runtime/dependency highlights (from the csproj `PackageReference` list):
MAUI CommunityToolkit (+ MediaElement), CommunityToolkit.Mvvm, GraphQL.Client
6.1 with SystemTextJson serializer, HtmlAgilityPack, sqlite-net, Plugin.Firebase
(Auth/Firestore/Analytics/CloudMessaging), Plugin.LocalNotification,
Xamarin.Google.Android.Play.Asset.Delivery, Microsoft identity client is
**not** used (identity is anonymous Firebase Auth).

## 4. Compile-time feature flags

These flags change shipped behavior; a reimplementation should treat them as
build variants, not runtime configuration. Evidence: `DefineConstants` blocks
in [`BibleOnSite.csproj`](../../../app/BibleOnSite/BibleOnSite.csproj).

| Flag | Default | Effect |
| --- | --- | --- |
| `UseHomeNavigation` → `HOME_NAVIGATION` | **true** | Ships the home-screen navigation model (root `HomePage`, no flyout drawer). `false` compiles the legacy flyout model — still exercised by the Windows legacy e2e suite (`CompileE2E` builds a `UseHomeNavigation=false` rollback binary). See [navigation.md](navigation.md) |
| `DisableAnalytics` → `DISABLE_ANALYTICS` | on in Debug; off in Release | Analytics events compile to no-ops; Android additionally bakes `firebase_analytics_collection_deactivated` into the manifest. Mobile-e2e builds pass it explicitly |
| `FirebaseEmulator=true` → `FIREBASE_EMULATOR` | off | Compiles Firebase Auth/Firestore redirection to a local Emulator Suite endpoint delivered at launch. **Must never reach production** — it is a test seam only |
| `DISABLE_PUSH` | off | Compiles both notification lanes (local reminders and FCM push) into unsupported no-ops |
| `E2E_COVERAGE` | off | AltCover-based coverage instrumentation pipeline for e2e; uninstrumented backups are restored afterwards |
| `RequireRecitationAssets` | on for Release packaging | Release builds require the generated recitation catalog/payloads to exist (generated assets are gitignored; see [recitation.md](recitation.md)) |

## 5. Android packaging contract

Evidence: [`AndroidManifest.xml`](../../../app/BibleOnSite/Platforms/Android/AndroidManifest.xml),
the Android blocks in the csproj, [`app/devops/Build.Package.cs`](../../../app/devops/Build.Package.cs).

- `supportsRtl=true`, `allowBackup=true`, `usesCleartextTraffic=true`
  (cleartext is required for the Debug emulator loopback; production traffic
  is HTTPS — a reimplementation should re-evaluate whether cleartext can be
  narrowed; at the pinned commit it is on).
- Permissions: `ACCESS_NETWORK_STATE`, `INTERNET`, `VIBRATE`,
  `POST_NOTIFICATIONS` (runtime-requested on notification opt-in, Android 13+),
  `RECEIVE_BOOT_COMPLETED` (local reminder restoration).
  `com.google.android.gms.permission.AD_ID` is **explicitly removed** — the
  app does not use advertising ID.
- Architectures: `android-arm64` (every device the store serves) and
  `android-x64` (emulators). No 32-bit.
- Release: AAB through Play; R8 full mode shrinking with
  `AndroidR8ObfuscationMode=private-members` (Google Play technical quality
  enforcement for apps >10 MB uncompressed DEX). The build **fails** on stale
  workloads that cannot honor it (`_RequireR8ObfuscationSdkSupport`). R8 emits
  `mapping.txt` as `BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map`
  and `r8.json` in the AAB — both verified in CI
  (`devops/verify_android_dex_metadata.py`).
- Asset packs: on-demand Play Asset Delivery packs (`perushim_notes`,
  `recitation_<seferId>`) ship inside the AAB — see
  [extension-packs.md](extension-packs.md). Debug builds bundle pack payloads
  as app assets because local/simulator installs cannot reach store delivery.
- Manifest meta-data pins: Firebase analytics collection off by default,
  ADID collection off, ad personalization off, automatic screen reporting off,
  default FCM icon `@drawable/notification_book`, default FCM channel
  `system_alerts` — see [notifications.md](notifications.md) and
  [analytics.md](analytics.md).
- Launch: single `MainActivity`, `singleTop`, splash theme, handles all
  config changes (screen size/orientation/ui mode/screen layout/smallest
  screen/density) — no activity recreation on rotation.

## 6. Apple packaging contract

Evidence: [`Platforms/iOS/Info.plist`](../../../app/BibleOnSite/Platforms/iOS/Info.plist),
entitlements plists under `Platforms/iOS/` and `Platforms/MacCatalyst/`.

- Managed Background Assets: `BAHasManagedAssetPacks=true`,
  `BAUsesAppleHosting=true`, app group `group.com.tanah.daily929.assets`
  shared with the embedded **AssetPackDownloader** extension
  (`app/extensions/AssetPackDownloader`). Apple hosts the asset packs
  (`perushim-notes-slim`, `recitation-<seferId>`) — see
  [extension-packs.md](extension-packs.md).
- APNs: `remote-notification` background mode; `aps-environment` is
  `development` in `Entitlements.App.plist` (debug device builds) and
  `production` in `Entitlements.Dist.plist` (distribution).
  `Entitlements.Base.plist` (no `aps-environment`) is the fallback for
  device builds whose provisioning lacks the push capability
  (`-p:IosPushProvisioned=false` selects it).
- Same Firebase analytics/screen-reporting plist pins as Android
  (`FIREBASE_ANALYTICS_COLLECTION_ENABLED=false`, both spellings of the
  screen-reporting flag false, IDFA/ad-personalization disabled).
- Single scene (`UIApplicationSupportsMultipleScenes=false`), one
  `SceneDelegate`.
- No universal links / associated domains at the pinned commit — see the
  deep-link platform matrix in [navigation.md](navigation.md).

## 7. Windows packaging contract

Evidence: [`Package.appxmanifest`](../../../app/BibleOnSite/Platforms/Windows/Package.appxmanifest),
[`docs/app/windows-desktop-ux.md`](../windows-desktop-ux.md), NUKE packaging
targets.

- MSIX for the Microsoft Store (`/p:WindowsPackageType=MSIX`); local dev
  default is unpackaged (`WindowsPackageType=None`).
- `runFullTrust` restricted capability.
- Optional MSIX packages deliver extension-pack payloads
  (`perushim_notes`, `recitation_<seferId>`; hyphenated package identity
  names) — mapped as Store add-ons where registered, with a release-payload
  HTTPS fallback. See [extension-packs.md](extension-packs.md).
- `extension-packs.json5` is packaged logically as
  `windows-extension-packs.json`.
- Desktop chrome is customized: RTL title bar, pinned/adaptive navigation
  pane (legacy navigation builds), always-on-top option, placement restore,
  keyboard/wheel/focus layer — see [navigation.md](navigation.md) §8.

## 8. MacCatalyst status (explicit gap)

The MacCatalyst target compiles at the pinned commit (entitlements include
sandbox, network client, the shared asset app group; a GoogleService plist is
bundled), **but** there is no store packaging or deployment pipeline for it,
and the Firebase compile conditions are Android/iOS-scoped. Treat it as a
non-shipping build configuration. Any statement in these specs about "iOS"
applies to iPhone/iPad; MacCatalyst behavior is only specified where a spec
explicitly names it (several reader behaviors have `#if MACCATALYST` paths).

## 9. Store presence and listing assets

- Store copy lives in [`app/store-listing/`](../../../app/store-listing/)
  (`en-US`, `he`: title, short/full description, keywords, promotional text)
  with screenshots per platform; release-note payloads in
  [`app/store-release-notes/`](../../../app/store-release-notes/) are JSON
  validated to a 500-character Play limit before upload.
- Deployment is automated: NUKE `DeployGooglePlay` (track-selectable,
  production default), `SyncGooglePlayListing`, `DeployMsStore` in
  [`app/devops/Build.Deploy.cs`](../../../app/devops/Build.Deploy.cs).
  iOS deployment is driven by the CD workflow with Xcode/fastlane-side
  signing assets; consult `.github/workflows/` at the pinned commit for the
  exact jobs (spec gap: the CD pipeline is repo automation, not app
  behavior — it is not transcribed here).
- Age/content: the manifest removes advertising ID and disables all ad
  personalization/IDFA collection; the Play data-safety and App Store
  privacy answers must stay consistent with [analytics.md](analytics.md)
  (anonymous Firebase Analytics only, no ads, no IDFA) and
  [preferences-and-sync.md](preferences-and-sync.md) (anonymous-auth keyed
  preference sync).

## 10. Update compatibility contract

A reimplementation **must** preserve these upgrade invariants — users will
update in place from the MAUI app:

1. **Same application identity** per platform (§1) so stores deliver the
   native app as an update, not a new install.
2. **Monotonic build numbers** (§2) continuing the MAUI sequence.
3. **Durable local state migration**: the MAUI app leaves MAUI Preferences
   key/value stores, files in the app-data directory (bookmarks file,
   cached API snapshots, article-body cache, packaged-database copies with
   `.srcver` markers, extension payload files), and the cache directory
   (search index, illustration variants). The complete matrix is
   [durable-state.md](durable-state.md).
   A native rewrite must either read or deliberately migrate this state —
   users must not lose bookmarks, preferences, or downloaded packs across
   the technology switch. Platform note: Android/iOS preference stores are
   the platform-standard shared preferences/NSUserDefaults containers;
   reading them natively is straightforward. Windows `LocalSettings` belongs
   to the MSIX package identity and is equally readable by a same-identity
   package.
4. **Server-visible contracts** must stay compatible: API signing key format
   ([data-contracts.md](data-contracts.md)), push device registration
   endpoint ([notifications.md](notifications.md)), Firestore document shape
   ([preferences-and-sync.md](preferences-and-sync.md)).
5. **Notification continuity**: local reminder IDs are deterministic
   (`420000 + perekId`); an update that re-registers them must not duplicate
   or drop scheduled reminders — see [notifications.md](notifications.md).
6. **Backwards-compatible data**: the bundled SQLite schemas are versioned
   by content metadata, not migrations; see
   [data-contracts.md](data-contracts.md) for the adoption/fingerprint
   contract a rewrite must reproduce or consciously replace.

## 11. Build and test entry points

The app uses NUKE. Entry point: `cd app && dotnet run --project devops -- <Target>`
(after `dotnet tool restore`). The .NET SDK is pinned in
[`app/global.json`](../../../app/global.json). Key targets (evidence:
[`app/devops/`](../../../app/devops/) build scripts):

| Target | Purpose |
| --- | --- |
| `Compile` / `CompileAndroid` / `CompileWindows` | Build the app (debug) |
| `CompileTests` | Build the unit-test project only (fastest, no MAUI workloads needed) |
| `CompileE2E` | Build Windows e2e app **and** the legacy (`UseHomeNavigation=false`) rollback binary |
| `CompileMobileE2E` | Build a complete Debug app for the mobile e2e emulator/simulator (points the API at an unreachable loopback to exercise offline startup; always `DisableAnalytics` + `FirebaseEmulator`) |
| `Test` / `TestUnit` / `TestIntegration` | xUnit suites; integration tests need the API at `http://127.0.0.1:3003` (`[Trait("Category", "Integration")]`) |
| `TestE2E` | Windows (Appium/WinAppDriver) end-to-end suite |
| `TestMobileE2E` / `ListMobileE2E` | Android/iOS mobile e2e pilot suites |
| `TestDeviceAndroid` / `CompileDeviceTests` | On-device test app |
| `CoverageUnit` / `CoverageIntegration` / `CoverageE2EWindows` / `CoverageMobileE2E` / `CoverageMerge` / `CoverageAll` | Coverage pipelines |
| `Package` / `PackageWindowsExtensionPacks` / `PackageAndroidSymbols` / `VerifyAndroidSymbols` | Release packaging |
| `PrepareAndroidRecitation` / `PrepareIosRecitation` / `PrepareWindowsRecitation` | Generate/bundle recitation assets for local builds |
| `Version` / `BumpVersion` | Version stamping |
| `Dev` / `RunWindows` / `RunAndroid` / `RunIos` / `RunMac` | Run locally (Run* prepare config first) |
| `ResetAndroidData` | Clear emulator app data |
| `StartApi` / `PrepareApiConfig` | Local API for development |
| `DeployGooglePlay` / `SyncGooglePlayListing` / `DeployMsStore` | Store deployment |

See [testing.md](testing.md) for the test-suite inventory and spec mapping.

## Acceptance criteria

- AC-1: The shipped package identity per platform matches §1 exactly, and a
  store update installs over the MAUI build in place.
- AC-2: `versionCode`/`CFBundleVersion` of every release strictly increases
  and follows the §2 formula.
- AC-3: A clean Debug build starts offline and reaches the reader/home using
  only bundled assets (no network) — validated by the mobile-e2e harness,
  which deliberately points the API at an unreachable loopback.
- AC-4: Release Android artifacts pass the R8 metadata verification (both
  bundle metadata entries present) — or, in a native rewrite, the store's
  optimization/obbfuscation quality gate is satisfied by the native toolchain.
- AC-5: No production artifact contains the Firebase-emulator redirect, e2e
  instrumentation markers, or disabled-analytics pins beyond what §4 allows.
- AC-6: Store privacy answers remain consistent with the analytics/push/sync
  behavior specified in the linked specs.

## Test mapping

- `app/devops.Tests` — build/packaging validation (R8 metadata, API signing
  key packaging, Windows extension-pack packaging, store listing validation:
  `StoreListingTests`, `GooglePlayDeployTests`, `MsStore*Tests`,
  `ApiSigningKeyPackagingTests`, `WindowsExtensionPackTests`).
- Mobile-e2e offline posture: `app/BibleOnSite.Tests.MobileE2E` startup
  scenarios (API pinned to unreachable loopback).
- CI build gates: `.github/workflows/` app lanes at the pinned commit.

## Gaps

- The CD workflow internals (signing secrets, Xcode provisioning, MS Store
  submission pipeline) are repository automation rather than app behavior;
  they are cited but not transcribed. A reimplementation needs its own
  signing pipeline regardless.
- Exact screenshot/store-copy content is in `app/store-listing/`; it is
  marketing content, not behavior, and is not versioned here.
- MacCatalyst: see §8.
