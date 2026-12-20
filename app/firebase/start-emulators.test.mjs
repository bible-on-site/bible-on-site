import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import {
	discoverJavaHomes,
	firebaseJavaEnv,
	parseJavaMajor,
	pathEnvironmentKey,
	selectFirebaseJava,
} from "./start-emulators.mjs";

const PLATFORM = process.platform;
const JAVA_EXE = PLATFORM === "win32" ? "java.exe" : "java";

function withTempRoot(fn) {
	const root = mkdtempSync(join(tmpdir(), "firebase-java-"));
	try {
		return fn(root);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

function makeJavaHome(root, name) {
	const home = join(root, name);
	mkdirSync(join(home, "bin"), { recursive: true });
	writeFileSync(join(home, "bin", JAVA_EXE), "");
	return home;
}

function javaBinary(home) {
	return join(home, "bin", JAVA_EXE);
}

function javaOutput(major) {
	const version = major === 8 ? "1.8.0_462" : `${major}.0.5`;
	return {
		status: 0,
		stdout: "",
		stderr: `openjdk version "${version}" 2026-11-18 LTS\n`,
	};
}

function missingJava() {
	return { error: new Error("missing"), status: null, stdout: "", stderr: "" };
}

function spawnRouter({ pathResult = missingJava(), homes = new Map() } = {}) {
	return (binary) => {
		if (binary === "java") {
			return pathResult;
		}
		return homes.get(binary) ?? missingJava();
	};
}

test("parseJavaMajor reads modern and legacy Java version output", () => {
	assert.equal(parseJavaMajor('openjdk version "25.0.5" 2026-11-18 LTS'), 25);
	assert.equal(parseJavaMajor('java version "1.8.0_462"'), 8);
	assert.equal(parseJavaMajor("not java"), null);
});

test("pathEnvironmentKey preserves the existing Windows Path casing", () => {
	assert.equal(pathEnvironmentKey({ Path: "C:\\Windows" }, "win32"), "Path");
	assert.equal(pathEnvironmentKey({ PATH: "/bin" }, "linux"), "PATH");
});

test("FIREBASE_JAVA_HOME wins and is prepended only to the child environment", () => {
	withTempRoot((root) => {
		const home25 = makeJavaHome(root, "jdk-25");
		const env = {
			FIREBASE_JAVA_HOME: home25,
			JAVA_HOME: join(root, "android-jdk-21"),
			PATH: join(root, "old-bin"),
		};
		const selection = selectFirebaseJava({
			env,
			platform: PLATFORM,
			spawnSyncImpl: spawnRouter({
				pathResult: javaOutput(21),
				homes: new Map([[javaBinary(home25), javaOutput(25)]]),
			}),
			installationRoots: [],
		});
		assert.deepEqual(selection, {
			home: home25,
			major: 25,
			source: "FIREBASE_JAVA_HOME",
		});
		const childEnv = firebaseJavaEnv(selection, env, PLATFORM);
		assert.equal(childEnv.JAVA_HOME, home25);
		assert.equal(childEnv.PATH.split(delimiter)[0], join(home25, "bin"));
		assert.equal(env.PATH, join(root, "old-bin"));
	});
});

test("a Java 25 PATH needs no environment override", () => {
	const selection = selectFirebaseJava({
		env: { JAVA_HOME: "/android-jdk-21" },
		platform: PLATFORM,
		spawnSyncImpl: spawnRouter({ pathResult: javaOutput(25) }),
		installationRoots: [],
	});
	assert.deepEqual(selection, { home: null, major: 25, source: "PATH" });
	assert.deepEqual(firebaseJavaEnv(selection, { PATH: "/bin" }, PLATFORM), {
		PATH: "/bin",
	});
});

test("an installed JDK 25 is discovered when Android's Java 21 is active", () => {
	withTempRoot((root) => {
		const installs = join(root, "installs");
		mkdirSync(installs, { recursive: true });
		const home25 = makeJavaHome(installs, "jdk-25.0.5.1+1");
		const home21 = makeJavaHome(root, "jdk-21");
		const selection = selectFirebaseJava({
			env: { JAVA_HOME: home21, PATH: join(root, "jdk-21", "bin") },
			platform: PLATFORM,
			spawnSyncImpl: spawnRouter({
				pathResult: javaOutput(21),
				homes: new Map([
					[javaBinary(home21), javaOutput(21)],
					[javaBinary(home25), javaOutput(25)],
				]),
			}),
			installationRoots: [[installs, ""]],
		});
		assert.deepEqual(selection, {
			home: home25,
			major: 25,
			source: "installed JDK",
		});
	});
});

test("discovery returns newest-looking installation names first", () => {
	withTempRoot((root) => {
		const older = makeJavaHome(root, "jdk-25.0.1");
		const newer = makeJavaHome(root, "jdk-25.0.10");
		assert.deepEqual(
			discoverJavaHomes({
				platform: PLATFORM,
				installationRoots: [[root, ""]],
			}),
			[newer, older],
		);
	});
});

test("discovery follows symlinked JDK registrations", () => {
	withTempRoot((root) => {
		const target = makeJavaHome(root, "jdk-25-target");
		const installs = join(root, "installs");
		mkdirSync(installs, { recursive: true });
		const link = join(installs, "openjdk-25.jdk");
		symlinkSync(target, link, "junction");
		assert.deepEqual(
			discoverJavaHomes({
				platform: PLATFORM,
				installationRoots: [[installs, ""]],
			}),
			[link],
		);
	});
});

test("an explicitly selected older JDK fails instead of falling through", () => {
	withTempRoot((root) => {
		const home21 = makeJavaHome(root, "jdk-21");
		assert.throws(
			() =>
				selectFirebaseJava({
					env: { FIREBASE_JAVA_HOME: home21 },
					platform: PLATFORM,
					spawnSyncImpl: spawnRouter({
						homes: new Map([[javaBinary(home21), javaOutput(21)]]),
					}),
					installationRoots: [],
				}),
			/requires Java 25 or newer/,
		);
	});
});

test("missing Java 25 fails with the dedicated override guidance", () => {
	assert.throws(
		() =>
			selectFirebaseJava({
				env: {},
				platform: PLATFORM,
				spawnSyncImpl: spawnRouter(),
				installationRoots: [],
			}),
		/FIREBASE_JAVA_HOME/,
	);
});
