/**
 * Build and start the local Phase 0 QA service (Rust) as a background process.
 * Skips when the service is already healthy on its port.
 * Opt out by setting SKIP_QA_SERVICE=1.
 *
 * Usage:  node scripts/ensure-qa-service.mjs
 */
import { spawn, spawnSync } from "node:child_process";
import {
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	readFileSync,
} from "node:fs";
import { createConnection } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = fileURLToPath(new URL(".", import.meta.url));
const qaServiceDir = resolve(scriptDir, "../../qa-service");
const websiteDir = resolve(scriptDir, "..");
const QA_HOST = process.env.QA_HOST ?? "127.0.0.1";
const QA_PORT = parseQaPort(process.env.QA_PORT);
const STARTUP_TIMEOUT_MS = 15_000;
const HEALTH_PATH = "/health/ready";

export function parseQaPort(raw) {
	const port = Number.parseInt(raw ?? "3004", 10);
	return Number.isSafeInteger(port) && port > 0 && port <= 65535 ? port : null;
}

function isPortOpen(host, port, timeoutMs = 1000) {
	return new Promise((resolvePromise) => {
		const socket = createConnection({ host, port, timeout: timeoutMs });
		socket.on("connect", () => {
			socket.destroy();
			resolvePromise(true);
		});
		socket.on("error", () => resolvePromise(false));
		socket.on("timeout", () => {
			socket.destroy();
			resolvePromise(false);
		});
	});
}

async function isHealthy(timeoutMs = 1000) {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetch(
			`http://${QA_HOST}:${QA_PORT}${HEALTH_PATH}`,
			{ signal: controller.signal },
		);
		return response.ok;
	} catch {
		return false;
	} finally {
		clearTimeout(timeout);
	}
}

function delay(ms) {
	return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function waitForHealthy(timeoutMs = STARTUP_TIMEOUT_MS) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (await isHealthy()) return true;
		await delay(250);
	}
	return isHealthy();
}

export function resolveCargoTargetDir(serviceDir, configured) {
	if (!configured) return resolve(serviceDir, "target");
	// Git Bash exports MSYS paths such as /c/Users/... to some shells. Cargo
	// and Node are native Windows processes, so normalize that drive form
	// before path.resolve would treat it as a relative "c" directory.
	const normalized =
		process.platform === "win32"
			? configured.replace(/^\/([a-zA-Z])(?=\/|$)/, (_, drive) =>
					`${drive.toUpperCase()}:/`,
				)
			: configured;
	return resolve(serviceDir, normalized);
}

export function qaServiceBinaryPath(targetDir, platform = process.platform) {
	return resolve(
		targetDir,
		"release",
		platform === "win32" ? "qa-service.exe" : "qa-service",
	);
}

function runStep(command, args) {
	const result = spawnSync(command, args, {
		cwd: qaServiceDir,
		stdio: "inherit",
	});
	if (result.error) {
		console.warn(
			`  qa-service could not run ${command}: ${result.error.message}`,
		);
		return false;
	}
	return result.status === 0;
}

function logTail(logPath) {
	if (!existsSync(logPath)) return "";
	const content = readFileSync(logPath, "utf8");
	return content.slice(-4000).trim();
}

async function main() {
	if (process.env.SKIP_QA_SERVICE === "1") return;
	if (QA_PORT == null) {
		console.warn(`  qa-service invalid QA_PORT: ${process.env.QA_PORT}`);
		return;
	}
	if (await isHealthy()) {
		console.info(`  qa-service already healthy on ${QA_HOST}:${QA_PORT}`);
		return;
	}

	if (await isPortOpen(QA_HOST, QA_PORT)) {
		// A previous service instance may still be starting. Do not spawn a
		// duplicate; if it never becomes ready, surface the log instead of
		// leaving the widget to fail silently.
		console.info(
			`  qa-service port ${QA_PORT} is occupied; waiting for readiness...`,
		);
		if (await waitForHealthy()) {
			console.info(`  qa-service became ready on ${QA_HOST}:${QA_PORT}`);
		} else {
			console.warn(
				`  qa-service port ${QA_PORT} is occupied by an unready process — QA widget will be unavailable`,
			);
		}
		return;
	}

	console.info("  Building qa-service (cargo build --release --locked)...");
	if (!runStep("cargo", ["build", "--release", "--locked"])) {
		console.warn("  qa-service build failed — QA widget will be unavailable");
		return;
	}

	const targetDir = resolveCargoTargetDir(
		qaServiceDir,
		process.env.CARGO_TARGET_DIR,
	);
	const binary = qaServiceBinaryPath(targetDir);
	if (!existsSync(binary)) {
		console.warn(
			`  qa-service binary missing at ${binary} — QA widget will be unavailable`,
		);
		return;
	}

	const logPath = resolve(targetDir, "qa-service.log");
	mkdirSync(targetDir, { recursive: true });
	const logFd = openSync(logPath, "a");
	let child;
	try {
		console.info(`  Starting qa-service on ${QA_HOST}:${QA_PORT}...`);
		child = spawn(binary, [], {
			// The service resolves .dev.env from its cwd. Give it the website's
			// directory so QA and the reader always share the same DB_URL.
			cwd: websiteDir,
			stdio: ["ignore", logFd, logFd],
			detached: true,
			env: {
				...process.env,
				QA_BIND: `${QA_HOST}:${QA_PORT}`,
			},
		});
		child.on("error", (error) => {
			console.warn(`  qa-service start failed: ${error.message}`);
		});
		child.unref();
	} finally {
		closeSync(logFd);
	}

	if (await waitForHealthy()) {
		console.info(
			`  qa-service ready (pid ${child.pid}); logs: ${logPath}`,
		);
		return;
	}

	console.warn(
		`  qa-service did not become ready within ${STARTUP_TIMEOUT_MS / 1000}s — QA widget will be unavailable`,
	);
	const tail = logTail(logPath);
	if (tail) {
		console.warn(`  qa-service log tail:\n${tail}`);
	}
}

// Only run when invoked as a script — tests import the pure helpers above.
const invokedAsScript =
	process.argv[1] != null &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedAsScript) {
	main().catch((error) => {
		console.warn("ensure-qa-service:", error);
	});
}
