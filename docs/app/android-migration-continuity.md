# Android migration continuity contract

This document records the current local-storage wire contract and debug upgrade
harness for the native Android rewrite. It covers the first read-only migration
slice only: reading-position integers, bookmark ids, bookmark names, and the
supporting MAUI preference encodings. Firebase anonymous-auth continuity,
Firestore convergence, asset-pack reuse, notification migration, production
signing, and the owner-gated production application id remain separate Phase 2
or cutover work.

## Production storage locations

The production MAUI application id is `com.tanah.daily929`
(`app/BibleOnSite/BibleOnSite.csproj`). Production initializes
`Preferences.Default` through `MauiPreferencesStorage`
(`app/BibleOnSite/Services/IPreferencesStorage.cs`) and passes
`Path.Join(FileSystem.AppDataDirectory, "bookmarked-perek-names.json")` as the
bookmark-names path (`app/BibleOnSite/MauiProgram.cs`).

MAUI Essentials 11.0.20 uses Android `SharedPreferences` for that API. With no
shared name it chooses `PreferenceManager.GetDefaultSharedPreferences`, while a
shared name selects `context.GetSharedPreferences(sharedName, MODE_PRIVATE)`;
see the pinned upstream implementation
[`Preferences.android.cs`](https://github.com/dotnet/maui/blob/11.0.20/src/Essentials/src/Preferences/Preferences.android.cs#L164-L174).
The migration-critical MAUI files on a user-0 Android installation are therefore:

| State | Path inside the production package sandbox |
| --- | --- |
| MAUI default preferences | `shared_prefs/com.tanah.daily929_preferences.xml` |
| File-backed bookmark names | `files/bookmarked-perek-names.json` |

The absolute user-0 form is `/data/user/0/com.tanah.daily929/...` (with the
conventional `/data/data/com.tanah.daily929` alias on ordinary single-user
devices). A real installed MAUI artifact also had SDK-owned stores such as
`com.google.firebase.messaging.xml`, `com.google.android.gms.measurement.prefs.xml`,
and a Firebase heartbeat file in `shared_prefs`. Those are not MAUI Essentials
default-preference files and are outside this local reading slice.

## MAUI preference XML byte contract

The golden fixtures in `app-android/app/src/test/resources/migration/` preserve
bytes captured from the real Android writer. The significant frame is:

- XML prolog exactly `<?xml version='1.0' encoding='utf-8' standalone='yes' ?>`;
- LF line endings, four-space entry indentation, and a final newline after
  `</map>`;
- primitive entries such as `<int name="perekToLoad" value="1" />` and
  `<boolean name="qriynotEnabled" value="false" />` self-close with a space;
- empty strings use an open/close pair (`<string name="..."></string>`), not a
  self-closing element;
- Hebrew is literal UTF-8 in XML strings, while XML-sensitive characters are
  entity-encoded (`&quot;`, `&amp;`, `&lt;`);
- entry order is Android `SharedPreferences` map order and is not semantic.

MAUI Essentials writes strings, integers, booleans, longs, and floats with the
matching Android XML element types. A .NET `double` is a `<string>` produced by
`Convert.ToString(value, CultureInfo.InvariantCulture)`, not an XML `<double>`
entry; see upstream
[`Set<T>`](https://github.com/dotnet/maui/blob/11.0.20/src/Essentials/src/Preferences/Preferences.android.cs#L48-L94).
The public MAUI supported-type surface also includes `DateTime` as a long and
`DateTimeOffset` as a string, but no production migration key uses either type.
It does not write string sets; see upstream
[`SupportedTypes`](https://github.com/dotnet/maui/blob/11.0.20/src/Essentials/src/Preferences/Preferences.shared.cs#L279-L298).
The native decoder still accepts a `<set>` defensively because that is an Android
XML shape, not because production MAUI can write one through this API.

Captured double spellings pinned by `maui-double-wire-probe.xml`:

| .NET input | Stored string |
| --- | --- |
| `1.0` | `1` |
| `0.65` | `0.65` |
| `1e-7` | `1E-07` |
| `1e20` | `1E+20` |
| `double.NaN` | `NaN` |
| positive infinity | `Infinity` |
| negative infinity | `-Infinity` |

MAUI reads doubles with invariant `double.TryParse` using
`NumberStyles.Number | NumberStyles.AllowExponent`; a missing or blank value
returns the caller default, while an unparsable nonblank value follows MAUI's
`double.MinValue` fallback. The exact maximum spelling is specially preserved by
upstream. See
[`Get<T>`](https://github.com/dotnet/maui/blob/11.0.20/src/Essentials/src/Preferences/Preferences.android.cs#L121-L137).
The Kotlin reader mirrors ordinary exponent/grouping forms, nonfinite values,
and trailing-sign forms such as `1.5-` rather than treating every noncanonical
string as valid or reset-worthy.

## Bookmark JSON contract

`PreferencesService` sorts bookmark ids and name keys before serialization
(`app/BibleOnSite/Services/PreferencesService.cs`). The current file-backed shape
keeps the preference value `bookmarkedPerekNames` as the small valid marker
`{}` and writes the aggregate to `bookmarked-perek-names.json`. The writer uses
`File.WriteAllText` to a `.tmp` sibling and then an overwriting `File.Move`; a
successful write leaves no `.tmp` file.

`System.Text.Json` writes the aggregate as compact one-line UTF-8 with no BOM,
no whitespace, and no trailing newline. Non-ASCII characters and HTML/XML-sensitive
ASCII characters use uppercase `\u` escapes in the captured shape. For example,
the golden file stores the two display names in this escaped form:

```json
{"2":"\u05DE\u05D3\u05D5\u05E8\u05EA \u0026 \u0022quoted\u0022 \u003Ctag\u003E","42":"\u05D1\u05E8\u05D0\u05E9\u05D9\u05EA \u05D9 \u05D0"}
```

Storage precedence is part of migration safety:

- file exists and is valid: read names from the file and ignore the `{}` marker;
- file is absent and the preference value is a nonempty legacy aggregate: read
  that aggregate and mark it for file migration;
- file exists but is corrupt or unreadable: do not fall back to the legacy
  preference aggregate; only names are lost, never the bookmark ids;
- malformed ids/names JSON degrades the malformed part without throwing or
  rewriting the source files.

## Golden fixtures and host coverage

The shared fixtures are:

| Fixture | Shape |
| --- | --- |
| `maui-shared-preferences.current.xml` | 38-key representative state with the current `{}` names marker |
| `maui-shared-preferences.legacy.xml` | same state with the names aggregate in the legacy preference value |
| `bookmarked-perek-names.current.json` | exact compact escaped file-backed aggregate |
| `bookmarked-perek-names.corrupt.json` | corrupt existing-file shape |
| `maui-shared-preferences.malformed.xml` | malformed XML read-miss shape |
| `maui-double-wire-probe.xml` | exact double string spellings, including nonfinite values |

The all-zero `cloudSyncDeviceId` is deliberate fixture data, not a device or
cloud credential. No Firebase token, registration credential, API secret, or
production signing material appears in the fixtures.

Host tests in `LegacyMauiGoldenFixturesTest` and
`LegacyReadingStateMigrationGoldenTest` decode these files directly. They pin
the complete 38-key inventory, XML frame, escaped Hebrew/XML entities, typed
integers/booleans/longs, doubles-as-strings, compact JSON bytes, current and
legacy bookmark-name precedence, corrupt-file nonfallback, and malformed-XML
safe defaults.

## Debug upgrade harness

`app-android/tools/upgrade-harness.mjs` is the repeatable local seam. It:

1. builds the debug lane APK unless `--skip-build` is supplied;
2. selects the sole connected ADB device or the explicit `--serial` device;
3. installs and resets only `com.tanah.daily929.dev` with `pm clear`;
4. stages exact fixture bytes into that debug package's private sandbox using
   `run-as`, deliberately using the production legacy filename
   `com.tanah.daily929_preferences.xml` without changing the debug package id;
5. launches the debug-only migration probe through
   `com.tanah.daily929.dev.extra.RUN_LEGACY_MIGRATION_PROBE`;
6. waits for `files/debug-contract-shell/legacy-migration-probe-report.json`,
   parses the compact machine-readable report, and validates the complete
   expected state for the scenario.

Typical local invocations:

```bash
cd app-android
node tools/upgrade-harness.mjs --serial emulator-5554
node tools/upgrade-harness.mjs --serial emulator-5554 --skip-build --scenario legacy-preference-names
```

Scenarios:

| Scenario | Proof |
| --- | --- |
| `current-file-backed` | file-backed names win over the `{}` marker and no file migration is needed |
| `legacy-preference-names` | absent file plus legacy aggregate preserves names and marks file migration |
| `corrupt-bookmark-names` | an existing corrupt file never falls back to the legacy aggregate |
| `malformed-preferences` | malformed XML produces safe read-miss defaults without a write |

The harness is intentionally destructive only to the debug package sandbox: it
clears `com.tanah.daily929.dev` on every scenario so runs are repeatable. It
never installs, clears, or modifies production `com.tanah.daily929`. The probe
and its report writer exist only in `src/debug`; internal and production-shaped
lanes do not contain them. The migration reader itself remains read-only.

### Upgrade-tier scenarios: the genuine in-place upgrade path

Beyond fixture staging, the harness drives the real upgrade mechanics end to
end with two artifacts that share one application id and one signing identity,
which is what Android keys sandbox preservation on:

- the **donor**: the MAUI app built from release tag `app-v5.1.95` with the
  harness application id `com.tanah.daily929.dev.upgrade` substituted — no
  source edits, msbuild properties only:

  ```bash
  git worktree add bos-wt/donor-5.1.95 app-v5.1.95
  cd bos-wt/donor-5.1.95/app/BibleOnSite
  # remove the AssetPacks directory first: the decompress target needs devops
  # node_modules that a bare tag checkout does not carry, and the content
  # databases are already present in Resources/Raw. Also rewrite the single
  # google-services.json client_info package_name to
  # com.tanah.daily929.dev.upgrade first, keeping the production
  # mobilesdk_app_id: the Xamarin GooglePlayServices build target only bakes
  # Firebase options for a matching package name, so without the
  # substitution the donor FirebaseApp never initializes and anonymous
  # sign-in is impossible. The backend accepts the registration because the
  # project API key is not Android-restricted, which the harness proves end
  # to end on every continuity run.
  dotnet build BibleOnSite.csproj -f net11.0-android \
    -p:ApplicationId=com.tanah.daily929.dev.upgrade \
    -p:EmbedAssembliesIntoApk=true \
    -p:DisableAnalytics=false -p:DisablePush=false \
    -p:AndroidKeyStore=true \
    -p:AndroidSigningKeyStore="$USERPROFILE/.android/debug.keystore" \
    -p:AndroidSigningStorePass=android \
    -p:AndroidSigningKeyAlias=androiddebugkey \
    -p:AndroidSigningKeyPass=android
  ```

  The flags matter, in order: the harness namespace matches the native target;
  `EmbedAssembliesIntoApk` defeats Debug fast-deployment (a bare `dotnet build`
  APK otherwise crashes on launch with `System.Private.CoreLib.dll` missing);
  `DisableAnalytics=false`/`DisablePush=false` re-enable the production Firebase
  behavior that Debug builds strip by default (anonymous auth, sync, push) — the
  csproj documents exactly these escape hatches; the signing properties converge
  the donor onto the standard Android debug keystore because .NET Android signs
  with its own `%LOCALAPPDATA%\Xamarin\Mono for Android\debug.keystore` by
  default, which is a *different* key than the Gradle debug keystore and would
  fail every in-place install with `INSTALL_FAILED_UPDATE_INCOMPATIBLE`.
- the **target**: the native debug lane built with `-PupgradeHarness` (shifts
  the application id into the same harness namespace) and
  `-PupgradeHarnessVersionCode=50100096`, because Android refuses in-place
  upgrades whose `versionCode` is not strictly higher than the donor's
  production-formula `50100095`. The harness passes both properties itself.

Upgrade-tier scenario rows (`--donor-apk` pointing at the donor artifact):

| Scenario | Proof |
| --- | --- |
| `upgrade-continuity` | the headline row: the real donor signs in anonymously against the live Firebase backend; golden preferences/bookmarks are seeded with forensic-grade writers at the production paths; the target replaces the donor with `adb install -r` — never an uninstall — and the probe reports the same uid restored by `FirebaseAuth.currentUser`, the same fid in `PersistedInstallation`, a successful server-sourced `users/{uid}` read through the production security rules (cache can never satisfy the assertion), and the full migration state intact |
| `upgrade-never-signed-in` | negative row: a never-launched donor upgrades to a target that reports clean absence — no fabricated identity |
| `upgrade-encrypted-store` | encrypted-era negative row: an `ENCRYPTED:`-prefixed auth value staged at the exact contract path classifies as `encrypted` on device without plaintext migration access |
| `upgrade-content-references` | downloaded-content headline row: the donor sandbox carries release-pin-verified payloads at the exact MAUI contract paths — the notes database (106 MiB), the staged prebuilt search index (89 MiB), and recitation playback files extracted host-side from three sefer packs per the app's hash-verified extraction contract — and the content probe in the upgraded target reports every payload bit-identical to the `asset-packs.json` release pins with all references resolving (metadata schema v2, generation timestamp, perush-catalog snapshot, `v4:{timestamp}:n2` search-index fingerprint pairing) |
| `upgrade-content-removed-marker` | removal-intent row: the donor carries the notes-pack `.removed` tombstone and no database plus one kept sefer of recitation; post-upgrade the tombstone survives and the database stays absent — a deliberately deleted hundred-MB pack cannot silently resurrect — while kept recitation references still resolve |

The content rows seed through a binary-safe path: payloads ride `adb push` to
`/data/local/tmp` staging, copy into the donor sandbox through `run-as`, and
verify on device with `sha256sum` — piping binary through `adb shell` stdin
truncates at the first `0x1A` byte under the Windows host adb binary. Payload
provenance, the extraction replication rationale (Android PAD has no HTTPS
fallback, so a sideloaded donor can never download), and the full forensic
storage map are in
[android-content-continuity.md](android-content-continuity.md). The content
probe rides the same debug-only shell as the migration probe through
`com.tanah.daily929.dev.extra.RUN_CONTENT_REFERENCES_PROBE` and writes
`files/debug-contract-shell/content-references-probe-report.json`; seeded
payloads cache host-side under `app-android/build/content-payload-cache/` and
every cached file re-verifies against its release pin before use.

Typical invocation:

```bash
cd app-android
node tools/upgrade-harness.mjs --serial emulator-5554 \
  --donor-apk "path/to/com.tanah.daily929.dev.upgrade-Signed.apk"
```

`--scenario all` runs the fixture rows with a plain debug build first, then
rebuilds with the harness properties and runs the upgrade rows; either phase
can be selected individually by scenario name. One structural note: the harness
namespace replaces the donor with the target in place, so after an upgrade row
the on-device `com.tanah.daily929.dev.upgrade` is the native artifact — the
next row uninstalls it first, which is safe precisely because each row installs
its own donor fresh.

Artifact verification and reuse semantics:

- before any install, the harness reads every artifact's declared package id
  and versionCode off the APK itself with `aapt` (newest Android SDK
  build-tools first, PATH fallback): the fixture target must declare
  `com.tanah.daily929.dev`; both upgrade-tier artifacts must declare the
  harness namespace, the donor must carry the release-tag versionCode
  `50100095`, and the target must strictly out-version the donor. A donor
  built without the namespace substitution would install as a separate app
  whose fresh sandbox still satisfies every absence assertion — the preflight
  exists precisely so that misconfiguration fails loudly instead of passing
  vacuously;
- `--skip-build` reuses the one APK output path, so it is valid for a single
  phase only. A cross-phase selection (`--scenario all`, or fixture plus
  upgrade scenario names) combined with `--skip-build` is rejected before
  anything touches the device, because no single file can carry both package
  identities;
- probe deadlines are one shared structure rather than independent timeouts:
  the harness passes the end-to-end SDK seam budget to the device as an
  intent extra and waits that budget plus a measured launch/write margin —
  see [android-firebase-continuity.md](android-firebase-continuity.md) §7.

The donor artifact is reproducible from scratch with the build invocation in
the donor section above; the keeper of a prebuilt donor worktree should treat
it as a build cache, not as evidence — the harness re-verifies identity and
version off the artifact itself on every run.

## Fixture provenance and limits

The strongest locally available artifact evidence was a real installed MAUI
Android artifact with package `com.tanah.daily929`, version `5.1.84`, and
`versionCode` `50100084` on the local emulator. Its live default preferences
file confirmed the production filename and XML frame. The published
`app-v5.1.95` release asset `com.tanah.daily929-Signed.aab` independently
confirms the shipping production identity: its binary manifest carries package
`com.tanah.daily929`, `versionCode` `50100095`, `versionName` `5.1.95`,
`minSdkVersion` 24, and `targetSdkVersion` 37, with no `debuggable` attribute.
The production build is therefore non-debuggable, so even an on-device copy of
its private storage cannot be read through `run-as`; the bundle is also not an
installable APK, and converting one would require re-signing that cannot
represent production signing continuity. No safe public release-APK download
exists. The controlled full-key byte fixtures were therefore produced on the
same emulator by a minimal local probe using the production application id and
the same MAUI Essentials 11.0.20 implementation line, then extracted through
binary-safe `adb exec-out`. The probe APK, emulator logs, release bundle copy,
and captured run output are not repository content; only the small deterministic
test fixtures are source-controlled inputs.

This is strong local writer evidence, and the upgrade-tier harness rows extend
it into a completed in-place upgrade proof at the harness identity: the real
release-tag MAUI artifact is replaced in place by the native target, and the
migration reads plus the Firebase uid/fid continuity are asserted on device.
What remains gated by [android-rewrite.md](android-rewrite.md) is the
production-identity transfer of that proof: production signing chain,
production application id, cloud convergence of the sync implementation itself
(not yet built), asset-pack reuse, and production cutover — see
[android-firebase-continuity.md](android-firebase-continuity.md) §7–§8 for the
exact residual checklist.
