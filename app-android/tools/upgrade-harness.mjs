#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { access, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const toolsDirectory = path.dirname(fileURLToPath(import.meta.url));
const androidRoot = path.resolve(toolsDirectory, "..");
const fixtureRoot = path.join(androidRoot, "app", "src", "test", "resources", "migration");
const apkPath = path.join(androidRoot, "app", "build", "outputs", "apk", "debug", "app-debug.apk");
const debugPackage = "com.tanah.daily929.dev";
const probeExtra = "com.tanah.daily929.dev.extra.RUN_LEGACY_MIGRATION_PROBE";
const preferencesRemotePath = "shared_prefs/com.tanah.daily929_preferences.xml";
const bookmarkNamesRemotePath = "files/bookmarked-perek-names.json";
const reportRemotePath = "files/debug-contract-shell/legacy-migration-probe-report.json";
const probeWaitMs = 15_000;
const probePollMs = 100;

// Upgrade-tier constants: the MAUI donor artifact and the native target share
// one application id and signing identity so the genuine in-place upgrade path
// (install -r, never uninstall/reinstall) is exercisable end to end.
const upgradePackage = "com.tanah.daily929.dev.upgrade";
// The live default-preferences file inside the harness sandbox. At the
// production identity donor and target share exactly one such file; the
// harness namespace shifts that file's name the same way it shifts the
// signing identity, so seeding it with the identical golden bytes models the
// structural continuity path faithfully rather than inventing a second store.
const upgradeLivePreferencesRemotePath = `shared_prefs/${upgradePackage}_preferences.xml`;
const continuityProbeExtra = "com.tanah.daily929.dev.extra.RUN_FIREBASE_CONTINUITY_PROBE";
const continuityReportRemotePath = "files/debug-contract-shell/firebase-continuity-probe-report.json";
const firebaseAppName = "[DEFAULT]";
const productionMobileSdkAppId = "1:264471534749:android:da523d4d03a6201a";
// FirebasePersistenceContract.persistenceKey: base64url-no-padding of the app
// name and the mobilesdk app id, joined by '+'. Node's base64url encoding is
// exactly the URL-safe no-padding alphabet the contract pins.
const persistenceKey =
	`${Buffer.from(firebaseAppName).toString("base64url")}+${Buffer.from(productionMobileSdkAppId).toString("base64url")}`;
const authStoreRemotePath = `shared_prefs/com.google.firebase.auth.api.Store.${persistenceKey}.xml`;
const installationRemotePath = `files/PersistedInstallation.${persistenceKey}.json`;
const donorSignInWaitMs = 120_000;
const donorSignInPollMs = 1_000;
// The donor artifact is built from release tag app-v5.1.95, whose production
// formula (major*10^7 + minor*10^5 + patch) yields versionCode 50100095.
// Android refuses an in-place upgrade unless the target is strictly higher.
const expectedDonorVersionCode = 50_100_095;
const upgradeTargetVersionCode = expectedDonorVersionCode + 1;
// Shared deadline structure with the device probe: the seam budget covers every
// SDK read the probe performs end to end and is passed to the device as an
// intent extra, so host and probe bound the same work instead of drifting apart.
// Sizing is measured, not arbitrary: the full-matrix critical path from launch
// to report lands at ~6 seconds on the harness emulator with both network reads
// inside the seam, so 12 seconds is a 2x headroom over the measured path.
const continuitySeamBudgetMs = 12_000;
const continuitySeamBudgetExtra = "com.tanah.daily929.dev.extra.FIREBASE_CONTINUITY_SEAM_BUDGET_MS";
// The host margin covers everything outside the seam: process launch, activity
// creation, the probe's pre-upgrade file reads, the atomic report write, and
// collection latency — measured at 1-2 seconds of the ~6 second critical path.
// Seam budget plus margin reproduces the harness's original 15-second polling
// deadline exactly: the regression bound is preserved, and a report inside the
// probe's own worst case can never die to host-side impatience.
const continuityReportMarginMs = 3_000;
const continuityReportWaitMs = continuitySeamBudgetMs + continuityReportMarginMs;

// Downloaded-content continuity constants. The reference mechanism for MAUI's
// downloaded packs is content-addressed file existence inside the app sandbox —
// never delivery bookkeeping — so the continuity proof seeds the exact bytes a
// production install would carry and asserts bit-identity plus contract
// resolution after the in-place upgrade.
const contentProbeExtra = "com.tanah.daily929.dev.extra.RUN_CONTENT_REFERENCES_PROBE";
const contentReportRemotePath = "files/debug-contract-shell/content-references-probe-report.json";
const recitationRemoteDirectory = "files/extensions/recitation";
const notesDatabaseRemotePath = "files/sefaria-dump-5784-sivan-4.perushim_notes.sqlite";
const notesIndexRemotePath = "files/sefaria-dump-5784-sivan-4.hebrew_search.sqlite";
const notesRemovedMarkerRemotePath = `${notesDatabaseRemotePath}.removed`;
// Payload provenance: every seeded byte is release-published content of the
// donor's own release tag, pinned by the SHA-256 the release's asset-packs.json
// manifest carries. The hashes are immutable release content — a mismatch means
// the cache or the release itself was tampered with, never a harness update.
const payloadReleaseBaseUrl = "https://github.com/bible-on-site/bible-on-site/releases/download/app-v5.1.95";
const payloadCacheDirectory = path.join(androidRoot, "build", "content-payload-cache");
const notesDatabasePayload = Object.freeze({
	fileName: "sefaria-dump-5784-sivan-4.perushim_notes.sqlite",
	sha256: "a5740b1320981d50288f0ad62a24d89f9d1f9a6a7c67810a1414a5de61c9defb",
	bytes: 111_149_056,
});
const notesIndexPayload = Object.freeze({
	fileName: "sefaria-dump-5784-sivan-4.hebrew_search.sqlite",
	sha256: "3c19dbf24181ec0a59b29c09523277442f3561d748a37b76931e7d6086022874",
	bytes: 93_368_320,
});
// Three small sefer packs approximate the common partial-install state without
// gigabytes of fixture traffic: the recitation contract treats every sefer
// independently, so coverage of the extraction/seeding path is complete.
const recitationZipPayloads = Object.freeze({
	"recitation-16.zip": Object.freeze({
		sha256: "6752fc8d0c144c22841051fd1097e0ee5c519e631d3b256bec9bfbaabe08915d",
		bytes: 691_579,
	}),
	"recitation-22.zip": Object.freeze({
		sha256: "40dd0256be1cac2465b8ab45333fe7de93c311e2b9f3439fa7823ed33352b500",
		bytes: 1_385_446,
	}),
	"recitation-25.zip": Object.freeze({
		sha256: "3dcc4681fa48b8cc5c98a78e22a7043c22b34620d736d804e057d7b967173ace",
		bytes: 158_672,
	}),
});
// Metadata contract pins of the real notes payload, read off the release bytes
// with sqlite3: the generation timestamp the search index fingerprints against
// (the index carries exactly `v4:{timestamp}:n2` — MAUI FingerprintAsync renders
// the v4 scheme with SearchText.NormalizationVersion 2), and the perush-catalog
// snapshot size the pack was generated with.
const expectedNotesBuildTimestamp = 1_797_816_147;
const expectedNotesSearchFingerprint = `v4:${expectedNotesBuildTimestamp}:n2`;
const expectedPerushCatalogEntries = 111;

const expectedBookmarkNames = Object.freeze({
	2: "מדורת & \"quoted\" <tag>",
	42: "בראשית י א",
});

// The durable-state dimensions durable-state#AC-1 pins, expected off the
// golden fixture bytes as the native typed surface normalizes them. Every
// dimension carries at least one non-default value so the adoption evidence
// can never be satisfied by an untouched store: fontFactor 1.25 (font sizes),
// divineNameMaskingEnabled false plus the אלהים custom text (masking customs),
// and the full recitation channel (audio settings).
export const expectedAdoptedPreferences = Object.freeze({
	fontFactor: 1.25,
	pasukFontPercent: 100,
	perushFontPercent: 112.5,
	articleFontPercent: 87.5,
	readingLetterSpacing: 0.65,
	divineNameMaskingEnabled: false,
	divineNameMaskElohim: "hyphen",
	divineNameMaskElohimCustom: "א&<",
	divineNameMaskYhwh: "heh",
	divineNameMaskYhwhCustom: "",
	divineNameMaskEl: "hyphen",
	divineNameMaskShaddai: "asis",
	divineNameMaskShaddaiCustom: "",
	recitationSpeed: 1.5,
	recitationVolume: 0.75,
	lessonsVolume: 0.5,
	effectsVolume: 0.25,
	recitationVersePauseMs: 250,
	recitationAutoScroll: false,
});

const scenarios = Object.freeze({
	"current-file-backed": Object.freeze({
		preferencesFixture: "maui-shared-preferences.current.xml",
		bookmarkNamesFixture: "bookmarked-perek-names.current.json",
		expectedState: Object.freeze({
			perekToLoad: 1,
			lastLearntPerek: 42,
			bookmarkedPerakim: [2, 42],
			bookmarkedPerekNames: expectedBookmarkNames,
			bookmarkNamesRequireFileMigration: false,
		}),
	}),
	"legacy-preference-names": Object.freeze({
		preferencesFixture: "maui-shared-preferences.legacy.xml",
		bookmarkNamesFixture: null,
		expectedState: Object.freeze({
			perekToLoad: 1,
			lastLearntPerek: 42,
			bookmarkedPerakim: [2, 42],
			bookmarkedPerekNames: expectedBookmarkNames,
			bookmarkNamesRequireFileMigration: true,
		}),
	}),
	"corrupt-bookmark-names": Object.freeze({
		preferencesFixture: "maui-shared-preferences.legacy.xml",
		bookmarkNamesFixture: "bookmarked-perek-names.corrupt.json",
		expectedState: Object.freeze({
			perekToLoad: 1,
			lastLearntPerek: 42,
			bookmarkedPerakim: [2, 42],
			bookmarkedPerekNames: {},
			bookmarkNamesRequireFileMigration: false,
		}),
	}),
	"malformed-preferences": Object.freeze({
		preferencesFixture: "maui-shared-preferences.malformed.xml",
		bookmarkNamesFixture: null,
		expectedState: Object.freeze({
			perekToLoad: 0,
			lastLearntPerek: null,
			bookmarkedPerakim: [],
			bookmarkedPerekNames: {},
			bookmarkNamesRequireFileMigration: false,
		}),
	}),
});

const upgradeTierScenarios = Object.freeze([
	"upgrade-continuity",
	"upgrade-never-signed-in",
	"upgrade-encrypted-store",
	"upgrade-content-references",
	"upgrade-content-removed-marker",
]);

function usage() {
	return `Usage: node tools/upgrade-harness.mjs [--scenario all|${Object.keys(scenarios).join("|")}|${upgradeTierScenarios.join("|")}] [--serial SERIAL] [--skip-build] [--donor-apk PATH]

Stages the golden MAUI files into the debug lane's private storage, launches the
debug-only read-only migration probe, and validates its machine-readable report.
Only ${debugPackage} is installed, cleared, or modified by the fixture scenarios.

The upgrade-tier scenarios exercise the genuine in-place upgrade path: a real
MAUI donor artifact built from the release tag is installed, exercised, and then
replaced in place (install -r) by the native target — never uninstalled. Those
scenarios require --donor-apk pointing at the donor artifact and only touch
${upgradePackage}.

--skip-build reuses the one APK output path for a single phase only: the fixture
phase needs the plain debug package while the upgrade phase needs the harness
namespace, so combining --skip-build with a cross-phase selection (including
--scenario all) is rejected before anything touches the device.`;
}

function parseArguments(argv) {
	const options = { scenario: "all", serial: null, skipBuild: false, donorApk: null, help: false };
	for (let index = 0; index < argv.length; index += 1) {
		const argument = argv[index];
		if (argument === "--help" || argument === "-h") {
			options.help = true;
		} else if (argument === "--scenario") {
			index += 1;
			if (index >= argv.length) throw new Error("--scenario requires a value");
			options.scenario = argv[index];
		} else if (argument === "--serial") {
			index += 1;
			if (index >= argv.length) throw new Error("--serial requires a value");
			options.serial = argv[index];
		} else if (argument === "--donor-apk") {
			index += 1;
			if (index >= argv.length) throw new Error("--donor-apk requires a value");
			options.donorApk = argv[index];
		} else if (argument === "--skip-build") {
			options.skipBuild = true;
		} else {
			throw new Error(`Unknown argument: ${argument}\n${usage()}`);
		}
	}
	const validScenarios = [...Object.keys(scenarios), ...upgradeTierScenarios];
	if (options.scenario !== "all" && !validScenarios.includes(options.scenario)) {
		throw new Error(`Unknown scenario: ${options.scenario}\n${usage()}`);
	}
	return options;
}

function runProcess(command, args, options = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, {
			cwd: options.cwd,
			stdio: ["pipe", "pipe", "pipe"],
		});
		const stdout = [];
		const stderr = [];
		child.stdout.on("data", (chunk) => stdout.push(chunk));
		child.stderr.on("data", (chunk) => stderr.push(chunk));
		child.on("error", reject);
		child.on("close", (code) => {
			const result = {
				code: code ?? 1,
				stdout: Buffer.concat(stdout),
				stderr: Buffer.concat(stderr),
			};
			if (code === 0 || options.allowFailure) {
				resolve(result);
			} else {
				const output = Buffer.concat([result.stdout, result.stderr]).toString("utf8").trim();
				reject(new Error(`${command} ${args.join(" ")} failed with exit ${code}\n${output.slice(-4000)}`));
			}
		});
		if (options.input) child.stdin.write(options.input);
		child.stdin.end();
	});
}

function adb(args, options = {}) {
	return runProcess("adb", args, options);
}

function adbOnDevice(serial, args, options = {}) {
	return adb(["-s", serial, ...args], options);
}

async function connectedDevices() {
	const result = await adb(["devices"]);
	return result.stdout
		.toString("utf8")
		.split(/\r?\n/)
		.filter((line) => line.endsWith("\tdevice"))
		.map((line) => line.split("\t")[0]);
}

async function selectDevice(requestedSerial) {
	const devices = await connectedDevices();
	if (requestedSerial) {
		if (!devices.includes(requestedSerial)) {
			throw new Error(`ADB device ${requestedSerial} is not connected. Connected: ${devices.join(", ") || "none"}`);
		}
		return requestedSerial;
	}
	if (devices.length !== 1) {
		throw new Error(`Expected exactly one connected ADB device; found ${devices.length}. Pass --serial.`);
	}
	return devices[0];
}

/**
 * Refuses multi-user devices whose foreground user is not the primary user.
 * `pm clear`, `run-as`, and the report poll all operate on user 0, while
 * `am start` launches in the foreground user — with a secondary user active
 * the harness would wipe primary-profile data and never see the probe report.
 */
async function assertPrimaryForegroundUser(serial) {
	const result = await adbOnDevice(serial, ["shell", "am", "get-current-user"]);
	const foregroundUser = result.stdout.toString("utf8").trim();
	if (foregroundUser !== "0") {
		throw new Error(
			`The upgrade harness clears, stages, and polls only the primary Android user (user 0), ` +
				`but the foreground user on ${serial} is "${foregroundUser}". ` +
				`Switch the device foreground back to the primary user before running the harness.`,
		);
	}
}

/**
 * Resolves the java executable with the same precedence the checked-in wrapper
 * scripts implement: JAVA_HOME first — a set-but-broken JAVA_HOME is a hard
 * error rather than silent confusion — then the PATH.
 */
async function resolveJavaExecutable() {
	const javaHome = process.env.JAVA_HOME?.replace(/^"+|"+$/g, "");
	if (!javaHome) return "java";
	// Anchor a relative JAVA_HOME at the build working directory: the java
	// spawn runs with cwd androidRoot, so resolving against anything else
	// (or leaving the path relative) would point at the wrong installation.
	// An absolute JAVA_HOME is unaffected — path.resolve discards the anchor.
	const executable = path.resolve(androidRoot, javaHome, "bin", process.platform === "win32" ? "java.exe" : "java");
	try {
		await access(executable, process.platform === "win32" ? fsConstants.F_OK : fsConstants.X_OK);
	} catch {
		throw new Error(
			`JAVA_HOME is set to an invalid directory: ${javaHome}\n` +
				"Please set the JAVA_HOME variable in your environment to match the location of your Java installation.",
		);
	}
	return executable;
}

async function buildDebugApk({ upgradeHarness = false } = {}) {
	console.log(`Building the debug lane APK${upgradeHarness ? " (upgrade-harness namespace)" : ""}`);
	// No shell anywhere: the wrapper scripts only resolve java and exec it with
	// constant arguments, so the harness replicates exactly that (verified
	// against gradlew/gradlew.bat — same JVM options, appname marker, and
	// wrapper jar). This also preserves the repository's JAVA_HOME selection,
	// the original review finding. JAVA_OPTS/GRADLE_OPTS are deliberately not
	// passed through: they are shell-tokenized strings and re-parsing them
	// would reintroduce the tokenization hazard this structure removes.
	const javaExecutable = await resolveJavaExecutable();
	await runProcess(
		javaExecutable,
		[
			"-Xmx64m",
			"-Xms64m",
			"-Dorg.gradle.appname=gradlew",
			// `-jar` rather than `-classpath` + main class, and a relative
			// jar path rather than an absolute one: java splits classpath
			// entries at the platform separator — including the entry it
			// derives internally for `-jar` — so an absolute path containing
			// `;` (Windows) or `:` (POSIX) breaks the wrapper's class loading
			// no matter which shape is used (verified empirically: only the
			// relative form survives a separator in the checkout prefix).
			// The spawn pins cwd to androidRoot, so this constant relative
			// path never carries the checkout prefix at all. The jar manifest
			// carries Main-Class: org.gradle.wrapper.GradleWrapperMain, which
			// is how the checked-in wrapper scripts launch it too.
			"-jar",
			"gradle/wrapper/gradle-wrapper.jar",
			"--no-daemon",
			"assembleDebug",
			...(upgradeHarness ? ["-PupgradeHarness", `-PupgradeHarnessVersionCode=${upgradeTargetVersionCode}`] : []),
		],
		{ cwd: androidRoot },
	);
}

async function installCleanDebugApp(serial) {
	await access(apkPath);
	const install = await adbOnDevice(serial, ["install", "-r", "--no-incremental", apkPath]);
	const installOutput = install.stdout.toString("utf8") + install.stderr.toString("utf8");
	if (!installOutput.includes("Success")) {
		throw new Error(`Debug APK install did not succeed:\n${installOutput}`);
	}
	const clear = await adbOnDevice(serial, ["shell", "pm", "clear", debugPackage]);
	const clearOutput = clear.stdout.toString("utf8") + clear.stderr.toString("utf8");
	if (!clearOutput.includes("Success")) {
		throw new Error(`Debug package reset did not succeed:\n${clearOutput}`);
	}
}

function remoteShellCommand(packageName, command) {
	return `run-as ${packageName} sh -c '${command}'`;
}

async function writeRemoteFile(serial, packageName, remotePath, bytes) {
	const directory = path.posix.dirname(remotePath);
	const command = remoteShellCommand(packageName, `mkdir -p ${directory} && cat > ${remotePath}`);
	await adbOnDevice(serial, ["shell", command], { input: bytes });
	const staged = await readRemoteFile(serial, packageName, remotePath);
	if (!staged.equals(bytes)) {
		throw new Error(`Staged bytes differ for ${remotePath}: expected ${bytes.length}, read ${staged.length}`);
	}
}

async function readRemoteFile(serial, packageName, remotePath) {
	const result = await adbOnDevice(serial, ["exec-out", "run-as", packageName, "cat", remotePath]);
	return result.stdout;
}

async function removeRemoteFiles(serial, packageName, remotePaths) {
	await adbOnDevice(serial, ["shell", `run-as ${packageName} rm -f ${remotePaths.join(" ")}`]);
}

function sha256Hex(bytes) {
	return createHash("sha256").update(bytes).digest("hex");
}

let stagingCounter = 0;

/**
 * Writes a binary payload into the app sandbox through adb push staging plus a
 * run-as copy, then verifies the landed bytes with the device-side sha256sum
 * applet. Piping binary through `adb shell` stdin is not an option: the host
 * adb binary on Windows opens stdin in text mode and truncates at the first
 * 0x1A byte — observed empirically as a 481-byte stub of a 691 KB payload. The
 * push path is binary-safe, an order of magnitude faster, and the digest check
 * certifies the landed bytes end to end.
 */
async function writeRemotePayloadFile(serial, packageName, remotePath, localFilePath, expectedSha256) {
	const stagedRemotePath = `/data/local/tmp/harness-stage-${process.pid}-${stagingCounter++}`;
	await adbOnDevice(serial, ["push", localFilePath, stagedRemotePath]);
	const directory = path.posix.dirname(remotePath);
	const copyCommand =
		`run-as ${packageName} sh -c 'mkdir -p ${directory} && cat ${stagedRemotePath} > ${remotePath}'`;
	await adbOnDevice(serial, ["shell", copyCommand]);
	// Staging cleanup runs as shell: /data/local/tmp is shell-owned, so the
	// app identity can read the staged bytes but never delete them.
	await adbOnDevice(serial, ["shell", "rm", "-f", stagedRemotePath]);
	const verification = await adbOnDevice(serial, ["shell", `run-as ${packageName} sha256sum ${remotePath}`]);
	const deviceHash = verification.stdout.toString("utf8").trim().split(/\s+/)[0];
	if (deviceHash !== expectedSha256) {
		throw new Error(
			`Landed payload bytes differ for ${remotePath}: device sha256 ${deviceHash}, expected ${expectedSha256}`,
		);
	}
}

/**
 * Downloads one release payload into the host-side cache and verifies it
 * against the immutable release-manifest pin on every run — a cache hit is
 * re-verified rather than trusted, so a corrupted cache self-heals exactly
 * once and never seeds wrong bytes silently.
 */
async function ensurePayloadCached(payload) {
	await mkdir(payloadCacheDirectory, { recursive: true });
	const cachedPath = path.join(payloadCacheDirectory, payload.fileName);
	let bytes = null;
	try {
		bytes = await readFile(cachedPath);
	} catch {
		// A missing cache entry simply downloads below.
	}
	if (bytes === null || bytes.length !== payload.bytes || sha256Hex(bytes) !== payload.sha256) {
		console.log(`downloading release payload ${payload.fileName} (${(payload.bytes / 1_048_576).toFixed(1)} MiB)`);
		const response = await fetch(`${payloadReleaseBaseUrl}/${payload.fileName}`);
		if (!response.ok) {
			throw new Error(`Release payload download failed for ${payload.fileName}: HTTP ${response.status}`);
		}
		bytes = Buffer.from(await response.arrayBuffer());
		await writeFile(cachedPath, bytes);
	}
	if (bytes.length !== payload.bytes || sha256Hex(bytes) !== payload.sha256) {
		throw new Error(
			`Release payload ${payload.fileName} does not match the asset-packs.json pin ` +
				`(sha256 ${sha256Hex(bytes)}, ${bytes.length} bytes; expected ${payload.sha256}, ${payload.bytes} bytes) — ` +
				"the seeded bytes must be exactly what the donor's release published",
		);
	}
	return cachedPath;
}

/**
 * Minimal zip central-directory reader for the recitation pack extraction
 * replication. Handles stored and deflated entries; zip64 is unnecessary for
 * sub-512-MB packs. Correctness does not rest on this parser alone: downstream
 * every entry's bytes must hash to the digest its content-addressed name
 * encodes, so a mis-parse fails loudly instead of seeding wrong bytes.
 */
function extractZipEntries(zipBytes) {
	const endSignature = 0x06054b50;
	let endOffset = -1;
	const scanStart = Math.max(0, zipBytes.length - 22 - 65_535);
	for (let index = zipBytes.length - 22; index >= scanStart; index -= 1) {
		if (zipBytes.readUInt32LE(index) === endSignature) {
			endOffset = index;
			break;
		}
	}
	if (endOffset < 0) {
		throw new Error("zip end of central directory not found — not a zip archive");
	}
	const entryCount = zipBytes.readUInt16LE(endOffset + 10);
	let centralOffset = zipBytes.readUInt32LE(endOffset + 16);
	const entries = new Map();
	for (let index = 0; index < entryCount; index += 1) {
		if (zipBytes.readUInt32LE(centralOffset) !== 0x02014b50) {
			throw new Error(`zip central directory entry ${index} is malformed`);
		}
		const method = zipBytes.readUInt16LE(centralOffset + 10);
		const compressedSize = zipBytes.readUInt32LE(centralOffset + 20);
		const uncompressedSize = zipBytes.readUInt32LE(centralOffset + 24);
		const nameLength = zipBytes.readUInt16LE(centralOffset + 28);
		const extraLength = zipBytes.readUInt16LE(centralOffset + 30);
		const commentLength = zipBytes.readUInt16LE(centralOffset + 32);
		const localHeaderOffset = zipBytes.readUInt32LE(centralOffset + 42);
		const name = zipBytes.toString("utf8", centralOffset + 46, centralOffset + 46 + nameLength);
		if (zipBytes.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
			throw new Error(`zip local header for ${name} is malformed`);
		}
		const localNameLength = zipBytes.readUInt16LE(localHeaderOffset + 26);
		const localExtraLength = zipBytes.readUInt16LE(localHeaderOffset + 28);
		const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
		const compressed = zipBytes.subarray(dataStart, dataStart + compressedSize);
		let data;
		if (method === 0) {
			data = Buffer.from(compressed);
		} else if (method === 8) {
			data = zlib.inflateRawSync(compressed);
		} else {
			throw new Error(`zip entry ${name} uses unsupported compression method ${method}`);
		}
		if (data.length !== uncompressedSize) {
			throw new Error(`zip entry ${name} inflated to ${data.length}, expected ${uncompressedSize}`);
		}
		entries.set(name, data);
		centralOffset += 46 + nameLength + extraLength + commentLength;
	}
	return entries;
}

/**
 * Replicates the MAUI recitation extraction contract host-side: the zip bytes
 * are pin-verified release payloads, every entry must carry the
 * content-addressed playback shape, and the extracted bytes must hash to the
 * digest the entry name encodes — the per-file verification the app itself
 * performs before the atomic rename into the extension directory. Returns the
 * seeded entries for the post-upgrade bit-identity assertions.
 */
async function seedRecitationPacks(serial, zipFileNames) {
	const seeded = [];
	for (const zipFileName of zipFileNames) {
		const payload = Object.freeze({ fileName: zipFileName, ...recitationZipPayloads[zipFileName] });
		const zipPath = await ensurePayloadCached(payload);
		const entries = extractZipEntries(await readFile(zipPath));
		for (const [entryName, data] of entries) {
			const nameMatch = entryName.match(/^([0-9a-f]{64})\.(ogg|mp3)$/);
			if (!nameMatch) {
				throw new Error(`zip entry ${entryName} is not a content-addressed playback file`);
			}
			const digest = sha256Hex(data);
			if (digest !== nameMatch[1]) {
				throw new Error(
					`zip entry ${entryName} hashes to ${digest} — the extraction replication ` +
						"or the payload itself is broken; refusing to seed unverifiable content",
				);
			}
			// Entries land through the binary-safe push path: compressed audio
			// carries 0x1A bytes early in the stream, which is exactly what the
			// text-mode stdin pipe truncates at.
			const scratchPath = path.join(payloadCacheDirectory, `.entry-${entryName}`);
			await writeFile(scratchPath, data);
			try {
				await writeRemotePayloadFile(
					serial,
					upgradePackage,
					`${recitationRemoteDirectory}/${entryName}`,
					scratchPath,
					digest,
				);
			} finally {
				await rm(scratchPath, { force: true });
			}
			seeded.push(Object.freeze({ fileName: entryName, sha256: digest, sizeBytes: data.length }));
		}
	}
	return seeded;
}

/** Seeds the notes pack payload pair at the exact MAUI contract paths. */
async function seedNotesPack(serial) {
	const databasePath = await ensurePayloadCached(notesDatabasePayload);
	await writeRemotePayloadFile(serial, upgradePackage, notesDatabaseRemotePath, databasePath, notesDatabasePayload.sha256);
	const indexPath = await ensurePayloadCached(notesIndexPayload);
	await writeRemotePayloadFile(serial, upgradePackage, notesIndexRemotePath, indexPath, notesIndexPayload.sha256);
}

async function readContentReport(serial) {
	await waitForRemoteFile(serial, upgradePackage, contentReportRemotePath);
	const reportBytes = await readRemoteFile(serial, upgradePackage, contentReportRemotePath);
	return JSON.parse(reportBytes.toString("utf8"));
}

function validateContentReportBasics(report) {
	assert.equal(report.schemaVersion, 1, "content references report schema version");
	assert.equal(report.probe, "content-references", "content references report probe name");
	assert.equal(report.applicationId, upgradePackage, "content references report application id");
	assert.equal(report.status, "success", `content references probe status: ${report.error ?? "no error detail"}`);
}

/** Per-file bit-identity: the post-upgrade content hash must be the seeded byte hash. */
function assertSeededRecitationEntries(report, seeded) {
	assert.equal(
		report.recitation.entries.length,
		seeded.length,
		"every seeded playback file and nothing else is present post-upgrade",
	);
	for (const seed of seeded) {
		const entry = report.recitation.entries.find((candidate) => candidate.fileName === seed.fileName);
		assert.ok(entry, `seeded playback file ${seed.fileName} survives the upgrade`);
		assert.equal(entry.sha256, seed.sha256, `${seed.fileName} bytes are bit-identical across the upgrade`);
		assert.equal(entry.sizeBytes, seed.sizeBytes, `${seed.fileName} size survives`);
		assert.equal(entry.classification, "verified-playback", `${seed.fileName} resolves through the contract`);
		assert.equal(entry.oggVariant, true, `${seed.fileName} is the ogg playback variant`);
	}
	assert.equal(report.recitation.hashMismatchCount, 0, "no payload bytes fail verification");
	assert.equal(report.recitation.fragmentCount, 0, "no extraction fragments appear");
	assert.equal(report.recitation.unrecognizedCount, 0, "no foreign entries appear");
	assert.equal(report.verdicts.recitationReferencesResolve, true, "recitation references resolve post-upgrade");
}

async function resolveLaunchComponent(serial, packageName) {
	const resolved = await adbOnDevice(serial, [
		"shell",
		"cmd",
		"package",
		"resolve-activity",
		"--brief",
		"-a",
		"android.intent.action.MAIN",
		"-c",
		"android.intent.category.LAUNCHER",
		packageName,
	]);
	const lines = resolved.stdout
		.toString("utf8")
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
	const component = lines.at(-1) ?? "";
	if (!component.includes("/")) {
		throw new Error(`Could not resolve the launcher activity for ${packageName}:\n${resolved.stdout.toString("utf8")}`);
	}
	return component;
}

async function launchPackage(serial, packageName, extras, integerExtras = {}) {
	await adbOnDevice(serial, ["shell", "am", "force-stop", packageName]);
	const component = await resolveLaunchComponent(serial, packageName);
	const args = ["shell", "am", "start", "-n", component];
	for (const extra of extras) {
		args.push("--ez", extra, "true");
	}
	for (const [name, value] of Object.entries(integerExtras)) {
		args.push("--ei", name, String(value));
	}
	const start = await adbOnDevice(serial, args);
	const output = start.stdout.toString("utf8") + start.stderr.toString("utf8");
	if (/Error|Exception|does not exist/i.test(output)) {
		throw new Error(`Launch of ${component} failed:\n${output}`);
	}
}

/** Launches the upgrade target with the probe extras and the shared seam budget. */
async function launchUpgradeTarget(serial, extras) {
	await launchPackage(serial, upgradePackage, extras, {
		[continuitySeamBudgetExtra]: continuitySeamBudgetMs,
	});
}

async function launchProbe(serial) {
	await launchPackage(serial, debugPackage, [probeExtra]);
}

function delay(ms) {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}

async function waitForRemoteFile(serial, packageName, remotePath, waitMs = probeWaitMs, pollMs = probePollMs) {
	const deadline = Date.now() + waitMs;
	let lastError = "";
	while (Date.now() < deadline) {
		const probe = await adbOnDevice(
			serial,
			["shell", `run-as ${packageName} test -f ${remotePath}`],
			{ allowFailure: true },
		);
		if (probe.code === 0) return;
		lastError = probe.stderr.toString("utf8").trim();
		await delay(pollMs);
	}
	throw new Error(`Timed out waiting for ${remotePath} in ${packageName}. ${lastError}`);
}

async function waitForReport(serial) {
	await waitForRemoteFile(serial, debugPackage, reportRemotePath);
}

/**
 * The adoptive-continuity half of the upgrade evidence: the native typed
 * preference surface must read every durable-state dimension off the live
 * store exactly as the golden donor bytes normalize, proving font sizes,
 * masking customs and audio settings survive the in-place upgrade intact.
 */
export function validateAdoptedPreferences(report) {
	assert.deepEqual(
		report.adoptedPreferences,
		expectedAdoptedPreferences,
		"the native typed preference surface adopts every durable-state dimension in place",
	);
}

export function validateReport(scenarioName, scenario, report, expectedApplicationId = debugPackage) {
	assert.equal(report.schemaVersion, 1, "report schema version");
	assert.equal(report.probe, "legacy-migration", "report probe name");
	assert.equal(report.applicationId, expectedApplicationId, "report application id");
	assert.equal(report.status, "success", `${scenarioName} probe status: ${report.error ?? "no error detail"}`);
	assert.equal(report.preferencesFile, preferencesRemotePath, "preferences path");
	assert.equal(report.bookmarkNamesFile, bookmarkNamesRemotePath, "bookmark names path");
	assert.equal(report.preferencesFilePresent, true, "staged preferences presence");
	assert.equal(report.bookmarkNamesFilePresent, scenario.bookmarkNamesFixture !== null, "bookmark file presence");
	assert.deepEqual(report.state, scenario.expectedState, `${scenarioName} migrated state`);
}

async function runScenario(serial, scenarioName, scenario) {
	console.log(`Running ${scenarioName}`);
	const preferencesBytes = await readFile(path.join(fixtureRoot, scenario.preferencesFixture));
	const bookmarkBytes = scenario.bookmarkNamesFixture
		? await readFile(path.join(fixtureRoot, scenario.bookmarkNamesFixture))
		: null;
	await installCleanDebugApp(serial);
	await removeRemoteFiles(serial, debugPackage, [bookmarkNamesRemotePath, reportRemotePath]);
	await writeRemoteFile(serial, debugPackage, preferencesRemotePath, preferencesBytes);
	if (bookmarkBytes) {
		await writeRemoteFile(serial, debugPackage, bookmarkNamesRemotePath, bookmarkBytes);
	}
	await launchProbe(serial);
	await waitForReport(serial);
	const reportBytes = await readRemoteFile(serial, debugPackage, reportRemotePath);
	const report = JSON.parse(reportBytes.toString("utf8"));
	validateReport(scenarioName, scenario, report);
	console.log(`PASS ${scenarioName}: ${JSON.stringify(report.state)}`);
}

/**
 * Locates the aapt build tool: the newest Android SDK build-tools installation
 * first (ANDROID_HOME/ANDROID_SDK_ROOT), falling back to the PATH. Artifact
 * identity inspection is what keeps prebuilt-APK mode honest, so an
 * unresolvable aapt is a hard error rather than a skipped check.
 */
async function findAaptExecutable() {
	const executableName = process.platform === "win32" ? "aapt.exe" : "aapt";
	const sdkRoots = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT].filter(Boolean);
	for (const sdkRoot of sdkRoots) {
		let versions = [];
		try {
			versions = await readdir(path.join(sdkRoot, "build-tools"));
		} catch {
			continue;
		}
		versions.sort((left, right) => right.localeCompare(left, undefined, { numeric: true }));
		for (const version of versions) {
			const candidate = path.join(sdkRoot, "build-tools", version, executableName);
			try {
				await access(candidate, fsConstants.X_OK);
				return candidate;
			} catch {
				// Older or partial build-tools directories simply fall through.
			}
		}
	}
	return executableName;
}

/**
 * Reads an APK's declared package id and versionCode off the artifact itself,
 * before anything reaches the device. adb installs whatever package the APK
 * declares, so trusting the file name or the scenario intent would let a wrong
 * artifact silently become a fresh install rather than an in-place upgrade.
 */
async function inspectApk(apkFilePath) {
	const aaptExecutable = await findAaptExecutable();
	const dump = await runProcess(aaptExecutable, ["dump", "badging", apkFilePath]);
	const firstLine = dump.stdout.toString("utf8").split(/\r?\n/)[0];
	const match = firstLine.match(/name='([^']+)' versionCode='(\d+)'/);
	if (!match) {
		throw new Error(`Could not parse package identity from ${apkFilePath}:\n${firstLine}`);
	}
	return { packageName: match[1], versionCode: Number.parseInt(match[2], 10) };
}

/** Preflight for the fixture phase target: the artifact must be the plain debug lane. */
async function assertFixtureTargetArtifact() {
	const target = await inspectApk(apkPath);
	if (target.packageName !== debugPackage) {
		throw new Error(
			`The fixture scenarios install ${debugPackage}, but ${apkPath} declares ${target.packageName}. ` +
				"Build the plain debug lane (no -PupgradeHarness) or drop --skip-build.",
		);
	}
}

/**
 * Preflight for the upgrade-tier artifacts, run before either APK is installed:
 * both sides must declare the harness package — a donor from another package
 * would install as a separate app and still satisfy every absence assertion —
 * and the target must strictly out-version the donor because Android refuses
 * the in-place upgrade otherwise. The donor's exact versionCode is the harness
 * pin for the release tag the continuity evidence is keyed to.
 */
async function assertUpgradeTierArtifacts(donorApk) {
	const target = await inspectApk(apkPath);
	if (target.packageName !== upgradePackage) {
		throw new Error(
			`The upgrade-tier scenarios install ${upgradePackage}, but ${apkPath} declares ${target.packageName}. ` +
				"Build the harness-namespace debug lane (-PupgradeHarness) or drop --skip-build.",
		);
	}
	if (!donorApk) {
		return;
	}
	const donor = await inspectApk(donorApk);
	if (donor.packageName !== upgradePackage) {
		throw new Error(
			`The donor artifact declares ${donor.packageName}, not ${upgradePackage}: installing it would be a fresh ` +
				"separate app, not the in-place upgrade path the harness proves. Rebuild the donor per " +
				"docs/app/android-migration-continuity.md with -p:ApplicationId=com.tanah.daily929.dev.upgrade.",
		);
	}
	if (donor.versionCode !== expectedDonorVersionCode) {
		throw new Error(
			`Donor artifact versionCode is ${donor.versionCode}, expected ${expectedDonorVersionCode} ` +
				"(release tag app-v5.1.95 production formula). Rebuild the donor from the pinned tag or update the harness pin.",
		);
	}
	if (target.versionCode <= donor.versionCode) {
		throw new Error(
			`Target artifact versionCode ${target.versionCode} is not strictly higher than the donor's ` +
				`${donor.versionCode}; Android would refuse the in-place upgrade.`,
		);
	}
}

async function installApkInPlace(serial, apkFilePath) {
	const install = await adbOnDevice(serial, ["install", "-r", "--no-incremental", apkFilePath]);
	const installOutput = install.stdout.toString("utf8") + install.stderr.toString("utf8");
	if (!installOutput.includes("Success")) {
		throw new Error(`APK install did not succeed for ${apkFilePath}:\n${installOutput}`);
	}
}

async function uninstallUpgradePackage(serial) {
	await adbOnDevice(serial, ["uninstall", upgradePackage], { allowFailure: true });
}

/**
 * Waits for the donor's anonymous sign-in evidence and captures the donor-side
 * identity snapshot: the uid surfaces as the GET_TOKEN_RESPONSE key suffix (the
 * exact contract key shape) and the fid as the installations document's Fid
 * field. Byte-level proof that the plaintext era is what the donor ships.
 */
async function captureDonorSnapshot(serial) {
	await waitForRemoteFile(serial, upgradePackage, authStoreRemotePath, donorSignInWaitMs, donorSignInPollMs);
	await waitForRemoteFile(serial, upgradePackage, installationRemotePath, probeWaitMs, probePollMs);
	const authStoreBytes = await readRemoteFile(serial, upgradePackage, authStoreRemotePath);
	const installationBytes = await readRemoteFile(serial, upgradePackage, installationRemotePath);
	const authStoreXml = authStoreBytes.toString("utf8");
	if (authStoreXml.includes("ENCRYPTED:")) {
		throw new Error("Donor auth store is ENCRYPTED:-prefixed — the plaintext-era donor expectation is broken");
	}
	const tokenKeyMatch = authStoreXml.match(/com\.google\.firebase\.auth\.GET_TOKEN_RESPONSE\.([^"<]+)/);
	if (!tokenKeyMatch) {
		throw new Error("Donor auth store carries no GET_TOKEN_RESPONSE.<uid> key — anonymous sign-in did not complete");
	}
	const installation = JSON.parse(installationBytes.toString("utf8"));
	if (typeof installation.Fid !== "string" || installation.Fid.length === 0) {
		throw new Error("Donor installations document carries no Fid");
	}
	return { uid: tokenKeyMatch[1], fid: installation.Fid };
}

async function readContinuityReport(serial) {
	// The wait outlasts the probe's own worst case by construction: seam budget
	// (shared with the device through the launch extra) plus the measured
	// launch/write/collection margin. A report that arrives inside the probe's
	// deadline therefore never dies to host-side impatience.
	await waitForRemoteFile(serial, upgradePackage, continuityReportRemotePath, continuityReportWaitMs, probePollMs);
	const reportBytes = await readRemoteFile(serial, upgradePackage, continuityReportRemotePath);
	return JSON.parse(reportBytes.toString("utf8"));
}

async function readMigrationReport(serial) {
	await waitForRemoteFile(serial, upgradePackage, reportRemotePath);
	const reportBytes = await readRemoteFile(serial, upgradePackage, reportRemotePath);
	return JSON.parse(reportBytes.toString("utf8"));
}

function validateContinuityReportBasics(report) {
	assert.equal(report.schemaVersion, 2, "continuity report schema version");
	assert.equal(report.probe, "firebase-continuity", "continuity report probe name");
	assert.equal(report.applicationId, upgradePackage, "continuity report application id");
	assert.equal(report.persistenceKey, persistenceKey, "continuity report persistence key");
	assert.equal(report.status, "success", `continuity probe status: ${report.error ?? "no error detail"}`);
}

/**
 * Reads the installed donor's versionCode off the device and pins it against the
 * release-tag expectation, so a donor built from the wrong tag or with drifted
 * versioning fails loudly here instead of as a downgrade install error later.
 */
async function assertDonorVersion(serial) {
	const dump = await adbOnDevice(serial, ["shell", "dumpsys", "package", upgradePackage]);
	const match = dump.stdout.toString("utf8").match(/versionCode=(\d+)/);
	const installedVersion = match ? Number.parseInt(match[1], 10) : null;
	if (installedVersion !== expectedDonorVersionCode) {
		throw new Error(
			`Installed donor versionCode is ${installedVersion}, expected ${expectedDonorVersionCode} ` +
				`(release tag app-v5.1.95 production formula). Rebuild the donor from the pinned tag or update the harness pin.`,
		);
	}
	if (upgradeTargetVersionCode <= installedVersion) {
		throw new Error(`Target versionCode ${upgradeTargetVersionCode} is not strictly higher than the donor's ${installedVersion}`);
	}
}

/**
 * The headline row: the real MAUI donor signs in anonymously on the emulator,
 * representative legacy state is seeded with forensic-grade writers, the native
 * target replaces the donor in place, and both probe reports must prove that
 * the uid, the fid, and every seeded migration dimension survived the upgrade.
 */
async function runUpgradeContinuityScenario(serial, donorApk) {
	console.log("Running upgrade-continuity");
	await access(donorApk);
	await uninstallUpgradePackage(serial);
	await installApkInPlace(serial, donorApk);
	await assertDonorVersion(serial);
	await launchPackage(serial, upgradePackage, []);
	const donor = await captureDonorSnapshot(serial);
	console.log(`donor identity: uid=${donor.uid} fid=${donor.fid}`);
	await adbOnDevice(serial, ["shell", "am", "force-stop", upgradePackage]);
	// Representative legacy state, written with the production file naming the
	// probe contract pins: the harness namespace shifts the donor's own
	// Essentials store name, so seeding uses the production-shaped golden bytes
	// at the production paths — the same substitution the signing identity
	// already makes for the upgrade path itself.
	const preferencesBytes = await readFile(path.join(fixtureRoot, scenarios["current-file-backed"].preferencesFixture));
	const bookmarkBytes = await readFile(path.join(fixtureRoot, scenarios["current-file-backed"].bookmarkNamesFixture));
	await writeRemoteFile(serial, upgradePackage, preferencesRemotePath, preferencesBytes);
	await writeRemoteFile(serial, upgradePackage, bookmarkNamesRemotePath, bookmarkBytes);
	// The same donor state at the live store path — the file the native
	// surface actually reads at the harness identity, exactly as the single
	// shared file serves both sides at the production identity.
	await writeRemoteFile(serial, upgradePackage, upgradeLivePreferencesRemotePath, preferencesBytes);
	// The in-place upgrade itself: never an uninstall, never a pm clear.
	await installApkInPlace(serial, apkPath);
	const launchedAtMs = Date.now();
	await launchUpgradeTarget(serial, [probeExtra, continuityProbeExtra]);
	const continuity = await readContinuityReport(serial);
	const reportElapsedMs = Date.now() - launchedAtMs;
	validateContinuityReportBasics(continuity);
	assert.equal(continuity.preUpgrade.authClassification, "plaintext", "pre-upgrade auth classification");
	assert.equal(continuity.preUpgrade.authUid, donor.uid, "pre-upgrade uid matches the donor snapshot");
	assert.equal(continuity.preUpgrade.authAnonymous, true, "pre-upgrade user is anonymous");
	assert.equal(continuity.preUpgrade.fid, donor.fid, "pre-upgrade fid matches the donor snapshot");
	assert.equal(continuity.verdicts.plaintextUidSurvivedInSdk, true, "uid survived the upgrade in the SDK read");
	assert.equal(continuity.verdicts.fidSurvivedInSdk, true, "fid survived the upgrade in the SDK read");
	assert.equal(continuity.postInit.sdkAuthUid, donor.uid, "SDK-restored uid matches the donor snapshot");
	assert.equal(continuity.postInit.sdkAuthAnonymous, true, "SDK-restored user is anonymous");
	// Source.SERVER is load-bearing on the device side: the default source can
	// answer from the donor-era cache and would certify a session the server
	// never accepted. The exact "success" string is only producible by a
	// completed server-round-trip through the production security rules.
	assert.equal(
		continuity.postInit.firestoreUserServerReadOutcome,
		"success",
		"users/{uid} server read succeeds with the restored session — the security-rules operational proof",
	);
	const migration = await readMigrationReport(serial);
	validateReport("upgrade-continuity", scenarios["current-file-backed"], migration, upgradePackage);
	validateAdoptedPreferences(migration);
	console.log(
		`PASS upgrade-continuity: uid ${donor.uid} survived in place; fid ${donor.fid} survived; ` +
			`migration state ${JSON.stringify(migration.state)}; report landed ${reportElapsedMs}ms after launch`,
	);
}

/**
 * Negative row: the donor is installed but never launched, so no Firebase or
 * preference state exists at all. The upgraded target must report clean absence
 * rather than fabricating or misreading identity.
 */
async function runUpgradeNeverSignedInScenario(serial, donorApk) {
	console.log("Running upgrade-never-signed-in");
	await access(donorApk);
	await uninstallUpgradePackage(serial);
	await installApkInPlace(serial, donorApk);
	await installApkInPlace(serial, apkPath);
	await launchUpgradeTarget(serial, [continuityProbeExtra]);
	const continuity = await readContinuityReport(serial);
	validateContinuityReportBasics(continuity);
	assert.equal(continuity.preUpgrade.authClassification, "absent", "never-signed-in classification");
	assert.equal(continuity.preUpgrade.authStorePresent, false, "auth store absent pre-upgrade");
	assert.equal(continuity.preUpgrade.installationPresent, false, "installation absent pre-upgrade");
	assert.equal(continuity.verdicts.preUpgradeUserPresent, false, "no pre-upgrade user");
	assert.equal(continuity.verdicts.sdkUserPresentPostUpgrade, false, "no SDK user appears without sign-in");
	assert.equal(continuity.postInit.sdkAuthUid, null, "no SDK uid without sign-in");
	console.log("PASS upgrade-never-signed-in: absence row holds across the upgrade");
}

/**
 * Negative row for the encrypted era: an ENCRYPTED:-prefixed auth value staged
 * at the exact contract path must classify as encrypted post-upgrade without
 * plaintext migration access — the forward-compatibility guard for the day the
 * production closure crosses the encryption boundary.
 */
async function runUpgradeEncryptedStoreScenario(serial) {
	console.log("Running upgrade-encrypted-store");
	await uninstallUpgradePackage(serial);
	await installApkInPlace(serial, apkPath);
	await writeRemoteFile(
		serial,
		upgradePackage,
		authStoreRemotePath,
		Buffer.from(
			"<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n" +
				'<map><string name="com.google.firebase.auth.FIREBASE_USER">ENCRYPTED:fixture-not-plaintext</string></map>\n',
			"utf8",
		),
	);
	await launchUpgradeTarget(serial, [continuityProbeExtra]);
	const continuity = await readContinuityReport(serial);
	validateContinuityReportBasics(continuity);
	assert.equal(continuity.preUpgrade.authClassification, "encrypted", "encrypted classification");
	assert.equal(continuity.preUpgrade.authUid, null, "no uid extracted from encrypted state");
	assert.equal(continuity.verdicts.plaintextUidSurvivedInSdk, false, "encrypted state never satisfies plaintext continuity");
	console.log("PASS upgrade-encrypted-store: encrypted-era classification holds on device");
}

/**
 * The downloaded-content headline row: the donor carries the exact payload
 * bytes a production install would — the release-published notes database and
 * prebuilt search index at the MAUI contract paths, plus three sefarim of
 * recitation audio extracted per the app's own hash-verified contract — and
 * the upgraded target's probe must prove every payload survived bit-identical
 * and still resolves through the reference contract. The donor is never
 * launched: the content reference mechanism is file existence, so app
 * execution cannot alter what continuity means for these paths, and skipping
 * the launch avoids creating an anonymous Firebase user the row does not need.
 */
async function runUpgradeContentReferencesScenario(serial, donorApk) {
	console.log("Running upgrade-content-references");
	await access(donorApk);
	await uninstallUpgradePackage(serial);
	await installApkInPlace(serial, donorApk);
	await assertDonorVersion(serial);
	const seeded = await seedRecitationPacks(serial, Object.keys(recitationZipPayloads));
	console.log(`seeded ${seeded.length} recitation playback files from ${Object.keys(recitationZipPayloads).length} sefer packs`);
	await seedNotesPack(serial);
	console.log("seeded the notes pack database and prebuilt search index");
	// The in-place upgrade itself: never an uninstall, never a pm clear.
	await installApkInPlace(serial, apkPath);
	await launchUpgradeTarget(serial, [contentProbeExtra]);
	const report = await readContentReport(serial);
	validateContentReportBasics(report);
	assertSeededRecitationEntries(report, seeded);
	// Notes payload bit-identity: the post-upgrade content hash is exactly the
	// release pin, so the bytes the probe measured are the bytes the donor's
	// release published — survival and provenance in one comparison.
	assert.equal(report.notes.database.present, true, "notes database survives the upgrade");
	assert.equal(
		report.notes.database.sha256,
		notesDatabasePayload.sha256,
		"notes database bytes are bit-identical to the release payload across the upgrade",
	);
	assert.equal(report.notes.database.sizeBytes, notesDatabasePayload.bytes, "notes database size survives");
	assert.equal(report.notes.metadata?.readable, true, "notes database opens read-only post-upgrade");
	assert.equal(report.notes.metadata?.schemaVersion, "2", "notes schema version is the v2 contract");
	assert.equal(report.notes.metadata?.schemaVersionCompatible, true, "notes schema is reuse-compatible");
	assert.equal(
		report.notes.metadata?.buildTimestamp,
		expectedNotesBuildTimestamp,
		"notes generation timestamp matches the release payload",
	);
	assert.equal(
		report.notes.metadata?.perushCatalogEntries,
		expectedPerushCatalogEntries,
		"notes perush-catalog snapshot matches the release payload",
	);
	assert.equal(report.notes.metadata?.supportsReuse, true, "notes metadata supports reimplementation reuse");
	assert.equal(report.notes.removedMarkerPresent, false, "no removal tombstone in the installed state");
	assert.equal(report.notes.rejectedMarker.present, false, "no rejected generation in the installed state");
	assert.equal(report.notes.searchIndex.staged.present, true, "staged search index survives the upgrade");
	assert.equal(
		report.notes.searchIndex.staged.sha256,
		notesIndexPayload.sha256,
		"search index bytes are bit-identical to the release payload across the upgrade",
	);
	assert.equal(
		report.notes.searchIndex.fingerprint,
		expectedNotesSearchFingerprint,
		"search index fingerprint is the exact v4 pairing of the notes generation",
	);
	assert.equal(
		report.notes.searchIndex.matchesNotesGeneration,
		true,
		"search index pairs with the notes generation post-upgrade — adoption stays viable",
	);
	assert.equal(report.verdicts.notesDatabaseReusable, true, "notes database reusable verdict");
	assert.equal(report.verdicts.searchIndexPairsWithNotes, true, "search index pairing verdict");
	console.log(
		`PASS upgrade-content-references: ${seeded.length} playback files, notes database ` +
			`(${(notesDatabasePayload.bytes / 1_048_576).toFixed(0)} MiB), and search index ` +
			`(${(notesIndexPayload.bytes / 1_048_576).toFixed(0)} MiB) survived bit-identical; ` +
			"references resolve through the contract",
	);
}

/**
 * Removal-intent continuity row: the user removed the notes pack, so the
 * sandbox carries the tombstone and no database. The tombstone must survive
 * the upgrade — losing it would silently resurrect a hundred-MB pack the user
 * deliberately deleted, the exact regression the removal contract exists against.
 */
async function runUpgradeContentRemovedMarkerScenario(serial, donorApk) {
	console.log("Running upgrade-content-removed-marker");
	await access(donorApk);
	await uninstallUpgradePackage(serial);
	await installApkInPlace(serial, donorApk);
	await assertDonorVersion(serial);
	const seeded = await seedRecitationPacks(serial, ["recitation-25.zip"]);
	// The MAUI removal writer stamps the tombstone with an ISO instant before
	// deleting the database; only the file's survival is continuity-relevant.
	const tombstoneBytes = Buffer.from("2026-01-14T09:30:00.0000000+00:00", "utf8");
	await writeRemoteFile(serial, upgradePackage, notesRemovedMarkerRemotePath, tombstoneBytes);
	await installApkInPlace(serial, apkPath);
	await launchUpgradeTarget(serial, [contentProbeExtra]);
	const report = await readContentReport(serial);
	validateContentReportBasics(report);
	assertSeededRecitationEntries(report, seeded);
	assert.equal(report.notes.removedMarkerPresent, true, "removal tombstone survives the upgrade");
	assert.equal(report.notes.database.present, false, "removed notes database stays absent");
	assert.equal(report.notes.metadata, null, "no metadata without the database");
	assert.equal(report.notes.rejectedMarker.present, false, "no rejected generation marker");
	assert.equal(report.verdicts.notesDatabaseReusable, false, "removed notes are not reusable");
	assert.equal(report.verdicts.recitationReferencesResolve, true, "kept recitation references still resolve");
	console.log(
		"PASS upgrade-content-removed-marker: removal tombstone survived; " +
			"the deliberately deleted pack cannot silently resurrect",
	);
}

async function runUpgradeTierScenario(serial, scenarioName, donorApk) {
	if (scenarioName === "upgrade-continuity") {
		await runUpgradeContinuityScenario(serial, donorApk);
	} else if (scenarioName === "upgrade-never-signed-in") {
		await runUpgradeNeverSignedInScenario(serial, donorApk);
	} else if (scenarioName === "upgrade-encrypted-store") {
		await runUpgradeEncryptedStoreScenario(serial);
	} else if (scenarioName === "upgrade-content-references") {
		await runUpgradeContentReferencesScenario(serial, donorApk);
	} else if (scenarioName === "upgrade-content-removed-marker") {
		await runUpgradeContentRemovedMarkerScenario(serial, donorApk);
	} else {
		throw new Error(`Unknown upgrade-tier scenario: ${scenarioName}`);
	}
}

async function main() {
	const options = parseArguments(process.argv.slice(2));
	if (options.help) {
		console.log(usage());
		return;
	}
	const serial = await selectDevice(options.serial);
	await assertPrimaryForegroundUser(serial);
	const fixtureNames = Object.keys(scenarios);
	const selected = options.scenario === "all" ? [...fixtureNames, ...upgradeTierScenarios] : [options.scenario];
	const selectedFixtures = selected.filter((name) => name in scenarios);
	const selectedUpgrade = selected.filter((name) => upgradeTierScenarios.includes(name));
	const donorRequired = selectedUpgrade.some((name) => name !== "upgrade-encrypted-store");
	if (donorRequired && !options.donorApk) {
		throw new Error(
			`The upgrade-tier scenarios need the real MAUI donor artifact: pass --donor-apk PATH.\n${usage()}`,
		);
	}
	if (options.skipBuild && selectedFixtures.length > 0 && selectedUpgrade.length > 0) {
		throw new Error(
			"--skip-build cannot serve a cross-phase selection: both phases share the one APK output " +
				"path but require different package identities (plain debug vs harness namespace). " +
				"Drop --skip-build so each phase builds its own artifact, or select scenarios from one phase only.",
		);
	}
	let completed = 0;
	if (selectedFixtures.length > 0) {
		if (!options.skipBuild) {
			await buildDebugApk();
		}
		await assertFixtureTargetArtifact();
		for (const scenarioName of selectedFixtures) {
			await runScenario(serial, scenarioName, scenarios[scenarioName]);
			completed += 1;
		}
		await adbOnDevice(serial, ["shell", "am", "force-stop", debugPackage]);
	}
	if (selectedUpgrade.length > 0) {
		if (!options.skipBuild) {
			await buildDebugApk({ upgradeHarness: true });
		}
		await assertUpgradeTierArtifacts(donorRequired ? options.donorApk : null);
		for (const scenarioName of selectedUpgrade) {
			await runUpgradeTierScenario(serial, scenarioName, options.donorApk);
			completed += 1;
		}
		await adbOnDevice(serial, ["shell", "am", "force-stop", upgradePackage]);
	}
	console.log(`PASS upgrade harness: ${completed} scenario(s) on ${serial}`);
}

if (import.meta.main) {
	main().catch((error) => {
		console.error(error instanceof Error ? error.message : error);
		process.exitCode = 1;
	});
}
