import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import {
	CACHE_CONTROL,
	CLOUDFRONT_BASE,
	CORRECTED_EDITION_CONTRACT,
	DEDICATED_ROLE_NAME,
	EXPECTED_ACCOUNT_ID,
	MP3_SHA256,
	OBJECTS,
	OPUS_SHA256,
	ORIGIN,
	PRODUCTION_ENVIRONMENT,
	PUBLIC_BASE,
	assertCorrectedEditionContract,
	assertReleaseAssetManifest,
	loadPayload,
	parseCliArguments,
	sha256,
	upload,
	verifyPublicObjects,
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
			body,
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

function storedState(object, { body = object.body, head = {} } = {}) {
	const storedBody = Buffer.from(body);
	return {
		body: storedBody,
		head: {
			ContentLength: storedBody.length,
			ContentType: object.contentType,
			CacheControl: CACHE_CONTROL,
			ChecksumSHA256: sha256(storedBody, "base64"),
			...head,
		},
	};
}

function operations({
	account = EXPECTED_ACCOUNT_ID,
	roleName = DEDICATED_ROLE_NAME,
	initial = null,
	missingError = awsError(403, "Forbidden"),
	onPut = null,
	getError = null,
} = {}) {
	let stored = initial;
	const calls = { head: [], get: [], put: [] };
	const api = {
		calls,
		install(state) {
			stored = state;
		},
		async identity() {
			return {
				Account: account,
				Arn: `arn:aws:sts::${account}:assumed-role/${roleName}/manual-recitation-upload-test`,
			};
		},
		async headObject(input) {
			calls.head.push(input);
			if (!stored) throw missingError;
			return { ...stored.head };
		},
		async getObject(input) {
			calls.get.push(input);
			if (getError) throw getError;
			if (!stored) throw missingError;
			return Buffer.from(stored.body);
		},
		async putObject(input) {
			calls.put.push(input);
			onPut?.();
			if (stored) throw awsError(412, "PreconditionFailed");
			const body = Buffer.from(input.Body);
			stored = {
				body,
				head: {
					ContentLength: body.length,
					ContentType: input.ContentType,
					CacheControl: input.CacheControl,
					ChecksumSHA256: input.ChecksumSHA256,
				},
			};
			return {};
		},
	};
	return api;
}

function publicFetch(
	object,
	{ body = object.body, headers = {}, cloudfrontFullFailures = 0, rangeStatus = 206 } = {},
) {
	const calls = [];
	let remainingCloudfrontFailures = cloudfrontFullFailures;
	const fetchImpl = async (url, init) => {
		calls.push({ url, init });
		const isRange = Boolean(init?.headers?.Range);
		if (
			new URL(url).origin === CLOUDFRONT_BASE &&
			!isRange &&
			remainingCloudfrontFailures > 0
		) {
			remainingCloudfrontFailures -= 1;
			return new Response(null, { status: 403 });
		}
		const responseHeaders = {
			"content-type": object.contentType,
			"cache-control": CACHE_CONTROL,
			"access-control-allow-origin": "*",
			"access-control-allow-methods": "GET, HEAD",
			"access-control-expose-headers": "Content-Range, Accept-Ranges",
			...headers,
		};
		const range = init?.headers?.Range;
		if (range) {
			const end = Number(range.slice("bytes=0-".length));
			responseHeaders["content-range"] = `bytes 0-${end}/${object.sizeBytes}`;
			return new Response(rangeStatus === 206 ? body.subarray(0, end + 1) : null, {
				status: rangeStatus,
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

function tempDirectory(t, prefix) {
	const directory = mkdtempSync(join(tmpdir(), prefix));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	return directory;
}

function writeJson(t, value, prefix = "recitation-manifest-") {
	const directory = tempDirectory(t, prefix);
	const file = join(directory, "assets.json");
	writeFileSync(file, JSON.stringify(value));
	return file;
}

function manifestAsset(object, overrides = {}) {
	return {
		name: object.file,
		state: "uploaded",
		size: object.sizeBytes,
		digest: `sha256:${object.sha256}`,
		contentType: object.contentType,
		...overrides,
	};
}

function writeContractFixture(t, { omitFirstSnippet = false } = {}) {
	const root = tempDirectory(t, "recitation-contract-");
	for (const [index, requirement] of CORRECTED_EDITION_CONTRACT.entries()) {
		const snippets = omitFirstSnippet && index === 0 ? requirement.snippets.slice(1) : requirement.snippets;
		const file = join(root, requirement.file);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, `${snippets.join("\n")}\n`);
	}
	return root;
}

function workflowStep(workflow, name) {
	const marker = `      - name: ${name}`;
	const start = workflow.indexOf(marker);
	assert.notEqual(start, -1, `${name}: workflow step is missing`);
	const next = workflow.indexOf("\n      - name:", start + marker.length);
	return workflow.slice(start, next === -1 ? workflow.length : next);
}

function cloudformationResource(template, name) {
	const marker = `  ${name}:`;
	const start = template.indexOf(marker);
	assert.notEqual(start, -1, `${name}: CloudFormation resource is missing`);
	const remainder = template.slice(start + marker.length);
	const next = remainder.search(/\n {2}[A-Za-z][A-Za-z0-9]*:/);
	return next === -1
		? template.slice(start)
		: template.slice(start, start + marker.length + next);
}

test("loadPayload accepts only byte-identical hash-bound payload files", (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	assert.deepEqual(loadPayload(directory, [object])[0].body, body);

	writeFileSync(join(directory, "unexpected.bin"), "unexpected");
	assert.throws(() => loadPayload(directory, [object]), /exactly the expected transport assets/);
	rmSync(join(directory, "unexpected.bin"));

	writeFileSync(join(directory, object.file), Buffer.concat([body, Buffer.from("different")]));
	assert.throws(() => loadPayload(directory, [object]), /size mismatch|SHA-256 mismatch/);
});

test("assertReleaseAssetManifest accepts exactly the two digest-bound release assets in any order", (t) => {
	const manifest = {
		assets: OBJECTS.map((object) => manifestAsset(object)).reverse(),
	};
	assertReleaseAssetManifest(writeJson(t, manifest));
});

test("assertReleaseAssetManifest rejects every transport manifest mismatch", (t) => {
	const exact = OBJECTS.map((object) => manifestAsset(object));
	const mutateFirst = (overrides) =>
		exact.map((asset, index) => (index === 0 ? { ...asset, ...overrides } : asset));
	assert.throws(
		() =>
			assertReleaseAssetManifest(
				writeJson(t, {
					assets: [...exact, manifestAsset(OBJECTS[0], { name: "extra.bin" })],
				}),
			),
		/unexpected asset/,
	);
	assert.throws(
		() => assertReleaseAssetManifest(writeJson(t, { assets: exact.slice(1) })),
		/missing asset/,
	);
	for (const [assets, pattern] of [
		[[...exact, exact[0]], /duplicate asset/],
		[mutateFirst({ state: "starter" }), /state is not uploaded/],
		[mutateFirst({ size: OBJECTS[0].sizeBytes + 1 }), /manifest size mismatch/],
		[mutateFirst({ digest: "sha256:0".padEnd(71, "0") }), /manifest SHA-256 mismatch/],
		[
			mutateFirst({ contentType: "application/octet-stream" }),
			/manifest content type mismatch/,
		],
	]) {
		assert.throws(
			() => assertReleaseAssetManifest(writeJson(t, { assets })),
			pattern,
		);
	}
});

test("assertCorrectedEditionContract requires the nested corrected-object consumption contract", (t) => {
	assertCorrectedEditionContract(writeContractFixture(t));
	assert.throws(
		() => assertCorrectedEditionContract(writeContractFixture(t, { omitFirstSnippet: true })),
		/missing contract snippet/,
	);
});

test("parseCliArguments defaults to dry run and requires an explicit write flag", () => {
	assert.equal(parseCliArguments(["payload"]).dryRun, true);
	assert.equal(parseCliArguments(["payload", "--dry-run"]).dryRun, true);
	assert.equal(parseCliArguments(["payload", "--write"]).dryRun, false);
	assert.equal(parseCliArguments(["--verify-public"]).mode, "verify-public");
	assert.equal(
		parseCliArguments(["--verify-release-assets=release-assets.json"]).releaseAssetsPath,
		"release-assets.json",
	);
	assert.throws(() => parseCliArguments(["payload", "--write", "--dry-run"]), /mutually exclusive/);
	assert.throws(() => parseCliArguments(["payload", "--writee"]), /unexpected argument/);
});

test("upload creates an object whose missing key HEAD is ambiguous without public propagation", async (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	const aws = operations();

	await upload({
		payloadDirectory: directory,
		objects: [object],
		operations: aws,
		region: "il-central-1",
		dryRun: false,
	});

	assert.equal(aws.calls.put.length, 1);
	assert.equal(aws.calls.put[0].Key, object.key);
	assert.equal(aws.calls.put[0].IfNoneMatch, "*");
	assert.equal(aws.calls.put[0].ContentType, object.contentType);
	assert.equal(aws.calls.put[0].CacheControl, CACHE_CONTROL);
	assert.equal(aws.calls.put[0].ChecksumSHA256, sha256(body, "base64"));
	assert.equal(aws.calls.head.length, 2);
	assert.equal(aws.calls.get.length, 1);
});

test("upload skips an already live exact object without overwriting it", async (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	const aws = operations({ initial: storedState(object) });

	await upload({
		payloadDirectory: directory,
		objects: [object],
		operations: aws,
		region: "il-central-1",
		dryRun: false,
	});

	assert.equal(aws.calls.put.length, 0);
	assert.equal(aws.calls.head.length, 1);
	assert.equal(aws.calls.get.length, 1);
});

test("upload refuses an occupied key whose object cannot be proven exact", async (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	const aws = operations({
		initial: storedState(object, { body: Buffer.from("different bytes") }),
	});

	await assert.rejects(
		upload({
			payloadDirectory: directory,
			objects: [object],
			operations: aws,
			region: "il-central-1",
			dryRun: false,
		}),
		/refusing to overwrite/,
	);
	assert.equal(aws.calls.put.length, 0);
});

test("upload uses authoritative object bytes rather than matching metadata alone", async (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	const wrongBody = Buffer.from(body);
	wrongBody[0] ^= 1;
	const aws = operations({
		initial: storedState(object, {
			body: wrongBody,
			head: {
				ContentLength: object.sizeBytes,
				ChecksumSHA256: sha256(body, "base64"),
			},
		}),
	});

	await assert.rejects(
		upload({
			payloadDirectory: directory,
			objects: [object],
			operations: aws,
			region: "il-central-1",
			dryRun: false,
		}),
		/refusing to overwrite/,
	);
	assert.equal(aws.calls.put.length, 0);
	assert.equal(aws.calls.get.length, 1);
});

test("upload fails closed when the created object cannot be read back authoritatively", async (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	const aws = operations({ getError: awsError(403, "AccessDenied") });

	await assert.rejects(
		upload({
			payloadDirectory: directory,
			objects: [object],
			operations: aws,
			region: "il-central-1",
			dryRun: false,
		}),
		/authoritative S3 object bytes, hash, or metadata verification failed/,
	);
	assert.equal(aws.calls.put.length, 1);
});

test("a conditional-write race is accepted only when the racing object is exact", async (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	const aws = operations({
		onPut() {
			aws.install(storedState(object));
		},
	});

	await upload({
		payloadDirectory: directory,
		objects: [object],
		operations: aws,
		region: "il-central-1",
		dryRun: false,
	});

	assert.equal(aws.calls.put.length, 1);
	assert.equal(aws.calls.head.length, 3);
	assert.equal(aws.calls.get.length, 2);
});

test("a conditional-write race rejects a different racing object without overwriting it", async (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	const aws = operations({
		onPut() {
			aws.install(storedState(object, { body: Buffer.from("racing wrong bytes") }));
		},
	});

	await assert.rejects(
		upload({
			payloadDirectory: directory,
			objects: [object],
			operations: aws,
			region: "il-central-1",
			dryRun: false,
		}),
		/conditional write lost the race/,
	);
	assert.equal(aws.calls.put.length, 1);
});

test("the default dry run inspects remote state without PutObject", async (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	const aws = operations();

	await upload({
		payloadDirectory: directory,
		objects: [object],
		operations: aws,
		region: "il-central-1",
	});

	assert.equal(aws.calls.put.length, 0);
	assert.equal(aws.calls.head.length, 1);
	assert.equal(aws.calls.get.length, 0);
});

test("upload rejects a non-production region before reading or writing objects", async (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	const aws = operations();

	await assert.rejects(
		upload({
			payloadDirectory: directory,
			objects: [object],
			operations: aws,
			region: "us-east-1",
			dryRun: false,
		}),
		/production bucket region/,
	);
	assert.equal(aws.calls.head.length, 0);
	assert.equal(aws.calls.put.length, 0);
});

test("upload rejects the wrong AWS account before reading or writing objects", async (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	const aws = operations({ account: "111111111111" });

	await assert.rejects(
		upload({
			payloadDirectory: directory,
			objects: [object],
			operations: aws,
			region: "il-central-1",
			dryRun: false,
		}),
		/not the expected production account/,
	);
	assert.equal(aws.calls.head.length, 0);
	assert.equal(aws.calls.put.length, 0);
});

test("upload rejects the shared deployment role before reading or writing objects", async (t) => {
	const { object, body } = objectFixture();
	const directory = writePayload(t, object, body);
	const aws = operations({ roleName: "GitHubActionsECRDeployRole" });

	await assert.rejects(
		upload({
			payloadDirectory: directory,
			objects: [object],
			operations: aws,
			region: "il-central-1",
			dryRun: false,
		}),
		/not the dedicated GitHubActionsManualRecitationUploadRole/,
	);
	assert.equal(aws.calls.head.length, 0);
	assert.equal(aws.calls.put.length, 0);
});

test("verifyPublicObjects validates direct S3 and CloudFront without retrying direct S3", async (t) => {
	const { object } = objectFixture();
	const fetchImpl = publicFetch(object);
	const sleeps = [];

	await verifyPublicObjects({
		objects: [object],
		fetchImpl,
		sleepImpl: async (ms) => sleeps.push(ms),
	});

	assert.deepEqual(sleeps, []);
	assert.equal(fetchImpl.calls.length, 4);
	assert.ok(fetchImpl.calls.every((call) => call.init.headers.Origin === ORIGIN));
	assert.ok(fetchImpl.calls.every((call) => call.init.signal instanceof AbortSignal));
	assert.deepEqual(
		[...new Set(fetchImpl.calls.map((call) => new URL(call.url).origin))].sort(),
		[PUBLIC_BASE, CLOUDFRONT_BASE].sort(),
	);
	assert.equal(fetchImpl.calls.filter((call) => call.init.headers.Range === "bytes=0-63").length, 2);
});

test("verifyPublicObjects rejects incorrect metadata, CORS range exposure, and missing byte-range support", async () => {
	const { object } = objectFixture();
	await assert.rejects(
		verifyPublicObjects({
			objects: [object],
			fetchImpl: publicFetch(object, { headers: { "cache-control": "no-cache" } }),
		}),
		/bytes, hash, metadata, or CORS do not match/,
	);
	for (const corsHeaders of [
		{ "access-control-allow-methods": "HEAD" },
		{ "access-control-expose-headers": "ETag" },
		{ "access-control-expose-headers": "Accept-Ranges" },
		{ "access-control-expose-headers": "Content-Range" },
	]) {
		await assert.rejects(
			verifyPublicObjects({
				objects: [object],
				fetchImpl: publicFetch(object, { headers: corsHeaders }),
			}),
			/bytes, hash, metadata, or CORS do not match/,
		);
	}
	await assert.rejects(
		verifyPublicObjects({
			objects: [object],
			fetchImpl: publicFetch(object, { rangeStatus: 200 }),
		}),
		/byte-range content or metadata does not match/,
	);
});

test("verifyPublicObjects retries only the bounded CloudFront propagation probe", async (t) => {
	const { object } = objectFixture();
	const fetchImpl = publicFetch(object, { cloudfrontFullFailures: 1 });
	const sleeps = [];

	await verifyPublicObjects({
		objects: [object],
		fetchImpl,
		sleepImpl: async (ms) => sleeps.push(ms),
		cloudfrontRetryDelayMs: 7,
	});

	assert.deepEqual(sleeps, [7]);
	const directFullReads = fetchImpl.calls.filter(
		(call) => new URL(call.url).origin === PUBLIC_BASE && !call.init.headers.Range,
	);
	const cloudfrontFullReads = fetchImpl.calls.filter(
		(call) => new URL(call.url).origin === CLOUDFRONT_BASE && !call.init.headers.Range,
	);
	assert.equal(directFullReads.length, 1);
	assert.equal(cloudfrontFullReads.length, 2);
});

test("verifyPublicObjects remains bounded and fails when CloudFront never propagates", async (t) => {
	const { object } = objectFixture();
	const fetchImpl = publicFetch(object, { cloudfrontFullFailures: 2 });
	const sleeps = [];

	await assert.rejects(
		verifyPublicObjects({
			objects: [object],
			fetchImpl,
			sleepImpl: async (ms) => sleeps.push(ms),
			cloudfrontAttempts: 2,
			cloudfrontRetryDelayMs: 7,
		}),
		/does not return the object/,
	);
	assert.deepEqual(sleeps, [7]);
});

test("the manual workflow is owner-gated, environment-gated, pinned, and write-safe by default", () => {
	const workflow = readFileSync(
		new URL("../../.github/workflows/manual-recitation-upload.yml", import.meta.url),
		"utf8",
	);
	assert.match(workflow, /workflow_dispatch:/);
	assert.doesNotMatch(workflow, /^  push:/m);
	assert.doesNotMatch(workflow, /^  pull_request/m);
	assert.match(workflow, /github\.event_name == 'workflow_dispatch'/);
	assert.match(workflow, /github\.repository == 'bible-on-site\/bible-on-site'/);
	assert.match(workflow, /github\.repository_id == '810119373'/);
	assert.match(workflow, /github\.repository_owner_id == '171557592'/);
	assert.match(workflow, /github\.ref == 'refs\/heads\/master'/);
	assert.match(workflow, /github\.actor == 'doradsoft'/);
	assert.match(workflow, /github\.actor_id == '5598420'/);
	assert.match(workflow, /github\.triggering_actor == 'doradsoft'/);
	assert.match(workflow, /github\.run_attempt == '1'/);
	assert.match(workflow, /test "\$GITHUB_RUN_ATTEMPT" = "1"/);
	assert.match(workflow, /test "\$GITHUB_REPOSITORY_ID" = "810119373"/);
	assert.match(workflow, /test "\$GITHUB_REPOSITORY_OWNER_ID" = "171557592"/);
	assert.match(workflow, /test "\$GITHUB_ACTOR_ID" = "5598420"/);
	assert.ok(workflow.includes(`environment: ${PRODUCTION_ENVIRONMENT}`));
	const dryRunInput = workflow.slice(
		workflow.indexOf("      dry_run:"),
		workflow.indexOf("\n\npermissions:"),
	);
	assert.ok(dryRunInput.includes("        required: true"));
	assert.ok(dryRunInput.includes("        type: boolean"));
	assert.ok(dryRunInput.includes("        default: true"));
	assert.match(workflow, /confirm_corrected_mp3_sha256/);
	assert.match(workflow, /test "\$DRY_RUN_INPUT" = "true" \|\| test "\$DRY_RUN_INPUT" = "false"/);
	assert.match(workflow, /contents: write/);
	assert.match(workflow, /draft release listings are visible only to push-capable tokens/i);
	assert.ok(workflow.includes("AWS_MANUAL_RECITATION_UPLOAD_ROLE_ARN"));
	assert.ok(workflow.includes(`arn:aws:iam::*:role/${DEDICATED_ROLE_NAME}`));
	assert.ok(workflow.includes("allowed-account-ids: ${{ steps.aws_role.outputs.account_id }}"));
	assert.ok(!workflow.includes("AWS_DEPLOY_ROLE_ARN"));
	assert.ok(!workflow.includes("250598594267"));
	assert.equal((workflow.match(/node-version-file: \.nvmrc/g) ?? []).length, 2);
	assert.ok(workflow.includes("bun-version-file: devops/package.json"));
	assert.equal((workflow.match(/token: ""/g) ?? []).length, 3);
	for (const [, action] of workflow.matchAll(/uses: ([^\s]+)/g)) {
		assert.match(action, /@[0-9a-f]{40}$/, `${action}: production write action is not commit-SHA pinned`);
	}
});

test("the manual workflow splits token use, exact asset download, and token-free verification", () => {
	const workflow = readFileSync(
		new URL("../../.github/workflows/manual-recitation-upload.yml", import.meta.url),
		"utf8",
	);
	const download = workflowStep(workflow, "Download exact payload transport assets");
	const verify = workflowStep(workflow, "Verify payload transport without repository token");
	assert.ok(workflow.indexOf("Download exact payload transport assets") < workflow.indexOf("Verify payload transport without repository token"));
	assert.match(download, /GH_TOKEN/);
	assert.match(download, /gh release view/);
	assert.match(download, /--pattern "\$EXPECTED_MP3_SHA256\.mp3"/);
	assert.match(download, /--pattern "\$EXPECTED_OPUS_SHA256\.ogg"/);
	assert.doesNotMatch(verify, /GH_TOKEN/);
	assert.match(verify, /--verify-release-assets=release-assets\.json/);
	assert.match(verify, /payload --verify-only/);
});

test("the manual workflow checks the contract before download and separates public verification", () => {
	const workflow = readFileSync(
		new URL("../../.github/workflows/manual-recitation-upload.yml", import.meta.url),
		"utf8",
	);
	assert.ok(
		workflow.indexOf("Require the corrected-edition consumption contract") <
			workflow.indexOf("Download exact payload transport assets"),
	);
	assert.match(workflow, /--check-contract/);
	const uploadStep = workflowStep(workflow, "Run the guarded dry run or conditional upload");
	assert.match(uploadStep, /\[ "\$DRY_RUN_INPUT" = "false" \]/);
	assert.match(uploadStep, /--write/);
	assert.match(uploadStep, /test "\$DRY_RUN_INPUT" = "true"/);
	assert.match(uploadStep, /--dry-run/);
	const verificationJob = workflow.slice(workflow.indexOf("\n  verify-publication:"));
	assert.match(verificationJob, /needs: upload/);
	assert.match(verificationJob, /if: needs\.upload\.outputs\.write_enabled == 'true'/);
	assert.match(verificationJob, /--verify-public/);
	assert.doesNotMatch(verificationJob, /id-token: write/);
});

test("the reference roles separate broad deployment from exact-key manual upload", () => {
	const template = readFileSync(
		new URL("../../docs/aws/cloudformation/github-oidc.yaml", import.meta.url),
		"utf8",
	);
	const sharedPolicy = cloudformationResource(template, "GitHubActionsECRDeployPolicy");
	assert.ok(!sharedPolicy.includes("S3CorrectedPerek294Recitation"));
	assert.ok(!sharedPolicy.includes(MP3_SHA256));
	assert.ok(!sharedPolicy.includes(OPUS_SHA256));

	const role = cloudformationResource(template, "GitHubActionsManualRecitationUploadRole");
	assert.ok(role.includes(`RoleName: ${DEDICATED_ROLE_NAME}`));
	assert.ok(role.includes("token.actions.githubusercontent.com:aud: sts.amazonaws.com"));
	assert.ok(
		role.includes(
			`repo:\${GitHubOrg}/\${GitHubRepo}:environment:${PRODUCTION_ENVIRONMENT}`,
		),
	);
	assert.ok(
		role.includes(
			`repo:\${GitHubOrg}@171557592/\${GitHubRepo}@810119373:environment:${PRODUCTION_ENVIRONMENT}`,
		),
	);
	assert.ok(role.includes("token.actions.githubusercontent.com:ref: refs/heads/master"));
	assert.ok(role.includes('token.actions.githubusercontent.com:repository_id: "810119373"'));
	assert.ok(role.includes('token.actions.githubusercontent.com:repository_owner_id: "171557592"'));
	assert.ok(role.includes('token.actions.githubusercontent.com:actor_id: "5598420"'));

	const policy = cloudformationResource(template, "GitHubActionsManualRecitationUploadPolicy");
	assert.ok(policy.includes("S3CorrectedPerek294RecitationRead"));
	assert.ok(policy.includes("S3CorrectedPerek294RecitationConditionalPut"));
	assert.ok(policy.includes('s3:if-none-match: "*"'));
	assert.ok(
		policy.includes(
			`recordings/corrected/${MP3_SHA256}/294_record.mp3`,
		),
	);
	assert.ok(policy.includes(`recordings/opus-24k/${OPUS_SHA256}.ogg`));
	assert.ok(!template.includes("bible-on-site-assets/recordings/*"));
	assert.ok(template.includes("AWS_MANUAL_RECITATION_UPLOAD_ROLE_ARN"));
});

test("the production-access documentation preserves the sequencing and Dorad-only live boundary", () => {
	const documentation = readFileSync(
		new URL("../../docs/aws/github-actions-production-access.md", import.meta.url),
		"utf8",
	);
	assert.ok(documentation.includes(PRODUCTION_ENVIRONMENT));
	assert.ok(documentation.includes("AWS_MANUAL_RECITATION_UPLOAD_ROLE_ARN"));
	assert.ok(documentation.includes("assumed dedicated role name"));
	assert.ok(documentation.includes("doradsoft` is the sole required reviewer"));
	assert.ok(documentation.includes("only the `master` branch"));
	assert.ok(documentation.includes("corrected-edition consumption contract from #4177"));
	assert.ok(documentation.includes("Human listening acceptance"));
	assert.ok(documentation.includes("intentionally manual"));
	assert.ok(documentation.includes("repo:bible-on-site/bible-on-site:environment:manual-recitation-upload-production"));
	assert.ok(documentation.includes("repo:bible-on-site@171557592/bible-on-site@810119373:environment:manual-recitation-upload-production"));
	assert.ok(documentation.includes("immutable repository id `810119373`"));
	assert.ok(documentation.includes("repository owner id\n     `171557592`"));
	assert.ok(documentation.includes("trust actor id exactly `5598420`"));
	assert.ok(documentation.includes("run is the first\nattempt"));
	assert.ok(documentation.includes("fresh explicit dispatch"));
	assert.ok(documentation.includes("`dry_run` defaults to `true`"));
	assert.ok(documentation.includes("never calls `PutObject`"));
	assert.ok(documentation.includes("separate non-mutating verification stage"));
});
