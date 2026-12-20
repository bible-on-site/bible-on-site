import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path, { join } from "node:path";
import { fileURLToPath } from "node:url";

export const BUCKET = "bible-on-site-assets";
export const EXPECTED_ACCOUNT_ID = "250598594267";
export const EXPECTED_REGION = "il-central-1";
export const PRODUCTION_ENVIRONMENT = "manual-recitation-upload-production";
export const DEDICATED_ROLE_NAME = "GitHubActionsManualRecitationUploadRole";
export const ORIGIN = "https://xn--febl3a.co.il";
export const PUBLIC_BASE = `https://${BUCKET}.s3.il-central-1.amazonaws.com`;
export const CLOUDFRONT_BASE = "https://dpcnux643agl3.cloudfront.net";
export const PUBLIC_BASES = [PUBLIC_BASE, CLOUDFRONT_BASE];
export const CACHE_CONTROL = "public,max-age=31536000,immutable";
export const CLOUDFRONT_PROBE_ATTEMPTS = 3;
export const CLOUDFRONT_PROBE_RETRY_DELAY_MS = 15_000;
export const PUBLIC_PROBE_TIMEOUT_MS = 15_000;

export const MP3_SHA256 = "cb2d9426fab4986eb80fbfe0d768d2f994f0d517e46196a6238d662ddc8b4ffa";
export const OPUS_SHA256 = "0ec34979ed2d5bbff328e6f26c478ceb2874a51b62a7ab79c989af4819db5ca1";

export const OBJECTS = [
	{
		file: `${MP3_SHA256}.mp3`,
		key: `recordings/corrected/${MP3_SHA256}/294_record.mp3`,
		sha256: MP3_SHA256,
		sizeBytes: 4647590,
		contentType: "audio/mpeg",
	},
	{
		file: `${OPUS_SHA256}.ogg`,
		key: `recordings/opus-24k/${OPUS_SHA256}.ogg`,
		sha256: OPUS_SHA256,
		sizeBytes: 1690654,
		contentType: "audio/ogg",
	},
];

export const CORRECTED_EDITION_CONTRACT = [
	{
		file: "data/recitation/source_identity.py",
		snippets: [
			"def corrected_key(perek_id, audio_sha256):",
			'return f"corrected/{audio_sha256}/{perek_id}_record.mp3"',
			"def corrected_url_sha(url, perek_id):",
		],
	},
	{
		file: "data/recitation/deployment.py",
		snippets: [
			"def audio_object_key(url, perek_id, audio_sha256):",
			'corrected = f"recordings/corrected/{audio_sha256}/{perek_id}_record.mp3"',
		],
	},
	{
		file: "web/bible-on-site/src/lib/recitation.ts",
		snippets: [
			"export function recordingKey(",
			"recordings/corrected/${audioSha256}/${perekId}_record.mp3",
		],
	},
	{
		file: "web/bible-on-site/src/data/db/warm-derived.ts",
		snippets: ["audioKey: string"],
	},
];

export function sha256(content, encoding = "hex") {
	return createHash("sha256").update(content).digest(encoding);
}

export function assertCorrectedEditionContract(rootDirectory = process.cwd()) {
	const problems = [];
	for (const requirement of CORRECTED_EDITION_CONTRACT) {
		let source = "";
		try {
			source = readFileSync(join(rootDirectory, requirement.file), "utf8");
		} catch {
			problems.push(`${requirement.file}: missing`);
			continue;
		}
		for (const snippet of requirement.snippets) {
			if (!source.includes(snippet)) {
				problems.push(`${requirement.file}: missing contract snippet ${JSON.stringify(snippet)}`);
			}
		}
	}
	assert.deepEqual(
		problems,
		[],
		`corrected-edition master contract is incomplete:\n${problems.join("\n")}`,
	);
}

export function assertReleaseAssetManifest(manifestPath, objects = OBJECTS) {
	const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
	assert(Array.isArray(manifest.assets), "release asset manifest must contain an assets array");
	const expectedNames = new Set(objects.map((object) => object.file));
	const problems = [];
	const seen = new Set();
	for (const asset of manifest.assets) {
		if (!expectedNames.has(asset?.name)) {
			problems.push(`unexpected asset ${JSON.stringify(asset?.name)}`);
			continue;
		}
		if (seen.has(asset.name)) problems.push(`duplicate asset ${asset.name}`);
		seen.add(asset.name);
	}
	for (const object of objects) {
		const asset = manifest.assets.find((entry) => entry?.name === object.file);
		if (!asset) {
			problems.push(`missing asset ${object.file}`);
			continue;
		}
		if (asset.state !== "uploaded") problems.push(`${object.file}: state is not uploaded`);
		if (asset.size !== object.sizeBytes) problems.push(`${object.file}: manifest size mismatch`);
		if (asset.digest !== `sha256:${object.sha256}`) {
			problems.push(`${object.file}: manifest SHA-256 mismatch`);
		}
		if (asset.contentType !== object.contentType) {
			problems.push(`${object.file}: manifest content type mismatch`);
		}
	}
	assert.deepEqual(problems, [], `release asset manifest mismatch:\n${problems.join("\n")}`);
}

export function loadPayload(directory, objects = OBJECTS) {
	const names = readdirSync(directory).sort();
	const expectedNames = objects.map((object) => object.file).sort();
	assert.deepEqual(
		names,
		expectedNames,
		`payload directory must contain exactly the expected transport assets; actual=${JSON.stringify(names)} expected=${JSON.stringify(expectedNames)}`,
	);
	return objects.map((object) => {
		const body = readFileSync(join(directory, object.file));
		assert.equal(body.length, object.sizeBytes, `${object.file}: payload size mismatch`);
		assert.equal(sha256(body), object.sha256, `${object.file}: payload SHA-256 mismatch`);
		return { ...object, body };
	});
}

function headerTokens(headers, name) {
	return (headers.get(name) ?? "")
		.split(",")
		.map((token) => token.trim().toLowerCase())
		.filter(Boolean);
}

function corsAllowsOrigin(headers) {
	return ["*", ORIGIN].includes(headers.get("access-control-allow-origin") ?? "");
}

function corsAllowsRangedAudio(headers) {
	const exposedHeaders = headerTokens(headers, "access-control-expose-headers");
	return (
		headerTokens(headers, "access-control-allow-methods").includes("get") &&
		exposedHeaders.includes("content-range") &&
		exposedHeaders.includes("accept-ranges")
	);
}

function objectHeadersMatch(headers, object) {
	return (
		headers.get("content-type") === object.contentType &&
		headers.get("cache-control") === CACHE_CONTROL &&
		corsAllowsOrigin(headers) &&
		corsAllowsRangedAudio(headers)
	);
}

export async function readPublicObject(
	object,
	{ baseUrl = PUBLIC_BASE, fetchImpl = fetch } = {},
) {
	const response = await fetchImpl(`${baseUrl}/${object.key}`, {
		headers: { Origin: ORIGIN },
		redirect: "error",
		signal: AbortSignal.timeout(PUBLIC_PROBE_TIMEOUT_MS),
	});
	if (response.status === 403 || response.status === 404) {
		return { exists: false, status: response.status };
	}
	assert.equal(
		response.status,
		200,
		`${object.key}: public read through ${baseUrl} returned HTTP ${response.status}`,
	);
	const body = Buffer.from(await response.arrayBuffer());
	return {
		exists: true,
		body,
		headers: response.headers,
		matches:
			body.length === object.sizeBytes &&
			sha256(body) === object.sha256 &&
			objectHeadersMatch(response.headers, object),
	};
}

export async function readPublicRange(
	object,
	{ baseUrl = PUBLIC_BASE, fetchImpl = fetch } = {},
) {
	const end = Math.min(63, object.sizeBytes - 1);
	const range = `bytes=0-${end}`;
	const response = await fetchImpl(`${baseUrl}/${object.key}`, {
		headers: { Origin: ORIGIN, Range: range },
		redirect: "error",
		signal: AbortSignal.timeout(PUBLIC_PROBE_TIMEOUT_MS),
	});
	if (response.status !== 206) {
		await response.body?.cancel?.();
		return {
			exists: response.status !== 403 && response.status !== 404,
			matches: false,
			status: response.status,
		};
	}
	const body = Buffer.from(await response.arrayBuffer());
	return {
		exists: true,
		body,
		headers: response.headers,
		matches:
			body.length === end + 1 &&
			body.equals(object.body.subarray(0, end + 1)) &&
			response.headers.get("content-range") === `bytes 0-${end}/${object.sizeBytes}` &&
			objectHeadersMatch(response.headers, object),
	};
}

export async function verifyPublicObject(
	object,
	{ baseUrl = PUBLIC_BASE, fetchImpl = fetch } = {},
) {
	const published = await readPublicObject(object, { baseUrl, fetchImpl });
	assert(published.exists, `${object.key}: ${baseUrl} does not return the object`);
	assert(
		published.matches,
		`${object.key}: ${baseUrl} bytes, hash, metadata, or CORS do not match`,
	);
	const ranged = await readPublicRange(
		{ ...object, body: published.body },
		{ baseUrl, fetchImpl },
	);
	assert(ranged.exists, `${object.key}: ${baseUrl} does not return byte ranges`);
	assert(
		ranged.matches,
		`${object.key}: ${baseUrl} byte-range content or metadata does not match`,
	);
}

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function verifyPublicObjects({
	objects = OBJECTS,
	fetchImpl = fetch,
	sleepImpl = sleep,
	cloudfrontAttempts = CLOUDFRONT_PROBE_ATTEMPTS,
	cloudfrontRetryDelayMs = CLOUDFRONT_PROBE_RETRY_DELAY_MS,
} = {}) {
	assert(Number.isInteger(cloudfrontAttempts) && cloudfrontAttempts > 0);
	for (const object of objects) {
		for (const baseUrl of PUBLIC_BASES) {
			const attempts = baseUrl === CLOUDFRONT_BASE ? cloudfrontAttempts : 1;
			let failure = null;
			for (let attempt = 1; attempt <= attempts; attempt += 1) {
				try {
					await verifyPublicObject(object, { baseUrl, fetchImpl });
					failure = null;
					break;
				} catch (error) {
					failure = error;
					if (attempt < attempts) {
						console.log(
							`${object.key}: CloudFront verification attempt ${attempt}/${attempts} failed; retrying in ${cloudfrontRetryDelayMs}ms`,
						);
						await sleepImpl(cloudfrontRetryDelayMs);
					}
				}
			}
			if (failure) throw failure;
			console.log(`${object.key}: verified public bytes, metadata, CORS, and ranges through ${baseUrl}`);
		}
	}
}

async function createAwsOperations(region) {
	const { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } = await import(
		"@aws-sdk/client-s3"
	);
	const { GetCallerIdentityCommand, STSClient } = await import("@aws-sdk/client-sts");
	const s3 = new S3Client({ region });
	const sts = new STSClient({ region });
	return {
		async identity() {
			return sts.send(new GetCallerIdentityCommand({}));
		},
		headObject: (input) => s3.send(new HeadObjectCommand(input)),
		getObject: async (input) => (await s3.send(new GetObjectCommand(input))).Body,
		putObject: (input) => s3.send(new PutObjectCommand(input)),
	};
}

async function headBucketObject(operations, object) {
	try {
		const head = await operations.headObject({ Bucket: BUCKET, Key: object.key });
		return { exists: true, head };
	} catch (error) {
		const status = error?.$metadata?.httpStatusCode;
		if (status === 404 || error?.name === "NotFound" || error?.name === "NoSuchKey") {
			return { exists: false, status };
		}
		if (status === 403) {
			return { exists: null, status };
		}
		throw error;
	}
}

function metadataMatches(head, object) {
	return (
		head.ContentLength === object.sizeBytes &&
		head.ContentType === object.contentType &&
		head.CacheControl === CACHE_CONTROL &&
		(!head.ChecksumSHA256 || head.ChecksumSHA256 === sha256(object.body, "base64"))
	);
}

async function responseBodyBuffer(body) {
	if (Buffer.isBuffer(body)) return body;
	if (body instanceof Uint8Array) return Buffer.from(body);
	if (typeof body?.transformToByteArray === "function") {
		return Buffer.from(await body.transformToByteArray());
	}
	throw new TypeError("S3 GetObject body is not a readable byte stream");
}

function isMissingOrForbidden(error) {
	const status = error?.$metadata?.httpStatusCode;
	return (
		status === 403 ||
		status === 404 ||
		error?.name === "NotFound" ||
		error?.name === "NoSuchKey" ||
		error?.name === "AccessDenied"
	);
}

async function readBucketObjectBody(operations, object) {
	try {
		return await responseBodyBuffer(
			await operations.getObject({ Bucket: BUCKET, Key: object.key }),
		);
	} catch (error) {
		if (isMissingOrForbidden(error)) return null;
		throw error;
	}
}

async function inspectBucketObject(operations, object) {
	const state = await headBucketObject(operations, object);
	const result = { exists: state.exists, metadata: false, bytes: false, exact: false };
	if (!state.exists) return result;
	result.metadata = metadataMatches(state.head, object);
	if (!result.metadata) return result;
	const body = await readBucketObjectBody(operations, object);
	result.bytes =
		body !== null && body.length === object.sizeBytes && sha256(body) === object.sha256;
	result.exact = result.bytes;
	return result;
}

function isConditionalWriteConflict(error) {
	const status = error?.$metadata?.httpStatusCode;
	return (
		status === 409 ||
		status === 412 ||
		error?.name === "PreconditionFailed" ||
		error?.name === "ConditionalRequestConflict"
	);
}

export async function upload({
	payloadDirectory = "payload",
	objects = OBJECTS,
	operations = null,
	region = process.env.AWS_REGION,
	expectedAccountId = EXPECTED_ACCOUNT_ID,
	dryRun = true,
} = {}) {
	assert.equal(typeof dryRun, "boolean", "dryRun must be an explicit boolean");
	assert.equal(region, EXPECTED_REGION, "AWS_REGION must be the production bucket region");
	const aws = operations ?? (await createAwsOperations(region));
	const identity = await aws.identity();
	assert.equal(identity.Account, expectedAccountId, "AWS identity is not the expected production account");
	assert.ok(
		identity.Arn?.includes(`:assumed-role/${DEDICATED_ROLE_NAME}/`),
		`AWS identity is not the dedicated ${DEDICATED_ROLE_NAME}`,
	);
	console.log("AWS identity matches the expected production account and dedicated role");

	const payload = loadPayload(payloadDirectory, objects);
	for (const object of payload) {
		const before = await inspectBucketObject(aws, object);
		if (before.exact) {
			console.log(`${object.key}: already present with the exact authorized bytes`);
			continue;
		}
		assert(
			before.exists !== true,
			`${object.key}: key is already occupied by different or unverifiable content; refusing to overwrite`,
		);
		if (dryRun) {
			console.log(`${object.key}: dry run; exact conditional create is ready, no object was written`);
			continue;
		}

		try {
			await aws.putObject({
				Bucket: BUCKET,
				Key: object.key,
				Body: object.body,
				ContentType: object.contentType,
				CacheControl: CACHE_CONTROL,
				ChecksumSHA256: sha256(object.body, "base64"),
				IfNoneMatch: "*",
			});
			console.log(`${object.key}: uploaded additive object`);
		} catch (error) {
			if (!isConditionalWriteConflict(error)) throw error;
			assert(
				(await inspectBucketObject(aws, object)).exact,
				`${object.key}: conditional write lost the race and the existing object is not the exact authorized payload`,
			);
			console.log(`${object.key}: exact object appeared concurrently; no overwrite needed`);
		}

		assert(
			(await inspectBucketObject(aws, object)).exact,
			`${object.key}: authoritative S3 object bytes, hash, or metadata verification failed`,
		);
		console.log(`${object.key}: verified authoritative immutable S3 object`);
	}
	console.log(
		dryRun
			? "dry run complete; payload and remote state were inspected without PutObject"
			: "authoritative S3 upload verification complete",
	);
}

export function parseCliArguments(argv) {
	const options = {
		mode: "upload",
		payloadDirectory: "payload",
		dryRun: true,
		releaseAssetsPath: null,
	};
	const positional = [];
	const modes = [];
	let write = false;
	let explicitDryRun = false;
	for (const argument of argv) {
		if (!argument.startsWith("--")) {
			positional.push(argument);
			continue;
		}
		if (argument === "--write") {
			write = true;
		} else if (argument === "--dry-run") {
			explicitDryRun = true;
		} else if (argument === "--verify-only") {
			modes.push("verify-payload");
		} else if (argument === "--verify-public") {
			modes.push("verify-public");
		} else if (argument === "--check-contract") {
			modes.push("check-contract");
		} else if (argument.startsWith("--verify-release-assets=")) {
			modes.push("verify-release-assets");
			options.releaseAssetsPath = argument.slice("--verify-release-assets=".length);
			assert(options.releaseAssetsPath, "--verify-release-assets requires a non-empty path");
		} else {
			assert.fail(`unexpected argument ${argument}`);
		}
	}
	assert(positional.length <= 1, "expected at most one payload directory");
	assert(!(write && explicitDryRun), "--write and --dry-run are mutually exclusive");
	assert.equal(new Set(modes).size, modes.length, "verification modes must not repeat");
	assert(modes.length <= 1, "choose only one verification mode");
	if (positional.length) options.payloadDirectory = positional[0];
	if (modes.length) options.mode = modes[0];
	if (options.mode !== "upload") {
		assert(!write, "--write is valid only for the upload mode");
		assert(positional.length === 0 || options.mode === "verify-payload", "a payload directory is valid only for upload or payload verification");
	}
	options.dryRun = !write;
	return options;
}

async function main() {
	const options = parseCliArguments(process.argv.slice(2));
	if (options.mode === "check-contract") {
		assertCorrectedEditionContract();
		console.log("corrected-edition master contract is present");
		return;
	}
	if (options.mode === "verify-release-assets") {
		assertReleaseAssetManifest(options.releaseAssetsPath);
		console.log("draft release contains exactly the expected immutable transport assets");
		return;
	}
	if (options.mode === "verify-payload") {
		loadPayload(options.payloadDirectory);
		console.log("payload hashes and sizes verified");
		return;
	}
	if (options.mode === "verify-public") {
		await verifyPublicObjects();
		console.log("public propagation verification complete");
		return;
	}
	await upload({ payloadDirectory: options.payloadDirectory, dryRun: options.dryRun });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	await main();
}
