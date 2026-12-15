/**
 * Build and start the QA service (Rust) as a background process.
 * Skips if the service is already listening on its port.
 * Opt out by setting SKIP_QA_SERVICE=1.
 *
 * Usage:  node scripts/ensure-qa-service.mjs
 */
import { spawn, execSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createConnection } from "node:net";

if (process.env.SKIP_QA_SERVICE === "1") {
	process.exit(0);
}

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const qaServiceDir = resolve(__dirname, "../../qa-service");
const QA_HOST = process.env.QA_HOST ?? "127.0.0.1";
const QA_PORT = Number.parseInt(process.env.QA_PORT ?? "3004", 10);

function isPortOpen(host, port, timeoutMs = 2000) {
	return new Promise((resolveP) => {
		const sock = createConnection({ host, port, timeout: timeoutMs });
		sock.on("connect", () => {
			sock.destroy();
			resolveP(true);
		});
		sock.on("error", () => resolveP(false));
		sock.on("timeout", () => {
			sock.destroy();
			resolveP(false);
		});
	});
}

async function main() {
	if (await isPortOpen(QA_HOST, QA_PORT)) {
		console.info(`  qa-service already running on ${QA_HOST}:${QA_PORT}`);
		return;
	}

	// The ONNX models are gitignored — a fresh checkout has none, and the
	// service exits during model load before binding. Provision them first so
	// the dev workflow actually delivers a working QA widget.
	const requiredModels = [
		"models/embedder/model.onnx",
		"models/embedder/tokenizer.json",
		"models/qa/model.onnx",
		"models/qa/tokenizer.json",
	];
	const modelPath = (rel) => resolve(qaServiceDir, rel);
	const missing = requiredModels.filter((rel) => !existsSync(modelPath(rel)));
	if (missing.length > 0) {
		console.info("  Downloading QA ONNX models (first-time setup)...");
		try {
			execSync("node scripts/download-models-direct.mjs", {
				cwd: qaServiceDir,
				stdio: "inherit",
			});
		} catch {
			console.warn("  qa-service model download failed — QA widget will be unavailable");
			return;
		}
		const stillMissing = requiredModels.filter(
			(rel) => !existsSync(modelPath(rel)) || statSync(modelPath(rel)).size === 0,
		);
		if (stillMissing.length > 0) {
			console.warn(
				`  qa-service models incomplete (${stillMissing.join(", ")}) — QA widget will be unavailable`,
			);
			return;
		}
	}

	console.info("  Building qa-service (cargo build --release)...");
	try {
		execSync("cargo build --release", {
			cwd: qaServiceDir,
			stdio: "inherit",
		});
	} catch {
		console.warn("  qa-service build failed — QA widget will be unavailable");
		return;
	}

	console.info(`  Starting qa-service on ${QA_HOST}:${QA_PORT}...`);
	const child = spawn("cargo", ["run", "--release"], {
		cwd: qaServiceDir,
		stdio: "ignore",
		detached: true,
		env: {
			...process.env,
			QA_BIND: `${QA_HOST}:${QA_PORT}`,
		},
	});
	child.unref();

	for (let i = 0; i < 15; i++) {
		await new Promise((r) => setTimeout(r, 1000));
		if (await isPortOpen(QA_HOST, QA_PORT)) {
			console.info(`  qa-service ready on ${QA_HOST}:${QA_PORT}`);
			return;
		}
	}
	console.warn("  qa-service did not become ready in 15s — QA widget may be unavailable");
}

main().catch((err) => {
	console.warn("ensure-qa-service:", err);
});
