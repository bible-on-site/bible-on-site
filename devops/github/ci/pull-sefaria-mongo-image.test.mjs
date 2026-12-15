import assert from "node:assert/strict";
import { test } from "node:test";
import { pullSefariaMongoImage } from "./pull-sefaria-mongo-image.mjs";

const archivePath = "/tmp/sefaria-mongo-image.tar";
const baseEnv = {
	GITHUB_ACTOR: "octocat",
	GITHUB_RUN_ID: "12345",
	GH_TOKEN: "token",
	IS_SEFARIA_MONGO_AVAILABLE: "true",
	CAN_PUBLISH_SEFARIA_MONGO: "true",
	SEFARIA_MONGO_IMAGE: "ghcr.io/bible-on-site/sefaria-mongo:test",
	SEFARIA_MONGO_IMAGE_ARTIFACT_NAME: "sefaria-mongo-image",
};

function fixture(t, envChanges = {}, responder = () => 0) {
	const env = { ...baseEnv, ...envChanges };
	const calls = [];
	const removals = [];
	const waits = [];
	const logs = [];
	t.mock.method(console, "log", (message) => {
		logs.push(String(message));
	});
	const spawn = (command, args, options) => {
		calls.push({ command, args, options });
		return { status: responder(command, args, calls.length) };
	};
	const wait = async (ms) => {
		waits.push(ms);
	};
	const remove = (path, options) => {
		removals.push({ path, options });
	};
	return {
		calls,
		removals,
		waits,
		logs,
		run: () => pullSefariaMongoImage({ env, spawn, wait, remove }),
	};
}

const commandLines = (calls) =>
	calls.map(({ command, args }) => [command, ...args]);

test("loads the same-run artifact when registry publication is unavailable", async (t) => {
	const f = fixture(t, {
		IS_SEFARIA_MONGO_AVAILABLE: "false",
		CAN_PUBLISH_SEFARIA_MONGO: "false",
	});

	await f.run();

	assert.deepEqual(commandLines(f.calls), [
		["gh", "run", "download", "12345", "-n", "sefaria-mongo-image", "-D", "/tmp"],
		["docker", "load", "--input", archivePath],
		["df", "-h", "/"],
	]);
	assert.deepEqual(f.removals, [
		{ path: archivePath, options: { force: true } },
	]);
	assert.equal(f.waits.length, 0);
});

for (const envChanges of [
	{ IS_SEFARIA_MONGO_AVAILABLE: "true", CAN_PUBLISH_SEFARIA_MONGO: "false" },
	{ IS_SEFARIA_MONGO_AVAILABLE: "false", CAN_PUBLISH_SEFARIA_MONGO: "true" },
]) {
	test(`uses the registry for ${JSON.stringify(envChanges)}`, async (t) => {
		const f = fixture(t, envChanges);

		await f.run();

		assert.deepEqual(commandLines(f.calls).slice(0, 2), [
			["docker", "login", "ghcr.io", "-u", "octocat", "--password-stdin"],
			["docker", "pull", "ghcr.io/bible-on-site/sefaria-mongo:test"],
		]);
	});
}

test("retries login and pull with the same linear delays before succeeding", async (t) => {
	let logins = 0;
	let pulls = 0;
	const f = fixture(t, {}, (command, args) => {
		if (command !== "docker") return 0;
		if (args[0] === "login") {
			logins++;
			return logins === 1 ? 1 : 0;
		}
		if (args[0] === "pull") {
			pulls++;
			return pulls === 1 ? 1 : 0;
		}
		return 0;
	});

	await f.run();

	assert.deepEqual(commandLines(f.calls), [
		["docker", "login", "ghcr.io", "-u", "octocat", "--password-stdin"],
		["docker", "login", "ghcr.io", "-u", "octocat", "--password-stdin"],
		["docker", "pull", "ghcr.io/bible-on-site/sefaria-mongo:test"],
		["docker", "login", "ghcr.io", "-u", "octocat", "--password-stdin"],
		["docker", "pull", "ghcr.io/bible-on-site/sefaria-mongo:test"],
		["df", "-h", "/"],
	]);
	for (const call of f.calls.filter(({ args }) => args[0] === "login")) {
		assert.equal(call.options.input, "token\n");
		assert.deepEqual(call.options.stdio, ["pipe", "inherit", "inherit"]);
	}
	assert.deepEqual(f.waits, [5000, 10000]);
	assert.deepEqual(f.logs, [
		"::warning::docker login/pull failed on attempt 1/5; retrying in 5s",
		"::warning::docker login/pull failed on attempt 2/5; retrying in 10s",
	]);
});

test("fails after five pull attempts without reporting disk space", async (t) => {
	const f = fixture(t, {}, (command, args) =>
		command === "docker" && args[0] === "login" ? 1 : 0,
	);

	await assert.rejects(f.run());

	assert.equal(
		f.calls.filter(({ command, args }) => command === "docker" && args[0] === "login").length,
		5,
	);
	assert.deepEqual(f.waits, [5000, 10000, 15000, 20000]);
	assert.deepEqual(f.logs, [
		"::warning::docker login/pull failed on attempt 1/5; retrying in 5s",
		"::warning::docker login/pull failed on attempt 2/5; retrying in 10s",
		"::warning::docker login/pull failed on attempt 3/5; retrying in 15s",
		"::warning::docker login/pull failed on attempt 4/5; retrying in 20s",
		"::error::Failed to pull ghcr.io/bible-on-site/sefaria-mongo:test after 5 attempts",
	]);
	assert.ok(!f.calls.some(({ command }) => command === "df"));
});

test("an artifact download failure stops before load, cleanup, and disk reporting", async (t) => {
	const f = fixture(
		t,
		{
			IS_SEFARIA_MONGO_AVAILABLE: "false",
			CAN_PUBLISH_SEFARIA_MONGO: "false",
		},
		(command) => (command === "gh" ? 1 : 0),
	);

	await assert.rejects(f.run());

	assert.deepEqual(commandLines(f.calls), [
		["gh", "run", "download", "12345", "-n", "sefaria-mongo-image", "-D", "/tmp"],
	]);
	assert.deepEqual(f.removals, []);
});
