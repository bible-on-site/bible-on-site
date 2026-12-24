#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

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

const expectedBookmarkNames = Object.freeze({
	2: "מדורת & \"quoted\" <tag>",
	42: "בראשית י א",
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
${upgradePackage}.`;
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

async function launchPackage(serial, packageName, extras) {
	await adbOnDevice(serial, ["shell", "am", "force-stop", packageName]);
	const component = await resolveLaunchComponent(serial, packageName);
	const args = ["shell", "am", "start", "-n", component];
	for (const extra of extras) {
		args.push("--ez", extra, "true");
	}
	const start = await adbOnDevice(serial, args);
	const output = start.stdout.toString("utf8") + start.stderr.toString("utf8");
	if (/Error|Exception|does not exist/i.test(output)) {
		throw new Error(`Launch of ${component} failed:\n${output}`);
	}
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

function validateReport(scenarioName, scenario, report, expectedApplicationId = debugPackage) {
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
	await waitForRemoteFile(serial, upgradePackage, continuityReportRemotePath);
	const reportBytes = await readRemoteFile(serial, upgradePackage, continuityReportRemotePath);
	return JSON.parse(reportBytes.toString("utf8"));
}

async function readMigrationReport(serial) {
	await waitForRemoteFile(serial, upgradePackage, reportRemotePath);
	const reportBytes = await readRemoteFile(serial, upgradePackage, reportRemotePath);
	return JSON.parse(reportBytes.toString("utf8"));
}

function validateContinuityReportBasics(report) {
	assert.equal(report.schemaVersion, 1, "continuity report schema version");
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
	// The in-place upgrade itself: never an uninstall, never a pm clear.
	await installApkInPlace(serial, apkPath);
	await launchPackage(serial, upgradePackage, [probeExtra, continuityProbeExtra]);
	const continuity = await readContinuityReport(serial);
	validateContinuityReportBasics(continuity);
	assert.equal(continuity.preUpgrade.authClassification, "plaintext", "pre-upgrade auth classification");
	assert.equal(continuity.preUpgrade.authUid, donor.uid, "pre-upgrade uid matches the donor snapshot");
	assert.equal(continuity.preUpgrade.authAnonymous, true, "pre-upgrade user is anonymous");
	assert.equal(continuity.preUpgrade.fid, donor.fid, "pre-upgrade fid matches the donor snapshot");
	assert.equal(continuity.verdicts.plaintextUidSurvivedInSdk, true, "uid survived the upgrade in the SDK read");
	assert.equal(continuity.verdicts.fidSurvivedInSdk, true, "fid survived the upgrade in the SDK read");
	assert.equal(continuity.postInit.sdkAuthUid, donor.uid, "SDK-restored uid matches the donor snapshot");
	assert.equal(continuity.postInit.sdkAuthAnonymous, true, "SDK-restored user is anonymous");
	assert.equal(
		continuity.postInit.firestoreUserReadOutcome,
		"success",
		"users/{uid} read succeeds with the restored session — the security-rules operational proof",
	);
	const migration = await readMigrationReport(serial);
	validateReport("upgrade-continuity", scenarios["current-file-backed"], migration, upgradePackage);
	console.log(
		`PASS upgrade-continuity: uid ${donor.uid} survived in place; fid ${donor.fid} survived; ` +
			`migration state ${JSON.stringify(migration.state)}`,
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
	await launchPackage(serial, upgradePackage, [continuityProbeExtra]);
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
	await launchPackage(serial, upgradePackage, [continuityProbeExtra]);
	const continuity = await readContinuityReport(serial);
	validateContinuityReportBasics(continuity);
	assert.equal(continuity.preUpgrade.authClassification, "encrypted", "encrypted classification");
	assert.equal(continuity.preUpgrade.authUid, null, "no uid extracted from encrypted state");
	assert.equal(continuity.verdicts.plaintextUidSurvivedInSdk, false, "encrypted state never satisfies plaintext continuity");
	console.log("PASS upgrade-encrypted-store: encrypted-era classification holds on device");
}

async function runUpgradeTierScenario(serial, scenarioName, donorApk) {
	if (scenarioName === "upgrade-continuity") {
		await runUpgradeContinuityScenario(serial, donorApk);
	} else if (scenarioName === "upgrade-never-signed-in") {
		await runUpgradeNeverSignedInScenario(serial, donorApk);
	} else if (scenarioName === "upgrade-encrypted-store") {
		await runUpgradeEncryptedStoreScenario(serial);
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
	let completed = 0;
	if (selectedFixtures.length > 0) {
		if (!options.skipBuild) {
			await buildDebugApk();
		}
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
		for (const scenarioName of selectedUpgrade) {
			await runUpgradeTierScenario(serial, scenarioName, options.donorApk);
			completed += 1;
		}
		await adbOnDevice(serial, ["shell", "am", "force-stop", upgradePackage]);
	}
	console.log(`PASS upgrade harness: ${completed} scenario(s) on ${serial}`);
}

main().catch((error) => {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
});
