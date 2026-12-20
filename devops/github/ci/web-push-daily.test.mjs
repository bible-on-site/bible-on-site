import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const workflow = readFileSync(
	new URL("../../../.github/workflows/web-push-daily.yml", import.meta.url),
	"utf8",
).replace(/\r\n/g, "\n");
const script = workflow
	.split("        run: |\n")[1]
	.trimEnd()
	.split("\n")
	.map((line) => line.slice(10))
	.join("\n");
const shell =
	process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash";
// Native Windows jq otherwise translates embedded LF to CRLF; the runner
// uses Linux jq and must preserve the input's exact bytes.
const mock = `${process.platform === "win32" ? 'jq() { command jq --binary "$@"; }' : ""}
curl() {
  printf '%s\\0' "$@" > "$CURL_ARGUMENTS"
  printf '{"sent":1}\\n'
}
`;

function run(event, curl = mock) {
	const directory = mkdtempSync(join(tmpdir(), "web-push-daily-"));
	const eventPath = join(directory, "event.json");
	const argsPath = join(directory, "curl-arguments");
	writeFileSync(
		eventPath,
		typeof event === "string" ? event : JSON.stringify(event),
	);
	try {
		const result = spawnSync(
			shell,
			["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", curl + script],
			{
				encoding: "utf8",
				env: {
					...process.env,

					GITHUB_EVENT_PATH: eventPath.split("\\").join("/"),
					CURL_ARGUMENTS: argsPath.split("\\").join("/"),
					PUSH_SEND_SECRET: "test-send-secret",
					SITE_ORIGIN: "https://example.test",
				},
			},
		);
		return {
			...result,
			args: existsSync(argsPath)
				? readFileSync(argsPath, "utf8").split("\0").slice(0, -1)
				: [],
		};
	} finally {
		assert.ok(directory.startsWith(join(tmpdir(), "web-push-daily-")));
		rmSync(directory, { recursive: true, force: true });
	}
}

test("GitHub can only dispatch a targeted test", () => {
	assert.match(workflow, /^on:\n  workflow_dispatch:\n    inputs:\n      endpoint:/m);
	assert.doesNotMatch(workflow, /^  schedule:/m);
});

test("masks the manual endpoint and sends only that subscription", () => {
	const endpoint = "https://fcm.googleapis.com/fcm/send/private-token";
	const result = run({ inputs: { endpoint } });
	assert.equal(result.status, 0, result.stderr);

	assert.ok(result.stdout.endsWith(`::add-mask::${endpoint}\n{"sent":1}\n`));
	assert.equal(result.stderr, "");
	assert.deepEqual(JSON.parse(result.args[result.args.indexOf("--data") + 1]), {
		endpoint,
	});
	assert.ok(result.args.includes("Authorization: Bearer test-send-secret"));
	assert.equal(result.args.at(-1), "https://example.test/api/push/daily");
	// A step env value is printed before any run-script masking takes effect.
	assert.doesNotMatch(workflow, /\$\{\{\s*inputs\.endpoint\s*\}\}/);
});

test("encodes manual input as JSON and prevents logging command injection", () => {
	const endpoint =
		'https://fcm.googleapis.com/private%20"\\\r\n::warning::private';
	const result = run({ inputs: { endpoint } });
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(JSON.parse(result.args[result.args.indexOf("--data") + 1]), {
		endpoint,
	});
	const escaped = endpoint
		.split("%")
		.join("%25")
		.split("\r")
		.join("%0D")
		.split("\n")
		.join("%0A");
	assert.ok(result.stdout.endsWith(`::add-mask::${escaped}\n{"sent":1}\n`));
	assert.equal(result.stderr, "");
});

for (const event of [
	{},
	{ inputs: {} },
	{ inputs: { endpoint: "" } },
	{ inputs: { endpoint: null } },
	{ inputs: { endpoint: 42 } },
]) {
	test(`rejects invalid manual input before a network request: ${JSON.stringify(event)}`, () => {
		const result = run(event);
		assert.equal(result.status, 4, result.stderr);
			assert.deepEqual(result.args, []);
		assert.ok(!result.stdout.includes("::add-mask::"));
	});
}

test("rejects malformed event JSON before a network request", () => {
	const result = run('{"inputs":');
	assert.notEqual(result.status, 0);
		assert.deepEqual(result.args, []);
		assert.ok(!result.stdout.includes("::add-mask::"));
		assert.match(result.stderr, /parse error/);
});

const template = readFileSync(
	new URL("../../../docs/aws/cloudformation/web-push-schedule.yaml", import.meta.url),
	"utf8",
).replace(/\r\n/g, "\n");
const source = template.match(/        ZipFile: \|\n((?: {10}.*\n|\n)+)/)[1]
	.split("\n").map((line) => line.slice(10)).join("\n");
const scheduledAt = "2026-12-15T08:00:00Z";
const scheduleEvent = { kind: "web-push.schedule", scheduledAt };

function simulateSender(status, body, secret = "test-send-secret", now = Date.parse(scheduledAt)) {
	const calls = [];
	const logs = [];
	const credentials = [];
	const exports = {};
	runInNewContext(source, {
		exports,
		require(name) {
			assert.equal(name, "@aws-sdk/client-ssm");
			return {
				GetParameterCommand: class {
					constructor(params) {
						credentials.push(params);
					}
				},
				SSMClient: class {
					async send() {
						return { Parameter: { Value: secret } };
					}
				},
			};
		},
		fetch(url, options) {
			calls.push({ url, options });
			return new Response(JSON.stringify(body), { status });
		},
		console: { log: (entry) => logs.push(entry) },
		Date: { now: () => now, parse: Date.parse },
		AbortSignal,
	});
	return { handler: exports.handler, calls, credentials, logs };
}

test("starts disabled and uses Jerusalem study mornings in AWS", () => {
	assert.match(template, /ScheduleState:\n    Type: String\n    Default: DISABLED/);
	assert.match(template, /State: !Ref ScheduleState/);
	assert.match(template, /ScheduleExpression: cron\(0\/15 10-11 \? \* SUN-THU \*\)/);
	assert.match(template, /ScheduleExpressionTimezone: Asia\/Jerusalem/);
	assert.match(template, /FlexibleTimeWindow:\n        Mode: "OFF"/);
	assert.match(template, /Action: lambda:InvokeFunction\n                Resource: !GetAtt Sender.Arn/);
	assert.match(template, /Action: ssm:GetParameter\n                Resource: !Sub "[^"]*:parameter\/bible-on-site-push-send-secret"/);
	assert.match(template, /"kind":"web-push.schedule","scheduledAt":"<aws.scheduler.scheduled-time>"/);
});

test("AWS invokes the existing scheduled sender and logs the delivery counts", async () => {
	const sender = simulateSender(200, { sent: 1, duplicates: 2 });
	await sender.handler(scheduleEvent);
	assert.equal(sender.calls.length, 1);
	const [{ url, options }] = sender.calls;
	assert.equal(url, "https://xn--febl3a.co.il/api/push/daily");
	assert.equal(options.method, "POST");
	assert.equal(options.body, undefined);
	assert.equal(options.redirect, "error");
	assert.equal(options.headers.Authorization, "Bearer test-send-secret");
	assert.deepEqual(JSON.parse(JSON.stringify(sender.credentials)), [
		{ Name: "bible-on-site-push-send-secret", WithDecryption: true },
	]);
	assert.deepEqual(sender.logs.map(JSON.parse), [{ scheduledAt, sent: 1, duplicates: 2 }]);
});

test("checks AWS authentication using a request that cannot send a reminder", async () => {
	const sender = simulateSender(400, { error: "Invalid endpoint" });
	await sender.handler({ kind: "web-push.verify" });
	assert.equal(sender.calls[0].options.body, "{}");
	assert.equal(sender.calls[0].options.headers["Content-Type"], "application/json");
	assert.deepEqual(sender.logs.map(JSON.parse), [{ verified: true }]);
});

test("fails malformed or stale scheduled events before fetching credentials", async () => {
	const sender = simulateSender(200, {}, "test-send-secret", Date.parse(scheduledAt) + 900_000);
	for (const event of [undefined, {}, { kind: "web-push.schedule" }, scheduleEvent]) {
		await assert.rejects(sender.handler(event), /Invalid reminder invocation|outside its scheduled slot/);
	}
	assert.equal(sender.credentials.length, 0);
	assert.equal(sender.calls.length, 0);
});

test("fails without a credential and surfaces a total send failure", async () => {
	const missing = simulateSender(200, {}, "");
	await assert.rejects(missing.handler(scheduleEvent), /Missing web push sender credential/);
	assert.equal(missing.calls.length, 0);
	const failing = simulateSender(502, {});
	await assert.rejects(failing.handler(scheduleEvent), /Unexpected web push sender status 502/);
	assert.equal(failing.logs.length, 0);
	const denied = simulateSender(401, {});
	await assert.rejects(denied.handler({ kind: "web-push.verify" }), /Unexpected web push sender status 401/);
});

test("reports a protected outside-window skip without treating it as a send", async () => {
	const sender = simulateSender(200, { skipped: "outside-jerusalem-reminder-window" });
	await sender.handler(scheduleEvent);
	assert.deepEqual(sender.logs.map(JSON.parse), [
		{ scheduledAt, skipped: "outside-jerusalem-reminder-window" },
	]);
});