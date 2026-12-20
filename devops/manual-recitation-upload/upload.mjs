import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path, { join } from "node:path";
import { fileURLToPath } from "node:url";

export const BUCKET = "bible-on-site-assets";
export const EXPECTED_ACCOUNT_ID = "250598594267";
export const EXPECTED_REGION = "il-central-1";
export const ORIGIN = "https://xn--febl3a.co.il";
export const PUBLIC_BASE = `https://${BUCKET}.s3.il-central-1.amazonaws.com`;
export const CLOUDFRONT_BASE = "https://dpcnux643agl3.cloudfront.net";
export const PUBLIC_BASES = [PUBLIC_BASE, CLOUDFRONT_BASE];
export const CACHE_CONTROL = "public,max-age=31536000,immutable";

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

export function sha256(content, encoding = "hex") {
	return createHash("sha256").update(content).digest(encoding);
}

export function loadPayload(directory, objects = OBJECTS) {
	const names = new Set(readdirSync(directory));
	return objects.map((object) => {
		assert(names.has(object.file), `${object.file}: missing payload file`);
		const body = readFileSync(join(directory, object.file));
		assert.equal(body.length, object.sizeBytes, `${object.file}: payload size mismatch`);
		assert.equal(sha256(body), object.sha256, `${object.file}: payload SHA-256 mismatch`);
		return { ...object, body };
	});
}

function corsAllowsOrigin(headers) {
	return ["*", ORIGIN].includes(headers.get("access-control-allow-origin") ?? "");
}

function objectHeadersMatch(headers, object) {
	return (
		headers.get("content-type") === object.contentType &&
		headers.get("cache-control") === CACHE_CONTROL &&
		corsAllowsOrigin(headers)
	);
}

export async function readPublicObject(
	object,
	{ baseUrl = PUBLIC_BASE, fetchImpl = fetch } = {},
) {
	const response = await fetchImpl(`${baseUrl}/${object.key}`, {
		headers: { Origin: ORIGIN },
		redirect: "error",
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

async function publicObjectIsLive(object, fetchImpl) {
	for (const baseUrl of PUBLIC_BASES) {
		const published = await readPublicObject(object, { baseUrl, fetchImpl });
		if (!published.exists || !published.matches) return false;
		const ranged = await readPublicRange(object, { baseUrl, fetchImpl });
		if (!ranged.exists || !ranged.matches) return false;
	}
	return true;
}

async function createAwsOperations(region) {
	const { HeadObjectCommand, PutObjectCommand, S3Client } = await import("@aws-sdk/client-s3");
	const { GetCallerIdentityCommand, STSClient } = await import("@aws-sdk/client-sts");
	const s3 = new S3Client({ region });
	const sts = new STSClient({ region });
	return {
		async account() {
			const identity = await sts.send(new GetCallerIdentityCommand({}));
			return identity.Account;
		},
		headObject: (input) => s3.send(new HeadObjectCommand(input)),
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
			throw new Error(
				`${object.key}: authenticated HEAD returned 403; refusing to treat the key as absent or overwrite it`,
			);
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

async function exactObjectIsLive(operations, object, fetchImpl) {
	const state = await headBucketObject(operations, object);
	if (!state.exists) return false;
	if (!metadataMatches(state.head, object)) return false;
	return await publicObjectIsLive(object, fetchImpl);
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
	fetchImpl = fetch,
	region = process.env.AWS_REGION,
	expectedAccountId = EXPECTED_ACCOUNT_ID,
} = {}) {
	assert.equal(region, EXPECTED_REGION, "AWS_REGION must be the production bucket region");
	const aws = operations ?? (await createAwsOperations(region));
	assert.equal(await aws.account(), expectedAccountId, "AWS identity is not the expected production account");
	console.log("AWS identity matches the expected production account");

	const payload = loadPayload(payloadDirectory, objects);
	for (const object of payload) {
		if (await exactObjectIsLive(aws, object, fetchImpl)) {
			console.log(`${object.key}: already present with the exact authorized bytes`);
			continue;
		}

		const before = await headBucketObject(aws, object);
		assert(
			!before.exists,
			`${object.key}: key is already occupied by different or unverifiable content; refusing to overwrite`,
		);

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
				await exactObjectIsLive(aws, object, fetchImpl),
				`${object.key}: conditional write lost the race and the existing object is not the exact authorized payload`,
			);
			console.log(`${object.key}: exact object appeared concurrently; no overwrite needed`);
		}

		assert(
			await exactObjectIsLive(aws, object, fetchImpl),
			`${object.key}: uploaded object bytes, metadata, public read, or CORS verification failed`,
		);
		console.log(`${object.key}: verified immutable public object`);
	}
}

async function main() {
	if (process.argv.includes("--verify-only")) {
		loadPayload(process.argv[2] ?? "payload");
		console.log("payload hashes and sizes verified");
		return;
	}
	await upload({ payloadDirectory: process.argv[2] ?? "payload" });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	await main();
}
