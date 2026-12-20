import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const MIN_JAVA_MAJOR = 25;

const FIREBASE_ARGS = [
	"emulators:start",
	"--project",
	"tanah-al-haperek",
	"--only",
	"auth,firestore",
];

export function parseJavaMajor(output) {
	const match = /version "([0-9]+)(?:\.([0-9]+))?[^"]*"/.exec(output);
	if (!match) {
		return null;
	}
	const major = Number(match[1]);
	return major === 1 ? Number(match[2] ?? 0) : major;
}

function javaBinaryName(platform) {
	return platform === "win32" ? "java.exe" : "java";
}

function javaBinary(home, platform) {
	return join(home, "bin", javaBinaryName(platform));
}

function javaMajorAtHome(home, { platform, spawnSyncImpl, env }) {
	const result = spawnSyncImpl(javaBinary(home, platform), ["-version"], {
		encoding: "utf8",
		env,
	});
	if (result.error || result.status !== 0) {
		return null;
	}
	return parseJavaMajor(`${result.stdout ?? ""}\n${result.stderr ?? ""}`);
}

function pathJavaMajor({ spawnSyncImpl, env }) {
	const result = spawnSyncImpl("java", ["-version"], { encoding: "utf8", env });
	if (result.error || result.status !== 0) {
		return null;
	}
	return parseJavaMajor(`${result.stdout ?? ""}\n${result.stderr ?? ""}`);
}

export function javaInstallationRoots({
	platform = process.platform,
	env = process.env,
	homeDir = homedir(),
} = {}) {
	if (platform === "win32") {
		const localAppData = env.LOCALAPPDATA ?? join(homeDir, "AppData", "Local");
		return [
			[join(localAppData, "Java"), ""],
			[join(env.ProgramFiles ?? "C:\\Program Files", "Java"), ""],
			[join(env.ProgramFiles ?? "C:\\Program Files", "Microsoft"), ""],
			[join(env.ProgramFiles ?? "C:\\Program Files", "Eclipse Adoptium"), ""],
		];
	}
	if (platform === "darwin") {
		return [
			["/Library/Java/JavaVirtualMachines", join("Contents", "Home")],
			[join(homeDir, "Library", "Java", "JavaVirtualMachines"), join("Contents", "Home")],
		];
	}
	return [["/usr/lib/jvm", ""]];
}

export function discoverJavaHomes({
	platform = process.platform,
	env = process.env,
	homeDir = homedir(),
	installationRoots = javaInstallationRoots({ platform, env, homeDir }),
} = {}) {
	const homes = [];
	for (const [root, suffix] of installationRoots) {
		if (!existsSync(root)) {
			continue;
		}
		for (const entry of readdirSync(root, { withFileTypes: true })) {
			if (!entry.isDirectory()) {
				continue;
			}
			const home = join(root, entry.name, suffix);
			if (existsSync(javaBinary(home, platform))) {
				homes.push(home);
			}
		}
	}
	return homes.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
}

export function selectFirebaseJava({
	env = process.env,
	platform = process.platform,
	homeDir = homedir(),
	spawnSyncImpl = spawnSync,
	installationRoots,
} = {}) {
	const versionAtHome = (home) =>
		javaMajorAtHome(home, { platform, spawnSyncImpl, env });
	if (env.FIREBASE_JAVA_HOME) {
		const major = versionAtHome(env.FIREBASE_JAVA_HOME);
		if (major === null) {
			throw new Error(
				`FIREBASE_JAVA_HOME=${env.FIREBASE_JAVA_HOME} does not contain a runnable Java binary`,
			);
		}
		if (major < MIN_JAVA_MAJOR) {
			throw new Error(
				`FIREBASE_JAVA_HOME=${env.FIREBASE_JAVA_HOME} is Java ${major}; firebase-tools 16 requires Java ${MIN_JAVA_MAJOR} or newer`,
			);
		}
		return {
			home: env.FIREBASE_JAVA_HOME,
			major,
			source: "FIREBASE_JAVA_HOME",
		};
	}

	const pathMajor = pathJavaMajor({ spawnSyncImpl, env });
	if (pathMajor !== null && pathMajor >= MIN_JAVA_MAJOR) {
		return { home: null, major: pathMajor, source: "PATH" };
	}

	if (env.JAVA_HOME) {
		const major = versionAtHome(env.JAVA_HOME);
		if (major !== null && major >= MIN_JAVA_MAJOR) {
			return { home: env.JAVA_HOME, major, source: "JAVA_HOME" };
		}
	}

	for (const home of discoverJavaHomes({
		platform,
		env,
		homeDir,
		installationRoots,
	})) {
		const major = versionAtHome(home);
		if (major !== null && major >= MIN_JAVA_MAJOR) {
			return { home, major, source: "installed JDK" };
		}
	}

	throw new Error(
		`firebase-tools 16 requires Java ${MIN_JAVA_MAJOR} or newer. ` +
			"Install a JDK without replacing Android's JDK, or set FIREBASE_JAVA_HOME to it.",
	);
}

export function pathEnvironmentKey(env, platform = process.platform) {
	if (platform !== "win32") {
		return "PATH";
	}
	return Object.keys(env).find((key) => key.toLowerCase() === "path") ?? "PATH";
}

export function firebaseJavaEnv(
	selection,
	env = process.env,
	platform = process.platform,
) {
	const childEnv = { ...env };
	if (!selection.home) {
		return childEnv;
	}
	childEnv.JAVA_HOME = selection.home;
	const pathKey = pathEnvironmentKey(childEnv, platform);
	childEnv[pathKey] = [
		join(selection.home, "bin"),
		childEnv[pathKey] ?? "",
	]
		.filter(Boolean)
		.join(delimiter);
	return childEnv;
}

function main() {
	let selection;
	try {
		selection = selectFirebaseJava();
	} catch (error) {
		console.error(`Firebase emulators: ${error.message}`);
		process.exitCode = 1;
		return;
	}
	const childEnv = firebaseJavaEnv(selection);
	const selected = selection.home ?? "PATH";
	const source = selection.home ? ` (${selection.source})` : "";
	console.log(
		`Firebase emulators: using Java ${selection.major} from ${selected}${source}`,
	);
	const root = fileURLToPath(new URL(".", import.meta.url));
	const firebaseCli = fileURLToPath(
		new URL("./node_modules/firebase-tools/lib/bin/firebase.js", import.meta.url),
	);
	const child = spawn(
		process.execPath,
		[firebaseCli, ...FIREBASE_ARGS, ...process.argv.slice(2)],
		{ cwd: root, env: childEnv, stdio: "inherit" },
	);
	child.on("error", (error) => {
		console.error(`Failed to start Firebase emulators: ${error.message}`);
		process.exitCode = 1;
	});
	child.on("exit", (code, signal) => {
		if (signal) {
			process.exitCode = 1;
			return;
		}
		process.exitCode = code ?? 1;
	});
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main();
}
