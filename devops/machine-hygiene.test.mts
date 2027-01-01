import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	symlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import {
	avdCandidatePaths,
	avdIsActive,
	avdSnapshotCandidatePaths,
	cargoCandidatePaths,
	collectTempOwnership,
	inspectTree,
	isOwnedTempName,
	normalizeCargoTargetDir,
	parseArgs,
	performSweeps,
	sweepAvds,
	sweepOwnedPaths,
	tempCandidatePaths,
} from "./machine-hygiene.mts";

const DAY_MS = 24 * 60 * 60 * 1000;
const NATIVE_GUID_PREFIX = "native-" + "guid-";
const NATIVE_RANDOM_PREFIX = "native-" + "random-";
const NATIVE_CONTAINER = "Native" + "Container";
const NATIVE_CONTRACT_PREFIX = "native-" + "contract";

function fixture(t: TestContext): string {
	const root = mkdtempSync(join(tmpdir(), "machine-hygiene-test-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	return root;
}

function writeFile(path: string, content = "x"): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, content);
}

function git(repo: string, args: string[]): void {
	execFileSync("git", ["-C", repo, ...args]);
}

function ageTree(path: string, ageMs: number): void {
	const stat = lstatSync(path);
	if (stat.isSymbolicLink()) return;
	const time = new Date(Date.now() - ageMs);
	if (stat.isDirectory()) {
		for (const entry of readdirSync(path)) ageTree(join(path, entry), ageMs);
	}
	utimesSync(path, time, time);
}

function repoWithPrefix(root: string, prefix = "owned-test-"): string {
	const repo = join(root, "repo");
	writeFile(
		join(repo, "devops", "uses-temp.mts"),
		`import { mkdtempSync } from "node:fs";\n` +
			`import { tmpdir } from "node:os";\n` +
			`import { join } from "node:path";\n` +
			`mkdtempSync(join(tmpdir(), "${prefix}"));\n`,
	);
	return repo;
}

function repoWithNativeTempIdioms(root: string): string {
	const repo = join(root, "repo");
	writeFile(
		join(repo, "app", "BibleOnSite.Tests", "TempIdioms.cs"),
		`Path.Join(Path.GetTempPath(), "${NATIVE_GUID_PREFIX}" + Guid.NewGuid().ToString("N"));\n` +
			`Path.Join(Path.GetTempPath(), "${NATIVE_RANDOM_PREFIX}" + Path.GetRandomFileName());\n` +
			`Path.Join(Path.GetTempPath(), "${NATIVE_CONTAINER}", Guid.NewGuid().ToString("N"));\n`,
	);
	writeFile(
		join(repo, "app-android", "app", "src", "test", "java", "ContractTest.kt"),
		`Files.createTempDirectory("${NATIVE_CONTRACT_PREFIX}")\n`,
	);
	return repo;
}

function tempSweep(tempDir: string, repoRoot: string, apply: boolean) {
	return sweepOwnedPaths(tempCandidatePaths(tempDir, repoRoot), DAY_MS, {
		now: Date.now(),
		apply,
	});
}

function writeAvd(home: string, name: string): string {
	const avd = join(home, `${name}.avd`);
	writeFile(join(avd, "config.ini"), "avd");
	writeFile(join(home, `${name}.ini`), `path=${avd}`);
	return avd;
}

describe("parseArgs", () => {
	it("uses conservative dry-run defaults", () => {
		const cli = parseArgs([]);
		assert.equal(cli.yes, false);
		assert.equal(cli.tempDays, 1);
		assert.equal(cli.cargoDays, 3);
		assert.equal(cli.avdDays, 7);
		assert.equal(cli.snapshotDays, 1);
	});
	it("preserves equals signs inside inline option values", () => {
		assert.equal(parseArgs(["--log=a=b"]).log, "a=b");
	});
	it("rejects zero or negative age gates", () => {
		assert.throws(() => parseArgs(["--temp-days", "0"]), /positive integer/);
		assert.throws(() => parseArgs(["--avd-days=-1"]), /positive integer/);
		assert.throws(() => parseArgs(["--yes=false"]), /does not take a value/);
	});
});

describe("collectTempOwnership", () => {
	it("extracts only safe literal scratch ownership from repository sources", (t) => {
		const root = fixture(t);
		const repo = repoWithPrefix(root, "owned-test-");
		const firebasePrefix = "firebase-" + "java-";
		const packagedPrefix = "packaged-" + "credential-";
		const concatPrefix = "dotnet-" + "concat-";
		const interpolatedPrefix = "dotnet-" + "interp-";
		const randomPrefix = "dotnet-" + "random-";
		const probePrefix = "dotnet-" + "probe-";
		const container = "DotNet" + "Container";
		const contractPrefix = "android-" + "contract";
		writeFile(
			join(repo, "devops", "unsafe-examples.mts"),
			`mkdtempSync(join(tmpdir(), "has space "));\n` +
				`mkdtempSync(join(tmpdir(), "x-"));\n` +
				`mkdtempSync(join(tmpdir(), "../escape-"));\n`,
		);
		writeFile(
			join(repo, "app", "firebase", "emulator.test.mjs"),
			`mkdtempSync(join(tmpdir(), "${firebasePrefix}"));\n`,
		);
		writeFile(
			join(repo, "devops", "namespaced-examples.mts"),
			`fs.mkdtempSync(path.join(os.tmpdir(), "${packagedPrefix}"));\n`,
		);
		writeFile(
			join(repo, "app", "BibleOnSite.Tests", "TempIdioms.cs"),
			`Path.Join(Path.GetTempPath(), "${concatPrefix}" + Guid.NewGuid().ToString("N"));\n` +
				`Path.Join(Path.GetTempPath(), $"${interpolatedPrefix}{Guid.NewGuid():N}");\n` +
				`Path.Join(Path.GetTempPath(), "${randomPrefix}" + Path.GetRandomFileName());\n` +
				`Directory.CreateTempSubdirectory("${probePrefix}");\n` +
				`Path.Join(Path.GetTempPath(), "${container}", Guid.NewGuid().ToString("N"));\n`,
		);
		writeFile(
			join(repo, "app-android", "app", "src", "test", "java", "ContractTest.kt"),
			`Files.createTempDirectory("${contractPrefix}")\n`,
		);

		const ownership = collectTempOwnership(repo);
		const hasRule = (prefix: string, suffix: string) =>
			ownership.prefixRules.some((rule) => rule.prefix === prefix && rule.suffix === suffix);

		assert.equal(hasRule(firebasePrefix, "nodeRandom"), true);
		assert.equal(hasRule("owned-test-", "nodeRandom"), true);
		assert.equal(hasRule(packagedPrefix, "nodeRandom"), true);
		assert.equal(hasRule(concatPrefix, "dotnetGuid"), true);
		assert.equal(hasRule(interpolatedPrefix, "dotnetGuid"), true);
		assert.equal(hasRule(randomPrefix, "dotnetRandom"), true);
		assert.equal(hasRule(probePrefix, "dotnetRandom"), true);
		assert.equal(hasRule(contractPrefix, "javaNumeric"), true);
		assert.equal(hasRule("has space ", "nodeRandom"), false);
		assert.equal(hasRule("x-", "nodeRandom"), false);
		assert.equal(hasRule("../escape-", "nodeRandom"), false);
		assert.deepEqual(ownership.guidContainers, [container]);
	});

	it("reads canonical git objects instead of trusting a stale working tree", (t) => {
		const root = fixture(t);
		const repo = join(root, "repo");
		mkdirSync(repo, { recursive: true });
		git(repo, ["init"]);
		const canonicalPrefix = "canonical-" + "only-";
		writeFile(
			join(repo, "devops", "uses-temp.mts"),
			`mkdtempSync(join(tmpdir(), "${canonicalPrefix}"));\n`,
		);
		git(repo, ["add", "devops/uses-temp.mts"]);
		git(repo, [
			"-c",
			"user.name=Machine Hygiene Test",
			"-c",
			"user.email=machine-hygiene@example.invalid",
			"commit",
			"-m",
			"fixture",
		]);
		git(repo, ["update-ref", "refs/remotes/origin/master", "HEAD"]);
		writeFile(join(repo, "devops", "uses-temp.mts"), "// stale working tree\n");

		const ownership = collectTempOwnership(repo);

		assert.equal(
			ownership.prefixRules.some(
				(rule) => rule.prefix === canonicalPrefix && rule.suffix === "nodeRandom",
			),
			true,
		);
	});
});

describe("isOwnedTempName", () => {
	it("accepts overlapping prefixes only when one leaves the exact random suffix", () => {
		const rules = [
			{ prefix: "silent-failures-", suffix: "nodeRandom" as const },
			{ prefix: "silent-failures-shards-", suffix: "nodeRandom" as const },
		];
		assert.equal(isOwnedTempName("silent-failures-shards-g2LhoE", rules), true);
		assert.equal(isOwnedTempName("silent-failures-shards-evidence", rules), false);
	});
});

describe("temp scratch sweep", () => {
	it("removes old repo-owned scratch but never arbitrary shared TEMP entries", (t) => {
		const root = fixture(t);
		const repo = repoWithPrefix(root);
		const temp = join(root, "temp");
		const owned = join(temp, "owned-test-abc123");
		const sharedDotNet = join(temp, ".net");
		const nearPrefixUserDir = join(temp, "owned-test-evidence");
		writeFile(join(owned, "artifact.bin"), "scratch");
		writeFile(join(sharedDotNet, "shared-cache.bin"), "keep");
		writeFile(join(nearPrefixUserDir, "notes.txt"), "keep");
		writeFile(join(temp, "random.tmp"), "keep");
		ageTree(temp, 2 * DAY_MS);

		const result = tempSweep(temp, repo, true);

		assert.equal(result.candidates, 1);
		assert.equal(result.removed, 1);
		assert.equal(existsSync(owned), false);
		assert.equal(existsSync(sharedDotNet), true);
		assert.equal(existsSync(nearPrefixUserDir), true);
		assert.equal(existsSync(join(temp, "random.tmp")), true);
	});

	it("removes positively traced .NET and Kotlin scratch without near-match broadening", (t) => {
		const root = fixture(t);
		const repo = repoWithNativeTempIdioms(root);
		const temp = join(root, "temp");
		const guid = join(temp, "native-guid-0123456789abcdef0123456789abcdef");
		const random = join(temp, "native-random-abcd1234.xyz");
		const kotlin = join(temp, "native-contract123456789012345678");
		const badGuid = join(temp, "native-guid-not-a-guid");
		const badRandom = join(temp, "native-random-abcd1234.xyzz");
		const badKotlin = join(temp, "native-contract123");
		for (const path of [guid, random, kotlin, badGuid, badRandom, badKotlin]) {
			writeFile(join(path, "artifact.bin"));
		}
		ageTree(temp, 2 * DAY_MS);

		const result = tempSweep(temp, repo, true);

		assert.equal(result.candidates, 3);
		assert.equal(result.removed, 3);
		assert.equal(existsSync(guid), false);
		assert.equal(existsSync(random), false);
		assert.equal(existsSync(kotlin), false);
		assert.equal(existsSync(badGuid), true);
		assert.equal(existsSync(badRandom), true);
		assert.equal(existsSync(badKotlin), true);
	});

	it("sweeps only GUID children inside repository-owned fixed temp containers", (t) => {
		const root = fixture(t);
		const repo = repoWithNativeTempIdioms(root);
		const temp = join(root, "temp");
		const container = join(temp, "NativeContainer");
		const direct = join(container, "0123456789abcdef0123456789abcdef");
		const nested = join(container, "illustrations", "fedcba9876543210fedcba9876543210");
		writeFile(join(direct, "artifact.bin"));
		writeFile(join(nested, "artifact.bin"));
		writeFile(join(container, "user-file.txt"), "keep");
		ageTree(container, 2 * DAY_MS);

		const result = tempSweep(temp, repo, true);

		assert.equal(result.candidates, 2);
		assert.equal(result.removed, 2);
		assert.equal(existsSync(direct), false);
		assert.equal(existsSync(nested), false);
		assert.equal(existsSync(join(container, "user-file.txt")), true);
		assert.equal(existsSync(join(container, "illustrations")), true);
	});

	it("dry-run reports a candidate without deleting it", (t) => {
		const root = fixture(t);
		const repo = repoWithPrefix(root);
		const temp = join(root, "temp");
		const owned = join(temp, "owned-test-dryrun");
		writeFile(join(owned, "artifact.bin"));
		ageTree(owned, 2 * DAY_MS);

		const result = tempSweep(temp, repo, false);

		assert.equal(result.candidates, 1);
		assert.equal(result.removed, 0);
		assert.equal(existsSync(owned), true);
	});

	it("uses nested mtimes so a fresh write keeps an old-looking directory active", (t) => {
		const root = fixture(t);
		const repo = repoWithPrefix(root);
		const temp = join(root, "temp");
		const owned = join(temp, "owned-test-active");
		writeFile(join(owned, "fresh.log"));
		const old = new Date(Date.now() - 2 * DAY_MS);
		utimesSync(owned, old, old);

		const result = tempSweep(temp, repo, true);

		assert.equal(result.candidates, 0);
		assert.equal(existsSync(owned), true);
	});

	it("skips a candidate tree containing a symlink or junction", (t) => {
		const root = fixture(t);
		const repo = repoWithPrefix(root);
		const temp = join(root, "temp");
		const outside = join(root, "outside");
		const owned = join(temp, "owned-test-linked");
		writeFile(join(outside, "user-data.txt"), "keep");
		mkdirSync(owned, { recursive: true });
		symlinkSync(
			outside,
			join(owned, "linked"),
			process.platform === "win32" ? "junction" : "dir",
		);
		ageTree(owned, 2 * DAY_MS);

		const result = tempSweep(temp, repo, true);

		assert.equal(result.candidates, 0);
		assert.equal(result.skippedUnsafe, 1);
		assert.equal(existsSync(owned), true);
		assert.equal(existsSync(join(outside, "user-data.txt")), true);
	});

	it("does not infer temp ownership when running outside a repository checkout", (t) => {
		const root = fixture(t);
		const repo = repoWithPrefix(root);
		const temp = join(root, "temp");
		const owned = join(temp, "owned-test-abc123");
		writeFile(join(owned, "artifact.bin"));
		ageTree(owned, 2 * DAY_MS);

		const result = performSweeps({
			repoRoot: repo,
			tempDir: temp,
			cargoTargetDir: join(root, "missing-target"),
			avdHome: join(root, "missing-avd"),
			tempMaxAgeMs: DAY_MS,
			cargoMaxAgeMs: 3 * DAY_MS,
			avdMaxAgeMs: 7 * DAY_MS,
			now: Date.now(),
			apply: true,
		});

		assert.equal(result.temp.scanned, 0);
		assert.equal(result.temp.candidates, 0);
		assert.equal(existsSync(owned), true);
	});
});

describe("inspectTree", () => {
	it("fails closed when the scan budget is exhausted", (t) => {
		const root = fixture(t);
		writeFile(join(root, "one"));
		writeFile(join(root, "two"));
		assert.match(inspectTree(root, 1).unsafeReason ?? "", /scan budget/);
	});
});

describe("cargo incremental sweep", () => {
	it("removes only old incremental cache entries and keeps dependencies warm", (t) => {
		const root = fixture(t);
		const target = join(root, "cargo-target");
		const oldIncremental = join(target, "debug", "incremental", "crate-oldhash");
		const freshIncremental = join(target, "release", "incremental", "crate-freshhash");
		writeFile(join(oldIncremental, "object.o"));
		writeFile(join(freshIncremental, "object.o"));
		writeFile(join(target, "debug", "deps", "dependency.rlib"));
		ageTree(oldIncremental, 4 * DAY_MS);

		const candidates = cargoCandidatePaths(target);
		const result = sweepOwnedPaths(candidates, 3 * DAY_MS, {
			now: Date.now(),
			apply: true,
		});

		assert.deepEqual(
			candidates.map((path) => path.replace(/\\/g, "/").split("/incremental/")[1]).sort(),
			["crate-freshhash", "crate-oldhash"],
		);
		assert.equal(result.scanned, 2);
		assert.equal(result.removed, 1);
		assert.equal(existsSync(oldIncremental), false);
		assert.equal(existsSync(freshIncremental), true);
		assert.equal(existsSync(join(target, "debug", "deps", "dependency.rlib")), true);
	});

	it("never follows a linked incremental cache root", (t) => {
		const root = fixture(t);
		const target = join(root, "cargo-target");
		const outside = join(root, "outside-incremental");
		writeFile(join(outside, "crate-oldhash", "object.o"));
		mkdirSync(join(target, "debug"), { recursive: true });
		symlinkSync(
			outside,
			join(target, "debug", "incremental"),
			process.platform === "win32" ? "junction" : "dir",
		);

		assert.deepEqual(cargoCandidatePaths(target), []);
	});

	it("normalizes Git Bash drive paths on Windows and ignores relative target dirs", () => {
		assert.equal(
			normalizeCargoTargetDir("home", "/c/Users/dev/.cargo/target", "win32"),
			"C:\\Users\\dev\\.cargo\\target",
		);
		assert.equal(
			normalizeCargoTargetDir("home", "relative-target", "win32"),
			join("home", ".cargo", "target"),
		);
	});
});

describe("AVD sweep", () => {
	it("removes a stale bos_ AVD with its ini while leaving user AVDs untouched", (t) => {
		const root = fixture(t);
		const home = join(root, "avd");
		const owned = writeAvd(home, "bos_lane_test");
		const user = writeAvd(home, "personal_pixel");
		ageTree(home, 8 * DAY_MS);

		const result = sweepAvds(home, 7 * DAY_MS, {
			now: Date.now(),
			apply: true,
			isLivePid: () => false,
		});

		assert.equal(result.removed, 1);
		assert.equal(existsSync(owned), false);
		assert.equal(existsSync(join(home, "bos_lane_test.ini")), false);
		assert.equal(existsSync(user), true);
		assert.equal(existsSync(join(home, "personal_pixel.ini")), true);
		assert.deepEqual(avdCandidatePaths(home), []);
	});

	it("does not report a failure when the matching ini is already absent", (t) => {
		const root = fixture(t);
		const home = join(root, "avd");
		const owned = writeAvd(home, "bos_missing_ini");
		rmSync(join(home, "bos_missing_ini.ini"));
		ageTree(owned, 8 * DAY_MS);

		const result = sweepAvds(home, 7 * DAY_MS, {
			now: Date.now(),
			apply: true,
			isLivePid: () => false,
		});

		assert.equal(result.removed, 1);
		assert.equal(result.deletionFailures, 0);
		assert.equal(existsSync(owned), false);
	});

	it("keeps an AVD whose emulator lock pid is live", (t) => {
		const root = fixture(t);
		const home = join(root, "avd");
		const owned = writeAvd(home, "bos_active_test");
		writeFile(join(owned, "hardware-qemu.ini.lock", "pid"), "1234");
		ageTree(owned, 8 * DAY_MS);

		const result = sweepAvds(home, 7 * DAY_MS, {
			now: Date.now(),
			apply: true,
			isLivePid: (pid) => pid === 1234,
		});

		assert.equal(result.removed, 0);
		assert.equal(existsSync(owned), true);
		assert.equal(existsSync(join(home, "bos_active_test.ini")), true);
		assert.equal(
			result.outcomes.some((outcome) => outcome.reason === "live emulator lock"),
			true,
		);
	});

	it("treats corrupt lock state as unknown rather than stale", (t) => {
		const root = fixture(t);
		const home = join(root, "avd");
		const owned = writeAvd(home, "bos_corrupt_lock");
		writeFile(join(owned, "hardware-qemu.ini.lock", "pid"), "not-a-pid");

		assert.equal(avdIsActive(owned, () => false), true);
	});

	it("removes a stale lock once its pid is dead", (t) => {
		const root = fixture(t);
		const home = join(root, "avd");
		const owned = writeAvd(home, "bos_dead_lock");
		writeFile(join(owned, "hardware-qemu.ini.lock", "pid"), "1234");
		ageTree(owned, 8 * DAY_MS);

		const result = sweepAvds(home, 7 * DAY_MS, {
			now: Date.now(),
			apply: true,
			isLivePid: () => false,
		});

		assert.equal(result.removed, 1);
		assert.equal(existsSync(owned), false);
	});

	it("does not remove the ini when avd deletion fails", (t) => {
		const root = fixture(t);
		const home = join(root, "avd");
		const owned = writeAvd(home, "bos_locked_delete");
		ageTree(owned, 8 * DAY_MS);
		const attempted: string[] = [];

		const result = sweepAvds(home, 7 * DAY_MS, {
			now: Date.now(),
			apply: true,
			isLivePid: () => false,
			removeEntry: (path) => {
				attempted.push(path);
				throw new Error("locked");
			},
		});

		assert.equal(result.deletionFailures, 1);
		assert.deepEqual(attempted, [owned]);
		assert.equal(existsSync(join(home, "bos_locked_delete.ini")), true);
	});
});

describe("AVD snapshot sweep", () => {
	it("sweeps idle snapshot content while keeping the AVD itself", (t) => {
		const root = fixture(t);
		const home = join(root, "avd");
		const avd = writeAvd(home, "bos_snap_test");
		writeFile(join(avd, "snapshots", "default_boot", "snap0.pb"), "snapshot");
		writeFile(join(avd, "userdata-qemu.img.qcow2"), "userdata");
		ageTree(avd, 2 * DAY_MS);

		const candidates = avdSnapshotCandidatePaths(home, () => false);
		assert.deepEqual(candidates, [join(avd, "snapshots", "default_boot")]);

		const result = performSweeps({
			repoRoot: root,
			tempDir: join(root, "temp"),
			cargoTargetDir: join(root, "cargo"),
			avdHome: home,
			tempMaxAgeMs: DAY_MS,
			cargoMaxAgeMs: 3 * DAY_MS,
			avdMaxAgeMs: 7 * DAY_MS,
			snapshotMaxAgeMs: DAY_MS,
			now: Date.now(),
			apply: true,
			isLivePid: () => false,
		});

		assert.equal(result.snapshots.removed, 1);
		assert.equal(existsSync(join(avd, "snapshots", "default_boot")), false);
		// The AVD and its userdata survive — only the boot cache is swept.
		assert.equal(existsSync(avd), true);
		assert.equal(existsSync(join(avd, "userdata-qemu.img.qcow2")), true);
	});

	it("keeps snapshots of an emulator with a live lock", (t) => {
		const root = fixture(t);
		const home = join(root, "avd");
		const avd = writeAvd(home, "bos_snap_active");
		writeFile(join(avd, "snapshots", "default_boot", "snap0.pb"), "snapshot");
		writeFile(join(avd, "hardware-qemu.ini.lock", "pid"), "4321");
		ageTree(avd, 2 * DAY_MS);

		assert.deepEqual(avdSnapshotCandidatePaths(home, (pid) => pid === 4321), []);
	});

	it("keeps fresh snapshots and never touches user AVDs", (t) => {
		const root = fixture(t);
		const home = join(root, "avd");
		const owned = writeAvd(home, "bos_snap_fresh");
		writeFile(join(owned, "snapshots", "default_boot", "snap0.pb"), "snapshot");
		const user = writeAvd(home, "personal_pixel");
		writeFile(join(user, "snapshots", "default_boot", "snap0.pb"), "snapshot");

		const candidates = avdSnapshotCandidatePaths(home, () => false);
		assert.deepEqual(candidates, [join(owned, "snapshots", "default_boot")]);

		const result = performSweeps({
			repoRoot: root,
			tempDir: join(root, "temp"),
			cargoTargetDir: join(root, "cargo"),
			avdHome: home,
			tempMaxAgeMs: DAY_MS,
			cargoMaxAgeMs: 3 * DAY_MS,
			avdMaxAgeMs: 7 * DAY_MS,
			snapshotMaxAgeMs: DAY_MS,
			now: Date.now(),
			apply: true,
			isLivePid: () => false,
		});

		// Fresh content is inside the age gate — nothing is swept anywhere.
		assert.equal(result.snapshots.removed, 0);
		assert.equal(existsSync(join(owned, "snapshots", "default_boot")), true);
		assert.equal(existsSync(join(user, "snapshots", "default_boot")), true);
	});
});
