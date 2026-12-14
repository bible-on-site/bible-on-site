import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const BUCKET = "bible-on-site-assets";
const ORIGIN = "https://xn--febl3a.co.il";
const PUBLIC_BASE = `https://${BUCKET}.s3.il-central-1.amazonaws.com`;
const MP3_SHA256 = "cb2d9426fab4986eb80fbfe0d768d2f994f0d517e46196a6238d662ddc8b4ffa";
const OPUS_SHA256 = "0ec34979ed2d5bbff328e6f26c478ceb2874a51b62a7ab79c989af4819db5ca1";
const CACHE_CONTROL = "public,max-age=31536000,immutable";

const OBJECTS = [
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

function sha256(content) {
	return createHash("sha256").update(content).digest("hex");
}

function loadPayload(directory) {
	const names = new Set(readdirSync(directory));
	return OBJECTS.map((object) => {
		assert(names.has(object.file), `${object.file}: missing payload file`);
		const body = readFileSync(join(directory, object.file));
		assert.equal(body.length, object.sizeBytes, `${object.file}: payload size mismatch`);
		assert.equal(sha256(body), object.sha256, `${object.file}: payload SHA-256 mismatch`);
		return { ...object, body };
	});
}

async function readPublicObject(object) {
	const response = await fetch(`${PUBLIC_BASE}/${object.key}`, {
		headers: { Origin: ORIGIN },
		redirect: "error",
	});
	if (response.status === 403 || response.status === 404) {
		return { exists: false };
	}
	assert.equal(response.status, 200, `${object.key}: public read returned HTTP ${response.status}`);
	const body = Buffer.from(await response.arrayBuffer());
	return {
		exists: true,
		body,
		headers: response.headers,
		matches:
			body.length === object.sizeBytes &&
			sha256(body) === object.sha256 &&
			response.headers.get("content-type") === object.contentType &&
			response.headers.get("cache-control") === CACHE_CONTROL &&
			["*", ORIGIN].includes(response.headers.get("access-control-allow-origin") ?? ""),
	};
}

async function verifyPublicObject(object, label) {
	const published = await readPublicObject(object);
	assert(published.exists, `${object.key}: ${label} object is not public`);
	assert(
		published.matches,
		`${object.key}: ${label} object bytes, MIME, cache policy, size, or CORS differ`,
	);
	console.log(`${object.key}: verified immutable public object`);
}

async function upload() {
	assert.equal(process.env.AWS_REGION, "il-central-1", "AWS_REGION must be the production bucket region");
	assert.match(process.env.AWS_ACCOUNT_ID ?? "", /^\d{12}$/, "AWS_ACCOUNT_ID must be configured");

	const { S3Client, PutObjectCommand } = await import("@aws-sdk/client-s3");
	const { STSClient, GetCallerIdentityCommand } = await import("@aws-sdk/client-sts");
	const region = process.env.AWS_REGION;
	const sts = new STSClient({ region });
	const identity = await sts.send(new GetCallerIdentityCommand({}));
	assert.equal(identity.Account, process.env.AWS_ACCOUNT_ID, "AWS identity is not the expected production account");
	console.log("AWS identity matches the expected production account");

	const payloadDirectory = process.argv[2] ?? "payload";
	const objects = loadPayload(payloadDirectory);
	const s3 = new S3Client({ region });
	for (const object of objects) {
		const before = await readPublicObject(object);
		if (before.exists) {
			assert(before.matches, `${object.key}: an existing object differs; refusing to overwrite`);
			console.log(`${object.key}: already present with the exact authorized bytes`);
			continue;
		}
		try {
			await s3.send(
				new PutObjectCommand({
					Bucket: BUCKET,
					Key: object.key,
					Body: object.body,
					ContentType: object.contentType,
					CacheControl: CACHE_CONTROL,
					ChecksumSHA256: createHash("sha256").update(object.body).digest("base64"),
					IfNoneMatch: "*",
				}),
			);
			console.log(`${object.key}: uploaded additive object`);
		} catch (error) {
			const afterFailure = await readPublicObject(object);
			if (!afterFailure.exists || !afterFailure.matches) {
				throw error;
			}
			console.log(`${object.key}: exact object appeared concurrently; no overwrite needed`);
		}
		await verifyPublicObject(object, "uploaded");
	}
}

async function main() {
	if (process.argv.includes("--verify-only")) {
		loadPayload(process.argv[2] ?? "payload");
		console.log("payload hashes and sizes verified");
		return;
	}
	await upload();
}

await main();
