import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
	CACHE_CONTROL,
	EXPECTED_ACCOUNT_ID,
	loadPayload,
	sha256,
	upload,
} from "./upload.mjs";

function awsError(status, name = "Error") {
	const error = new Error(name);
	error.name = name;
	error.$metadata = { httpStatusCode: status };
	return error;
}

function objectFixture(content = "authorized audio bytes padded beyond the sixty-four byte range probe") {
	const body = Buffer.from(content);
	const digest = sha256(body);
	return {
		body,
		object: {
			file: `${digest}.mp3`,
			key: `recordings/corrected/${digest}/294_record.mp3`,
			sha256: digest,
			sizeBytes: body.length,
			contentType: "audio/mpeg",
		},
	};
}

function writePayload(t, object, body) {
	const directory = mkdtempSync(join(tmpdir(), "recitation-upload-"));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	mkdirSync(directory, { recursive: true });
	writeFileSync(join(directory, object.file), body);
	return directory;
}

function headMetadata(object) {
	return {
		ContentLength: object.sizeBytes,
		ContentType: object.contentType,
		CacheControl: CACHE_CONTROL,
		ChecksumSHA256: sha256(object.body, "base64"),
	};
}

function publicFetch(object, { body = object.body, headers = {} } = {}) {
	const calls = [];
	const fetchImpl = async (url, init) => {
		calls.push({ url, init });
		const responseHeaders = {
			"content-type": object.contentType,
			"cache-control": CACHE_CONTROL,
			"access-control-allow-origin": "*",
			...headers,
		};
		const range = init?.headers?.Range;
		if (range) {
			const end = Number(range.slice("bytes=0-".length));
			responseHeaders["content-range"] = `bytes 0-${end}/${object.sizeBytes}`;
			return new Response(body.subarray(0, end + 1), {
				status: 206,
				headers: responseHeaders,
			});
		}
		return new Response(body, {
			status: 200,
			headers: responseHeaders,
		});
	};
	fetchImpl.calls = calls;
	return fetchImpl;
}

function operations({ account = EXPECTED_ACCOUNT_ID, heads = [], putError = null } = {}) {
	const calls = { head: [], put: [] };
	return {
		calls,
		async account() {
			return account;
		},
		async headObject(input) {
			calls.head.push(input);
			const next = heads.length ? heads.shift() : { error: awsError(404, "NotFound") };
			if (next.error) throw next.error;
			return next.head;
		},
		async putObject(input) {
			calls.put.push(input);
			if (putError) throw putError;
			return {};
		},
	};
}

const notFound = () => ({ error: awsError(404, "NotFound") });
const forbidden = () => ({ error: awsError(403, "Forbidden") });
const present = (object) => ({ head: headMetadata(object) });

test("loadPayload accepts only byte-identical hash-bound payload files", (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	assert.equal(loadPayload(directory, [object])[0].body.compare(body), 0);
	writeFileSync(join(directory, object.file), `${body}different`);
	assert.throws(() => loadPayload(directory, [object]), /size mismatch|SHA-256 mismatch/);
});

test("upload creates an object whose missing key HEAD is ambiguous without ListBucket", async (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	object.body = body;
	const aws = operations({ heads: [forbidden(), forbidden(), present(object)] });
	const fetchImpl = publicFetch(object);

	await upload({
		payloadDirectory: directory,
		objects: [object],
		operations: aws,
		fetchImpl,
		region: "il-central-1",
	});

	assert.equal(aws.calls.put.length, 1);
	assert.equal(aws.calls.put[0].Key, object.key);
	assert.equal(aws.calls.put[0].IfNoneMatch, "*");
	assert.equal(aws.calls.put[0].ContentType, object.contentType);
	assert.equal(aws.calls.put[0].CacheControl, CACHE_CONTROL);
	assert.equal(aws.calls.put[0].ChecksumSHA256, sha256(body, "base64"));
	assert.equal(fetchImpl.calls.length, 4);
	assert.equal(fetchImpl.calls[0].init.headers.Origin, "https://xn--febl3a.co.il");
	assert.deepEqual(
		[...new Set(fetchImpl.calls.map((call) => new URL(call.url).origin))].sort(),
		["https://bible-on-site-assets.s3.il-central-1.amazonaws.com", "https://dpcnux643agl3.cloudfront.net"].sort(),
	);
	assert.equal(fetchImpl.calls.filter((call) => call.init.headers.Range === "bytes=0-63").length, 2);
});

test("upload skips an already live exact object without overwriting it", async (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	object.body = body;
	const aws = operations({ heads: [present(object)] });

	await upload({
		payloadDirectory: directory,
		objects: [object],
		operations: aws,
		fetchImpl: publicFetch(object),
		region: "il-central-1",
	});

	assert.equal(aws.calls.put.length, 0);
	assert.equal(aws.calls.head.length, 1);
});

test("upload refuses an occupied key whose object cannot be proven exact", async (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	object.body = body;
	const wrongMetadata = { ...headMetadata(object), ContentLength: object.sizeBytes + 1 };
	const aws = operations({ heads: [{ head: wrongMetadata }, { head: wrongMetadata }] });

	await assert.rejects(
		upload({
			payloadDirectory: directory,
			objects: [object],
			operations: aws,
			fetchImpl: publicFetch(object),
			region: "il-central-1",
		}),
		/refusing to overwrite/,
	);
	assert.equal(aws.calls.put.length, 0);
});

test("upload fails closed when the created object remains unverifiable", async (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	object.body = body;
	const aws = operations({ heads: [forbidden(), forbidden(), forbidden()] });

	await assert.rejects(
		upload({
			payloadDirectory: directory,
			objects: [object],
			operations: aws,
			fetchImpl: publicFetch(object),
			region: "il-central-1",
		}),
		/verification failed/,
	);
	assert.equal(aws.calls.put.length, 1);
});

test("a conditional-write race is accepted only when the racing object is exact", async (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	object.body = body;
	const aws = operations({
		heads: [notFound(), notFound(), present(object), present(object)],
		putError: awsError(412, "PreconditionFailed"),
	});

	await upload({
		payloadDirectory: directory,
		objects: [object],
		operations: aws,
		fetchImpl: publicFetch(object),
		region: "il-central-1",
	});

	assert.equal(aws.calls.put.length, 1);
	assert.equal(aws.calls.head.length, 4);
});

test("the manual workflow is operator-gated and scopes AWS credentials to the upload step", () => {
	const workflow = readFileSync(
		new URL("../../.github/workflows/manual-recitation-upload.yml", import.meta.url),
		"utf8",
	);
	assert.match(workflow, /workflow_dispatch:/);
	assert.ok(workflow.includes("if: ${{ github.ref == 'refs/heads/master' }}"));
	assert.doesNotMatch(workflow, /^  push:/m);
	assert.doesNotMatch(workflow, /^  pull_request/m);
	assert.match(workflow, /confirm_corrected_mp3_sha256/);
	assert.match(workflow, /test "\$CONFIRMED_MP3_SHA256" = "\$EXPECTED_MP3_SHA256"/);
	assert.match(workflow, /contents: write/);
	assert.match(workflow, /persist-credentials: false/);
	assert.match(workflow, /allowed-account-ids: \$\{\{ env\.AWS_ACCOUNT_ID \}\}/);
	assert.match(workflow, /output-env-credentials: false/);
	assert.match(workflow, /steps\.upload_credentials\.outputs\.aws-access-key-id/);
});


test("the reference deploy role grants only exact-key read and create-only write access", () => {
	const template = readFileSync(
		new URL("../../docs/aws/cloudformation/github-oidc.yaml", import.meta.url),
		"utf8",
	);
	assert.ok(template.includes("S3CorrectedPerek294RecitationRead"));
	assert.ok(template.includes("S3CorrectedPerek294RecitationConditionalPut"));
	assert.ok(template.includes('s3:if-none-match: "*"'));
	assert.ok(
		template.includes(
			"recordings/corrected/cb2d9426fab4986eb80fbfe0d768d2f994f0d517e46196a6238d662ddc8b4ffa/294_record.mp3",
		),
	);
	assert.ok(
		template.includes(
			"recordings/opus-24k/0ec34979ed2d5bbff328e6f26c478ceb2874a51b62a7ab79c989af4819db5ca1.ogg",
		),
	);
	assert.ok(!template.includes("bible-on-site-assets/recordings/*"));
});
