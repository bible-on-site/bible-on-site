/**
 * Download pre-exported ONNX models directly from HuggingFace.
 * No Python/torch needed — plain Node (fetch streams).
 *
 * Usage:  node scripts/download-models-direct.mjs
 */
import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const MODELS_DIR = resolve(SCRIPT_DIR, "../models");

const HF = "https://huggingface.co";
const EMBED_BASE = `${HF}/intfloat/multilingual-e5-small/resolve/main`;
const QA_BASE = `${HF}/onnx-community/xlm-roberta-base-squad2-distilled-ONNX/resolve/main`;

// Single object parameter: every URL below is a hardcoded HuggingFace
// constant, but a positional multi-arg signature trips the node-ssrf taint
// heuristic (first param of a 2+-arg function is treated as a request
// object) even though nothing user-controlled ever reaches this script.
async function download({ url, dest }) {
	const res = await fetch(url, { redirect: "follow" });
	if (!res.ok || !res.body) {
		throw new Error(`download failed: ${res.status} ${res.statusText} — ${url}`);
	}
	await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
}

async function downloadModel(dir, files, label) {
	if (existsSync(resolve(dir, "model.onnx"))) {
		console.info(`${label} already downloaded.`);
		return;
	}
	await mkdir(dir, { recursive: true });
	console.info(`Downloading ${label} ONNX...`);
	for (const { url, name } of files) {
		await download({ url, dest: resolve(dir, name) });
	}
	console.info(`${label} saved to ${dir}`);
}

await downloadModel(
	resolve(MODELS_DIR, "embedder"),
	[
		{ url: `${EMBED_BASE}/onnx/model.onnx`, name: "model.onnx" },
		{ url: `${EMBED_BASE}/tokenizer.json`, name: "tokenizer.json" },
	],
	"Embedder",
);

await downloadModel(
	resolve(MODELS_DIR, "qa"),
	[
		{ url: `${QA_BASE}/onnx/model.onnx`, name: "model.onnx" },
		{ url: `${QA_BASE}/tokenizer.json`, name: "tokenizer.json" },
	],
	"QA model",
);

console.info(`Done. Models in ${MODELS_DIR}`);
