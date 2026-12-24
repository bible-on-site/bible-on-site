#!/usr/bin/env node
/**
 * Pre-commit Swift gates for the native iOS scaffold.
 *
 * `--format` runs the toolchain swift-format strict lint with the repository's
 * app-ios/.swift-format configuration, mirroring the macOS CI invocation while
 * narrowing the path list to staged files. `--swiftlint` runs strict SwiftLint
 * with the repository-root .swiftlint.yml contract. Both tools are optional
 * local accelerators: when the host has no usable toolchain the hook exits 0
 * and CI remains the authoritative gate.
 *
 * SwiftLint is version-sensitive because the repo pins 0.65.1 in CI. A local
 * binary is used only when `swiftlint --version` reports exactly that version;
 * otherwise the hook skips rather than turning version drift into a false
 * local failure. Set BIBLE_ON_SITE_SWIFTLINT or BIBLE_ON_SITE_SWIFT_FORMAT to
 * an executable path when the tool is not on PATH.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SWIFTLINT_PIN = "0.65.1";

const TRIGGER_FILES = new Set([
	".swiftlint.yml",
	"app-ios/.swift-format",
	"devops/precommit-swift.mjs",
]);
const EXCLUDED_SWIFT_SEGMENTS = new Set(["build", ".build", ".swiftpm"]);

/** Tracked Swift inputs beneath app-ios, with generated/build trees excluded. */
export function collectTrackedSwiftFiles() {
	const result = spawnSync("git", ["ls-files", "-z", "app-ios"], {
		encoding: "utf8",
	});
	if (result.status !== 0) return [];
	return result.stdout
		.split("\0")
		.filter(Boolean)
		.filter((file) => file.endsWith(".swift"))
		.filter(
			(file) =>
				!file.split("/").some((segment) => EXCLUDED_SWIFT_SEGMENTS.has(segment)),
		)
		.sort();
}

/**
 * Select lint inputs from pre-commit argv. A tool/config contract change can
 * affect every Swift file, so those triggers scan the full tracked tree; an
 * ordinary Swift commit stays narrowed to the staged paths.
 */
export function selectSwiftInputs(
	inputs,
	collectAll = collectTrackedSwiftFiles,
	fileExists = existsSync,
) {
	const normalized = inputs.map((file) => file.replace(/\\/g, "/"));
	if (normalized.some((file) => TRIGGER_FILES.has(file))) return collectAll();
	return [
		...new Set(
			normalized.filter(
				(file) =>
					/^app-ios\/.*\.swift$/.test(file) &&
					!file.split("/").some((segment) => EXCLUDED_SWIFT_SEGMENTS.has(segment)) &&
					fileExists(file),
			),
		),
	];
}

/** Exact argv contract for one mode, rooted at the repository checkout. */
export function swiftLintArgs(mode, files, root = process.cwd()) {
	if (mode === "--format") {
		return [
			"lint",
			"--strict",
			"--recursive",
			"--parallel",
			"--configuration",
			resolve(root, "app-ios/.swift-format"),
			...files,
		];
	}
	return [
		"lint",
		"--strict",
		"--no-cache",
		"--config",
		resolve(root, ".swiftlint.yml"),
		...files,
	];
}

export function isPinnedSwiftlintVersion(output) {
	return output.trim() === SWIFTLINT_PIN;
}

export function hasSourcekitRuntimeFailure(output) {
	return (
		output.includes("Loading sourcekitdInProc.dll failed") ||
		output.includes("sourcekitdInProc.dll: GetLastError=126")
	);
}

function prependPath(env, dirs) {
	const key = Object.keys(env).find((name) => name.toLowerCase() === "path") ?? "PATH";
	return {
		...env,
		[key]: [...dirs, env[key]].filter(Boolean).join(delimiter),
	};
}

function directoryNames(path) {
	try {
		return readdirSync(path, { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name);
	} catch {
		return [];
	}
}

function compareToolchainNamesDescending(left, right) {
	const versionParts = (name) =>
		name
			.split("+")[0]
			.split(".")
			.map((part) => Number.parseInt(part, 10) || 0);
	const leftParts = versionParts(left);
	const rightParts = versionParts(right);
	for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index++) {
		const difference = (rightParts[index] ?? 0) - (leftParts[index] ?? 0);
		if (difference !== 0) return difference;
	}
	return 0;
}

/**
 * Locate the standard Windows Swift installation and build the PATH contract
 * SwiftLint needs: the matching toolchain bin (sourcekitdInProc.dll) plus the
 * separate runtime bin carrying its Swift runtime DLL dependencies.
 */
export function findWindowsSwiftInstall(env = process.env) {
	const roots = new Set();
	if (env.LOCALAPPDATA) roots.add(join(env.LOCALAPPDATA, "Programs", "Swift"));
	if (env.ProgramFiles) roots.add(join(env.ProgramFiles, "Swift"));
	roots.add("C:\\Program Files\\Swift");

	for (const root of roots) {
		for (const toolchain of directoryNames(join(root, "Toolchains")).sort(
			compareToolchainNamesDescending,
		)) {
			const toolchainBin = join(root, "Toolchains", toolchain, "usr", "bin");
			const swiftFormat = join(toolchainBin, "swift-format.exe");
			const runtimeVersion = toolchain.split("+")[0];
			const runtimeBin = join(root, "Runtimes", runtimeVersion, "usr", "bin");
			if (!existsSync(swiftFormat) || !existsSync(runtimeBin)) continue;
			return {
				swiftFormat,
				toolchainBin,
				runtimeBin,
				env: prependPath(env, [toolchainBin, runtimeBin]),
			};
		}
	}
	return null;
}

function probe(command, args, env) {
	const result = spawnSync(command, args, {
		env,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	});
	return {
		launchError: result.error,
		ok: !result.error && result.status === 0,
		output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim(),
	};
}

function firstWorking(candidates) {
	for (const candidate of candidates) {
		const result = probe(candidate.executable, ["--version"], candidate.env);
		if (result.ok) return candidate;
	}
	return null;
}

function resolveSwiftFormat(env = process.env, platform = process.platform) {
	const windowsInstall = platform === "win32" ? findWindowsSwiftInstall(env) : null;
	const effectiveEnv = windowsInstall?.env ?? env;
	const candidates = [];
	if (env.BIBLE_ON_SITE_SWIFT_FORMAT) {
		candidates.push({ executable: env.BIBLE_ON_SITE_SWIFT_FORMAT, env: effectiveEnv });
	}
	if (windowsInstall) {
		candidates.push({ executable: windowsInstall.swiftFormat, env: effectiveEnv });
	}
	if (platform === "darwin") {
		const found = probe("xcrun", ["--find", "swift-format"], env);
		if (found.ok && found.output) {
			candidates.push({ executable: found.output.split(/\r?\n/)[0], env });
		}
	}
	candidates.push({
		executable: platform === "win32" ? "swift-format.exe" : "swift-format",
		env: effectiveEnv,
	});
	return firstWorking(candidates);
}

function resolveSwiftlint(env = process.env, platform = process.platform) {
	const windowsInstall = platform === "win32" ? findWindowsSwiftInstall(env) : null;
	const effectiveEnv = windowsInstall?.env ?? env;
	const candidates = [];
	if (env.BIBLE_ON_SITE_SWIFTLINT) {
		candidates.push({ executable: env.BIBLE_ON_SITE_SWIFTLINT, env: effectiveEnv });
	}
	candidates.push({
		executable: platform === "win32" ? "swiftlint.exe" : "swiftlint",
		env: effectiveEnv,
	});

	const versions = [];
	for (const candidate of candidates) {
		const result = probe(candidate.executable, ["--version"], candidate.env);
		if (!result.ok) continue;
		if (isPinnedSwiftlintVersion(result.output)) return candidate;
		versions.push(result.output || "unknown");
	}
	return { incompatibleVersions: versions };
}

function printResult(result) {
	if (result.stdout) process.stdout.write(result.stdout);
	if (result.stderr) process.stderr.write(result.stderr);
}

function usage() {
	console.error("usage: node devops/precommit-swift.mjs (--format|--swiftlint) [files...]");
	process.exit(2);
}

function main() {
	const [mode, ...inputs] = process.argv.slice(2);
	if (mode !== "--format" && mode !== "--swiftlint") usage();
	const files = selectSwiftInputs(inputs);
	if (files.length === 0) process.exit(0);

	const tool = mode === "--format" ? resolveSwiftFormat() : resolveSwiftlint();
	if (!tool || tool.incompatibleVersions) {
		if (tool?.incompatibleVersions?.length) {
			console.info(
				`Skipping ${mode === "--format" ? "swift-format" : "SwiftLint"} — local version ${tool.incompatibleVersions[0]} does not match pinned ${SWIFTLINT_PIN}.`,
			);
		} else {
			console.info(
				`Skipping ${mode === "--format" ? "swift-format" : "SwiftLint"} — toolchain not installed.`,
			);
		}
		process.exit(0);
	}

	const result = spawnSync(tool.executable, swiftLintArgs(mode, files), {
		env: tool.env,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
	});
	printResult(result);
	const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
	if (result.error) {
		console.info(
			`Skipping ${mode === "--format" ? "swift-format" : "SwiftLint"} — executable failed to launch: ${result.error.message}`,
		);
		process.exit(0);
	}
	if (process.platform === "win32" && hasSourcekitRuntimeFailure(output)) {
		console.info(
			"Skipping SwiftLint — the Windows Swift runtime is incomplete; install the matching Swift toolchain/runtime.",
		);
		process.exit(0);
	}
	process.exit(result.status ?? 1);
}

if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) main();
