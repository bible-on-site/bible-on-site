#!/usr/bin/env node
/**
 * Optional pre-commit Codacy/detekt parity scan for Kotlin inputs.
 *
 * Codacy uses the detekt 1.23.8 all-in-one CLI while this repository's Gradle
 * build tracks detekt 2.x. Running Gradle at commit time costs tens of
 * seconds even when most tasks are UP-TO-DATE; the exact Codacy CLI scans this
 * repository in about three seconds. The jar is therefore cached outside Git
 * and this hook skips cleanly when Java or that optional cache is absent.
 *
 * One-time bootstrap: `node devops/precommit-detekt.mjs --install`.
 * The downloader verifies the release SHA-256 recorded in the tool registry
 * before atomically installing the jar. BIBLE_ON_SITE_CODACY_DETEKT_JAR may
 * point at an equivalent jar, and BIBLE_ON_SITE_JAVA may point at java.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	createReadStream,
	createWriteStream,
	existsSync,
	mkdirSync,
	renameSync,
	rmSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

export const DETEKT_VERSION = "1.23.8";
export const DETEKT_JAR_NAME = `detekt-cli-${DETEKT_VERSION}-all.jar`;
export const DETEKT_JAR_URL = `https://github.com/detekt/detekt/releases/download/v${DETEKT_VERSION}/${DETEKT_JAR_NAME}`;
export const DETEKT_JAR_SHA256 = "2ce2ff952e150baf28a29cda70a363b0340b3e81a55f43e51ec5edffc3d066c1";

const CONFIG_FILE = "devops/codacy-detekt.yml";
const TRIGGER_FILES = new Set([CONFIG_FILE, "devops/precommit-detekt.mjs"]);

/** User-level cache location; the large executable jar is never committed. */
export function codacyDetektJarCachePath(
	env = process.env,
	platform = process.platform,
	home = homedir(),
) {
	const root =
		platform === "win32"
			? (env.LOCALAPPDATA ?? join(home, "AppData", "Local"))
			: (env.XDG_CACHE_HOME ?? join(home, ".cache"));
	return join(root, "bible-on-site", "tools", DETEKT_JAR_NAME);
}

/** Tracked Kotlin source and build-script inputs, matching Codacy's file glob. */
export function collectTrackedKotlinFiles() {
	const result = spawnSync("git", ["ls-files", "-z", "--", "*.kt", "*.kts"], {
		encoding: "utf8",
	});
	if (result.status !== 0) return [];
	return result.stdout
		.split("\0")
		.filter(Boolean)
		.filter((file) => /\.kts?$/.test(file))
		.sort();
}

/**
 * Select scan inputs. Wrapper/config changes alter the whole rule contract,
 * so they scan the tracked tree; ordinary Kotlin commits stay narrowed.
 */
export function selectDetektInputs(
	inputs,
	collectAll = collectTrackedKotlinFiles,
	fileExists = existsSync,
) {
	const normalized = inputs.map((file) => file.replace(/\\/g, "/"));
	if (normalized.some((file) => TRIGGER_FILES.has(file))) return collectAll();
	return [
		...new Set(
			normalized.filter((file) => /\.kts?$/.test(file) && fileExists(file)),
		),
	];
}

/**
 * Staged paths that differ from an in-progress merge's incoming head.
 *
 * The repository contract compares merge-commit changes against MERGE_HEAD so
 * incoming — already published — content does not trigger module checks
 * (docs/devops/pre-commit.md). The framework passes raw staged paths to this
 * wrapper, so the merge-aware narrowing happens here exactly like
 * devops/precommit-changes.mjs does for the module hooks. Outside a merge the
 * input set passes through unchanged.
 */
export function mergeAwareDetektInputs(files, runner = spawnSync) {
	const mergeHead = runner("git", ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], {
		encoding: "utf8",
	});
	if (mergeHead.status !== 0) return files;
	const diff = runner(
		"git",
		["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR", mergeHead.stdout.trim()],
		{ encoding: "utf8" },
	);
	if (diff.status !== 0) return files;
	const changed = new Set(diff.stdout.split("\0").filter(Boolean));
	return files.filter((file) => changed.has(file));
}

/** Exact CLI invocation for the targeted Codacy parity configuration. */
export function detektArgs(jarPath, files, root = process.cwd()) {
	return [
		"-jar",
		jarPath,
		"--config",
		resolve(root, CONFIG_FILE),
		"--input",
		files.join(","),
		"--parallel",
	];
}

export function resolveDetektJar(env = process.env) {
	const candidates = [
		env.BIBLE_ON_SITE_CODACY_DETEKT_JAR,
		codacyDetektJarCachePath(env),
	].filter(Boolean);
	return candidates.find((file) => existsSync(file)) ?? null;
}

function probe(command, args) {
	const result = spawnSync(command, args, {
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	});
	return !result.error && result.status === 0;
}

export function resolveJava(env = process.env, platform = process.platform) {
	const executable = platform === "win32" ? "java.exe" : "java";
	const candidates = [env.BIBLE_ON_SITE_JAVA, executable];
	if (env.JAVA_HOME) candidates.push(join(env.JAVA_HOME, "bin", executable));
	return candidates.find((candidate) => candidate && probe(candidate, ["-version"])) ?? null;
}

export async function sha256File(file) {
	const hash = createHash("sha256");
	for await (const chunk of createReadStream(file)) hash.update(chunk);
	return hash.digest("hex");
}

/** Download and hash-verify the pinned detekt CLI before atomic installation. */
export async function installDetektJar(target = codacyDetektJarCachePath()) {
	mkdirSync(dirname(target), { recursive: true });
	if (existsSync(target) && (await sha256File(target)) === DETEKT_JAR_SHA256) {
		return { target, alreadyPresent: true };
	}

	const temporary = `${target}.tmp-${process.pid}`;
	try {
		const response = await fetch(DETEKT_JAR_URL);
		if (!response.ok || !response.body) {
			throw new Error(`detekt download failed with HTTP ${response.status}`);
		}
		await pipeline(Readable.fromWeb(response.body), createWriteStream(temporary));
		const digest = await sha256File(temporary);
		if (digest !== DETEKT_JAR_SHA256) {
			throw new Error(`detekt jar SHA-256 mismatch: got ${digest}`);
		}
		rmSync(target, { force: true });
		renameSync(temporary, target);
		return { target, alreadyPresent: false };
	} finally {
		rmSync(temporary, { force: true });
	}
}

function javaMissing() {
	console.info("Skipping Codacy detekt parity — Java is not available on PATH/JAVA_HOME.");
}

function jarMissing() {
	console.info(
		"Skipping Codacy detekt parity — detekt CLI jar is not cached. One-time bootstrap: node devops/precommit-detekt.mjs --install",
	);
}

function main() {
	const args = process.argv.slice(2);
	if (args[0] === "--install") {
		installDetektJar()
			.then(({ target, alreadyPresent }) => {
				console.info(`${alreadyPresent ? "Verified" : "Installed"} ${target}`);
			})
			.catch((error) => {
				console.error(error instanceof Error ? error.message : String(error));
				process.exitCode = 1;
			});
		return;
	}

	const files = mergeAwareDetektInputs(selectDetektInputs(args));
	if (files.length === 0) process.exit(0);
	const java = resolveJava();
	if (!java) {
		javaMissing();
		process.exit(0);
	}
	const jar = resolveDetektJar();
	if (!jar) {
		jarMissing();
		process.exit(0);
	}

	const result = spawnSync(java, detektArgs(jar, files), { stdio: "inherit" });
	if (result.error) {
		console.error(`Codacy detekt parity could not launch Java: ${result.error.message}`);
		process.exit(1);
	}
	process.exit(result.status ?? 1);
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) main();
