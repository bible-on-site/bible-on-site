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

This is strong local writer evidence, not a completed in-place production
upgrade proof. The debug harness reproduces upgrade-preserved bytes in a
different debug identity because the scaffold must not use production
`com.tanah.daily929` before owner approval. A final same-identity/signature
upgrade proof, Firebase continuity decision, cloud convergence, asset-pack
reuse, and production cutover remain explicitly gated by
[android-rewrite.md](android-rewrite.md).
