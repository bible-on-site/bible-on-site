#!/usr/bin/env node
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SOURCE = "https://bible-on-site-assets.s3.il-central-1.amazonaws.com";
const LEGACY_MODE = "pass-through";
const MANAGED_MODE = "managed-s3-cors";
const MODES = [LEGACY_MODE, MANAGED_MODE];
const MP3_SAMPLE = "recordings/100_record.mp3";
const OPUS_SAMPLE = "recordings/opus-24k/360211705d56187e693e3231d66dee6b3b663af16670468b8a3bb5d29ba84bfd.ogg";
const SAMPLE_KEYS = ["authors/high-res/1.jpg", MP3_SAMPLE, "blessing/blessing-poster.webp", "generated/calendar-pdf/manifest.json"];
const HEADERS = ["content-type", "content-encoding", "cache-control", "etag", "content-range", "accept-ranges", "access-control-allow-origin", "access-control-allow-methods", "access-control-allow-headers", "access-control-expose-headers"];
const VIEWER_ORIGIN = "https://xn--febl3a.co.il";
const MAX_AUDIO_SAMPLE_BYTES = 4 * 1024 * 1024;
const INVALID_VERSION_QUERY = "?versionId=assets-cdn-invalid-version";
const REJECTED_VERSION_STATUSES = [400, 403, 404];

function cases(mode) {
	const keys = mode === MANAGED_MODE ? [...SAMPLE_KEYS, OPUS_SAMPLE] : SAMPLE_KEYS;
	const checks = keys.flatMap((key) => [
		{ name: "metadata", key, method: "HEAD", status: 200 },
		{ name: "range without Origin", key, headers: { Range: "bytes=0-31" }, status: 206 },
		{ name: "range with Origin", key, headers: { Range: "bytes=0-31", Origin: VIEWER_ORIGIN }, status: 206 },
		{ name: "preflight", key, method: "OPTIONS", headers: { Origin: VIEWER_ORIGIN, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "range" }, status: 200 },
	]);

	const versionCheck = { key: SAMPLE_KEYS[0], method: "HEAD", query: INVALID_VERSION_QUERY };
	if (mode === MANAGED_MODE) {
		for (const [key, mime] of [[MP3_SAMPLE, "audio/mpeg"], [OPUS_SAMPLE, "audio/ogg"]]) {
			checks.push(
				{ name: "audio seek with Origin", key, headers: { Range: "bytes=65536-65567", Origin: VIEWER_ORIGIN }, status: 206 },
				{ name: "full audio download", key, headers: { "User-Agent": "Python-urllib/3.15" }, status: 200, maxBytes: MAX_AUDIO_SAMPLE_BYTES, mime },
			);
		}
		checks.push({ ...versionCheck, name: "query stripping", status: 200, strippedQuery: true });
	} else {
		checks.push({ ...versionCheck, name: "query forwarding", rejectedQuery: true });
	}

	const missing = `assets-cdn-check-missing-${Date.now()}`;
	checks.push({ name: "missing object first", key: missing, missing: true }, { name: "missing object repeated", key: missing, missing: true });
	return checks;
}

async function readAudioSample(response, maxBytes) {
	const chunks = [];
	let size = 0;
	for await (const chunk of response.body) {
		size += chunk.byteLength;
		if (size > maxBytes) throw new RangeError("Full audio sample exceeds its download limit");
		chunks.push(chunk);
	}
	return Buffer.concat(chunks, size);
}

async function probe(origin, check, fetcher) {
	const key = check.key.split("/").map(encodeURIComponent).join("/");
	const response = await fetcher(new URL(`/${key}${check.query ?? ""}`, origin), {
		method: check.method ?? "GET", headers: check.headers, redirect: "manual", signal: AbortSignal.timeout(15_000),
	});
	let bytes;
	if ((check.status === 206 || check.maxBytes) && response.status !== check.status) {
		// Avoid downloading an unexpected response, including when Range is ignored.
		await response.body?.cancel();
		bytes = Buffer.alloc(0);
	} else if (check.maxBytes) {
		bytes = await readAudioSample(response, check.maxBytes);
	} else bytes = Buffer.from(await response.arrayBuffer());
	return { status: response.status, headers: Object.fromEntries(HEADERS.map((name) => [name, response.headers.get(name)])), age: response.headers.get("age"), edgeId: response.headers.get("x-amz-cf-id"), cache: response.headers.get("x-cache"), bytes: bytes.length, hash: createHash("sha256").update(bytes).digest("hex") };
}

export function compareAsset(base, candidate, check) {
	const failures = [];
	if (base.edgeId) failures.push("Source already transits CloudFront");
	if (!candidate.edgeId) failures.push("Candidate did not transit CloudFront");
	if (candidate.age !== null || /hit/i.test(candidate.cache ?? "")) failures.push("Candidate has cache evidence; caching must remain disabled");
	if (base.status !== candidate.status) failures.push(`Status drift: ${candidate.status} != ${base.status}`);
	if (check.status && base.status !== check.status) failures.push(`Source sample needs status ${check.status}, got ${base.status}`);
	if (check.missing && ![403, 404].includes(base.status)) failures.push("Source missing-object request was not rejected");
	if (check.rejectedQuery && !REJECTED_VERSION_STATUSES.includes(base.status)) failures.push("Source did not reject the invalid version query; forwarding is unproven");
	// S3 error documents include request-specific IDs. Compare status and cache
	// evidence for errors; compare headers and exact range bytes for successes.
	if (base.status < 400 && candidate.status < 400) {
		for (const name of HEADERS) if (base.headers[name] !== candidate.headers[name]) failures.push(`Header drift: ${name}`);
		if (base.hash !== candidate.hash) failures.push("Response bytes differ");
		if (check.status === 206) {
			const range = check.headers.Range.slice("bytes=".length);
			const contentRange = candidate.headers["content-range"] ?? "";
			if (base.bytes !== 32 || candidate.bytes !== 32 || !contentRange.startsWith("bytes " + range + "/") || !/^bytes \d+-\d+\/\d+$/.test(contentRange)) {
				failures.push("Invalid 32-byte range response");
			}
		}
		if (check.mime && (base.bytes === 0 || candidate.bytes === 0 || base.headers["content-type"] !== check.mime || candidate.headers["content-type"] !== check.mime)) {
			failures.push(`Expected nonempty ${check.mime} download`);
		}
		if (check.headers?.Origin && !["*", check.headers.Origin].includes(base.headers["access-control-allow-origin"])) failures.push("Source CORS does not permit the viewer origin");
		if (check.method === "OPTIONS") {
			const methods = (base.headers["access-control-allow-methods"] ?? "").split(",").map((value) => value.trim().toUpperCase());
			const headers = (base.headers["access-control-allow-headers"] ?? "").split(",").map((value) => value.trim().toLowerCase());
			if (!methods.includes("GET") || (!headers.includes("*") && !headers.includes("range"))) failures.push("Source preflight does not permit GET with Range");
		}
	}
	return failures;
}

/** Read-only range probes. Managed mode also downloads two bounded audio samples. */
export async function checkAssets(candidate, { source = SOURCE, fetcher = fetch, mode = LEGACY_MODE } = {}) {
	if (!MODES.includes(mode)) throw new Error(`Unknown compatibility mode: ${mode}`);
	const results = [];
	for (const check of cases(mode)) {
		try {
			const base = await probe(source, check.strippedQuery ? { ...check, query: undefined } : check, fetcher);
			const edge = await probe(candidate, check, fetcher);
			const failures = compareAsset(base, edge, check);
			let sourceVersionStatus;
			if (check.strippedQuery) {
				sourceVersionStatus = (await probe(source, check, fetcher)).status;
				if (!REJECTED_VERSION_STATUSES.includes(sourceVersionStatus)) failures.push("Source did not reject the invalid version query; stripping is unproven");
			}
			results.push({
				name: check.name,
				key: check.key,
				ok: failures.length === 0,
				baseStatus: base.status,
				candidateStatus: edge.status,
				...(check.strippedQuery && { sourceVersionStatus }),
				xCache: edge.cache,
				age: edge.age,
				failures,
			});
		} catch (error) {
			results.push({ name: check.name, key: check.key, ok: false, failures: [`Probe failed: ${error.name}`] });
		}
	}
	return { generatedAt: new Date().toISOString(), source, candidate, ok: results.every((result) => result.ok), results };
}

export async function main(args = process.argv.slice(2), { run = checkAssets, write = console.log } = {}) {
	const mode = args.length === 4 && args[2] === "--mode" ? args[3] : undefined;
	if (args[0] !== "--candidate" || (args.length !== 2 && !MODES.includes(mode))) throw new Error(`Usage: node devops/assets-cdn-check.mjs --candidate https://DISTRIBUTION.cloudfront.net [--mode ${MODES.join("|")}]`);
	const url = new URL(args[1]);
	if (url.protocol !== "https:" || !url.hostname.endsWith(".cloudfront.net") || url.username || url.password || url.port || url.pathname !== "/" || url.search || url.hash) throw new Error("Candidate must be a bare HTTPS CloudFront origin");
	const report = mode ? await run(url.origin, { mode }) : await run(url.origin);
	write(JSON.stringify(report, null, 2));
	return report.ok;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main().then((ok) => { process.exitCode = ok ? 0 : 1; }).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
