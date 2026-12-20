import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	assertMergeQueueEmpty,
	awaitMergeQueueIdle,
	executeVersionBumpsWithIdleQueue,
	MergeQueueBusyError,
	createMergeQueueIO,
	mergeQueueEntryCount,
	modulesToBump,
	nextReleaseVersion,
	publishesToMaster,
	type QueueIdlePublishDeps,
	type ReleaseNeeds,
	rewriteAppVersions,
	rewriteCargoVersions,
	rewritePackageVersions,
} from "./bump-module-versions.ts";

describe("modulesToBump", () => {
	it("a successful explicit service recovery bumps only its released/collided services", () => {
		const needs: ReleaseNeeds = {
			release_website: { result: "skipped", outputs: {} },
			release_api: { result: "skipped", outputs: {} },
			release_app: { result: "skipped", outputs: {} },
			release_admin: { result: "success", outputs: { released: "true" } },
			release_bulletin: { result: "success", outputs: { needs_bump: "true" } },
		};
		assert.deepEqual(modulesToBump(needs, "released"), ["admin"]);
		assert.deepEqual(modulesToBump(needs, "retry"), ["bulletin"]);
	});
	it("ignores outputs from a failed release/dispatch", () => {
		const needs: ReleaseNeeds = {
			release_website: {
				result: "failure",
				outputs: { released: "true", needs_bump: "true" },
			},
		};
		assert.deepEqual(modulesToBump(needs, "released"), []);
		assert.deepEqual(modulesToBump(needs, "retry"), []);
	});
	it("selects released modules and ignores missing or skipped jobs", () => {
		const skipped = { result: "skipped", outputs: {} };
		const needs: ReleaseNeeds = {
			release_website: { result: "success", outputs: { released: "true" } },
			release_api: { result: "success", outputs: {} },
			release_app: { result: "success", outputs: { released: "true" } },
			release_admin: skipped,
		};
		assert.deepEqual(modulesToBump(needs, "released"), ["website", "app"]);
	});

	it("selects only modules that need a retry bump", () => {
		const skipped = { result: "skipped", outputs: {} };
		const needs: ReleaseNeeds = {
			release_website: { result: "success", outputs: { needs_bump: "true" } },
			release_api: skipped,
			release_app: { result: "success", outputs: { released: "true" } },
			release_admin: { result: "success", outputs: { needs_bump: "true" } },
		};
		assert.deepEqual(modulesToBump(needs, "retry"), ["website", "admin"]);
	});
});

describe("nextReleaseVersion", () => {
	it("does not bump a current version above the latest release", () => {
		assert.equal(nextReleaseVersion("5.0.118", "5.0.117", false), null);
	});

	it("bumps when the current version equals the latest release", () => {
		assert.equal(nextReleaseVersion("5.0.117", "5.0.117", false), "5.0.118");
	});

	it("does not bump without a release unless forced", () => {
		assert.equal(nextReleaseVersion("1.0.0", null, false), null);
	});

	it("force-bumps above the greater current and released version", () => {
		assert.equal(nextReleaseVersion("5.0.119", "5.0.118", true), "5.0.120");
	});

	it("force-bumps above a newer released version", () => {
		assert.equal(nextReleaseVersion("5.0.117", "5.0.118", true), "5.0.119");
	});

	it("force-bumps when no release exists", () => {
		assert.equal(nextReleaseVersion("0.1.0", null, true), "0.1.1");
	});
});

describe("rewritePackageVersions", () => {
	it("bumps the manifest version and leaves the bun lockfile untouched", () => {
		const packageText = '{"name":"package","version":"0.1.25"}';
		const lockText =
			'{\n  "lockfileVersion": 3,\n  "configVersion": 1,\n  "workspaces": {}\n}\n';
		const updated = rewritePackageVersions(packageText, lockText, "0.1.26");
		assert.equal(updated.packageText, '{"name":"package","version":"0.1.26"}');
		assert.equal(updated.lockText, lockText);
	});

	it("rejects an npm-format lockfile", () => {
		assert.throws(
			() =>
				rewritePackageVersions(
					'{"name":"package","version":"0.1.25"}',
					'{"name":"package","version":"0.1.25","packages":{"":{"version":"0.1.25"}}}',
					"0.1.26",
				),
			/Expected bun\.lock content/,
		);
	});
});

describe("rewriteCargoVersions", () => {
	it("bumps the manifest and the package's own lock entry", () => {
		const updated = rewriteCargoVersions(
			'[package]\nname = "crate"\nversion = "0.1.25"\n\n[dependencies]\nserde = { version = "1" }\n',
			'[[package]]\nname = "crate"\nversion = "0.1.25"\n\n[[package]]\nname = "other"\nversion = "0.1.25"\n',
			"0.1.25",
			"0.1.26",
		);
		assert.match(updated.tomlText, /^version = "0\.1\.26"$/m);
		assert.match(updated.tomlText, /serde = \{ version = "1" \}/);
		assert.match(updated.lockText, /name = "crate"\nversion = "0\.1\.26"/);
		assert.match(updated.lockText, /name = "other"\nversion = "0\.1\.25"/);
	});
});

describe("rewriteAppVersions", () => {
	const csproj = (display: string, shared: number, windows: number) =>
		[
			`<ApplicationDisplayVersion>${display}</ApplicationDisplayVersion>`,
			`<ApplicationVersion Condition="$(X) != 'windows'">${shared}</ApplicationVersion>`,
			`<ApplicationVersion Condition="$(X) == 'windows'">${windows}</ApplicationVersion>`,
		].join("\n");

	it("keeps platform build numbers aligned with the display version", () => {
		assert.equal(
			rewriteAppVersions(csproj("5.0.111", 50000111, 0), "5.1.112"),
			csproj("5.1.112", 50100112, 0),
		);
	});

	it("advances the shared build number when a minor bump resets the patch", () => {
		assert.equal(
			rewriteAppVersions(csproj("5.0.224", 50000224, 0), "5.1.0"),
			csproj("5.1.0", 50100000, 0),
		);
	});

	it("advances the shared build number on the first patch after a minor bump", () => {
		assert.equal(
			rewriteAppVersions(csproj("5.1.0", 50100000, 0), "5.1.1"),
			csproj("5.1.1", 50100001, 0),
		);
	});
});

describe("mergeQueueEntryCount", () => {
	const data = (totalCount: unknown, nameWithOwner = "o/r") => ({
		repository: {
			nameWithOwner,
			mergeQueue: { entries: { totalCount } },
		},
	});

	it("returns the total entry count of the queue", () => {
		assert.equal(mergeQueueEntryCount(data(3), "o/r"), 3);
		assert.equal(mergeQueueEntryCount(data(0), "o/r"), 0);
	});

	it("rejects a response for another repository", () => {
		assert.throws(
			() => mergeQueueEntryCount(data(1, "other/repo"), "o/r"),
			/unexpected repository/,
		);
		assert.throws(() => mergeQueueEntryCount({}, "o/r"), /unexpected repository/);
	});

	it("rejects a missing queue or count", () => {
		assert.throws(
			() => mergeQueueEntryCount({ repository: { nameWithOwner: "o/r", mergeQueue: null } }, "o/r"),
			/no queue/,
		);
		assert.throws(() => mergeQueueEntryCount(data(undefined), "o/r"), /total entry count/);
		assert.throws(() => mergeQueueEntryCount(data("3"), "o/r"), /total entry count/);
		assert.throws(() => mergeQueueEntryCount(data(1.5), "o/r"), /total entry count/);
	});
});

describe("awaitMergeQueueIdle", () => {
	function fakeIO(counts: number[]) {
		let clock = 0;
		let reads = 0;
		const delays: number[] = [];
		return {
			delays,
			reads: () => reads,
			io: {
				fetchEntryCount: async () => counts[Math.min(reads++, counts.length - 1)],
				delay: async (ms: number) => {
					delays.push(ms);
					clock += ms;
				},
				now: () => clock,
			},
		};
	}
	const limits = {
		timeoutMs: 1_000_000,
		busyPollMs: 60_000,
		emptyConfirmations: 2,
		confirmPollMs: 10_000,
	};

	it("returns after two consecutive empty reads", async () => {
		const { io, delays } = fakeIO([0, 0]);
		const result = await awaitMergeQueueIdle(io, limits);
		assert.equal(result.exhausted, false);
		assert.deepEqual(delays, [10_000]);
	});

	it("waits out a busy queue with busy-interval polls", async () => {
		const { io, delays } = fakeIO([2, 1, 0, 0]);
		const result = await awaitMergeQueueIdle(io, limits);
		assert.equal(result.exhausted, false);
		assert.deepEqual(delays, [60_000, 60_000, 10_000]);
	});

	it("restarts the confirmation when the queue refills between empty reads", async () => {
		const { io, delays } = fakeIO([0, 3, 0, 0]);
		const result = await awaitMergeQueueIdle(io, limits);
		assert.equal(result.exhausted, false);
		assert.deepEqual(delays, [10_000, 60_000, 10_000]);
	});

	it("reports exhaustion when the queue never empties within the budget", async () => {
		const { io } = fakeIO([5]);
		const result = await awaitMergeQueueIdle(io, { ...limits, timeoutMs: 100_000 });
		assert.equal(result.exhausted, true);
		assert.ok(result.waitedMs >= 100_000);
	});
});

describe("publishesToMaster", () => {
	const actionsEnv = {
		GITHUB_ACTIONS: "true",
		GITHUB_EVENT_NAME: "push",
		GITHUB_REF: "refs/heads/master",
		GITHUB_JOB: "bump_versions",
	};

	it("is true for an explicit publish", () => {
		assert.equal(publishesToMaster(true, {}), true);
	});

	it("detects a legacy in-flight bump job", () => {
		assert.equal(publishesToMaster(false, actionsEnv), true);
	});

	it("is false outside the master bump job", () => {
		assert.equal(publishesToMaster(false, {}), false);
		assert.equal(
			publishesToMaster(false, { ...actionsEnv, GITHUB_EVENT_NAME: "pull_request" }),
			false,
		);
		assert.equal(
			publishesToMaster(false, { ...actionsEnv, GITHUB_REF: "refs/heads/other" }),
			false,
		);
		assert.equal(
			publishesToMaster(false, { ...actionsEnv, GITHUB_JOB: "other" }),
			false,
		);
		assert.equal(
			publishesToMaster(false, { ...actionsEnv, GITHUB_ACTIONS: "false" }),
			false,
		);
	});
});

describe("createMergeQueueIO", () => {
	const env = {
		GITHUB_REPOSITORY: "bible-on-site/bible-on-site",
		GITHUB_TOKEN: "token",
	};
	const okBody = {
		data: {
			repository: {
				nameWithOwner: "bible-on-site/bible-on-site",
				mergeQueue: { entries: { totalCount: 2 } },
			},
		},
	};

	function stubFetch(handler: () => { status: number; body: unknown }) {
		const calls: string[] = [];
		const original = globalThis.fetch;
		globalThis.fetch = (async (url: string) => {
			calls.push(String(url));
			const { status, body } = handler();
			return {
				ok: status >= 200 && status < 300,
				status,
				json: async () => body,
			} as Response;
		}) as typeof fetch;
		return { calls, restore: () => (globalThis.fetch = original) };
	}

	it("rejects a missing repository or token", () => {
		assert.throws(() => createMergeQueueIO({}), /GITHUB_REPOSITORY/);
		assert.throws(
			() => createMergeQueueIO({ GITHUB_REPOSITORY: "bad repo" }),
			/GITHUB_REPOSITORY/,
		);
		assert.throws(
			() => createMergeQueueIO({ GITHUB_REPOSITORY: "o/r" }),
			/GITHUB_TOKEN/,
		);
	});

	it("reads the queue entry count through the GraphQL API", async () => {
		const stub = stubFetch(() => ({ status: 200, body: okBody }));
		try {
			const io = createMergeQueueIO(env);
			assert.equal(await io.fetchEntryCount(), 2);
			assert.deepEqual(stub.calls, ["https://api.github.com/graphql"]);
		} finally {
			stub.restore();
		}
	});

	it("retries a transient failure before succeeding", async () => {
		let attempt = 0;
		const stub = stubFetch(() =>
			attempt++ === 0
				? { status: 502, body: {} }
				: { status: 200, body: okBody },
		);
		try {
			const io = createMergeQueueIO(env, 0);
			assert.equal(await io.fetchEntryCount(), 2);
		} finally {
			stub.restore();
		}
	});

	it("throws after repeated failures instead of pushing blind", async () => {
		const stub = stubFetch(() => ({ status: 500, body: {} }));
		try {
			const io = createMergeQueueIO(env, 0);
			await assert.rejects(io.fetchEntryCount(), /HTTP 500/);
		} finally {
			stub.restore();
		}
	});

	it("treats GraphQL errors as failures", async () => {
		const stub = stubFetch(() => ({
			status: 200,
			body: { errors: [{ message: "bad" }] },
		}));
		try {
			const io = createMergeQueueIO(env, 0);
			await assert.rejects(io.fetchEntryCount(), /GraphQL errors/);
		} finally {
			stub.restore();
		}
	});

	it("exposes the production delay and clock", async () => {
		const io = createMergeQueueIO(env);
		const before = io.now();
		await io.delay(1);
		assert.ok(io.now() >= before);
		io.log?.("coverage for the logging seam");
	});
});

describe("assertMergeQueueEmpty", () => {
	const env = {
		GITHUB_REPOSITORY: "bible-on-site/bible-on-site",
		GITHUB_TOKEN: "token",
	};
	const queueOutput = (totalCount: number) =>
		JSON.stringify({
			data: {
				repository: {
					nameWithOwner: "bible-on-site/bible-on-site",
					mergeQueue: { entries: { totalCount } },
				},
			},
		});

	it("passes when the queue is empty", () => {
		const calls: string[][] = [];
		assertMergeQueueEmpty(env, (command, args) => {
			calls.push([command, ...args]);
			return queueOutput(0);
		});
		assert.equal(calls.length, 1);
		assert.equal(calls[0][0], "gh");
	});

	it("throws MergeQueueBusyError when the queue refilled", () => {
		assert.throws(
			() => assertMergeQueueEmpty(env, () => queueOutput(2)),
			(error: unknown) =>
				error instanceof MergeQueueBusyError && /2 entries/.test(error.message),
		);
	});

	it("fails closed on a GraphQL error response", () => {
		assert.throws(
			() => assertMergeQueueEmpty(env, () => JSON.stringify({ errors: [{}] })),
			/GraphQL errors/,
		);
	});

	it("requires the repository and token", () => {
		assert.throws(() => assertMergeQueueEmpty({}, () => queueOutput(0)), /requires/);
		assert.throws(
			() => assertMergeQueueEmpty({ GITHUB_REPOSITORY: "o/r" }, () => queueOutput(0)),
			/requires/,
		);
	});
});

describe("executeVersionBumpsWithIdleQueue", () => {
	const publishingEnv = {
		GITHUB_ACTIONS: "true",
		GITHUB_EVENT_NAME: "push",
		GITHUB_REF: "refs/heads/master",
		GITHUB_JOB: "bump_versions",
		GITHUB_TOKEN: "token",
		GITHUB_REPOSITORY: "o/r",
	};
	const idleResult = { waitedMs: 0, exhausted: false };
	const needs: ReleaseNeeds = {};

	function deps(overrides: {
		execute?: () => string | undefined;
		idle?: { waitedMs: number; exhausted: boolean };
	}) {
		const logs: string[] = [];
		const deps: QueueIdlePublishDeps = {
			awaitIdle: async () => overrides.idle ?? idleResult,
			execute: overrides.execute ?? (() => "summary"),
			log: (message: string) => logs.push(message),
			maxRounds: 3,
		};
		return { logs, deps };
	}

	it("executes without any idle wait when not publishing", async () => {
		const { deps: d } = deps({});
		let idleCalls = 0;
		d.awaitIdle = async () => {
			idleCalls++;
			return idleResult;
		};
		const summary = await executeVersionBumpsWithIdleQueue(needs, "all", false, {}, d);
		assert.equal(summary, "summary");
		assert.equal(idleCalls, 0);
	});

	it("waits for the idle queue before publishing", async () => {
		const { deps: d } = deps({ idle: { waitedMs: 5000, exhausted: false } });
		const summary = await executeVersionBumpsWithIdleQueue(needs, "all", true, publishingEnv, d);
		assert.equal(summary, "summary");
	});

	it("warns and skips publication when the idle budget is exhausted", async () => {
		const { deps: d, logs } = deps({ idle: { waitedMs: 999, exhausted: true } });
		let executions = 0;
		d.execute = () => {
			executions++;
			return "summary";
		};
		const summary = await executeVersionBumpsWithIdleQueue(needs, "all", true, publishingEnv, d);
		assert.equal(summary, undefined);
		assert.ok(logs.some((line) => line.includes("stayed busy")));
		assert.ok(logs.some((line) => line.includes("skipping the version-bump publication")));
		assert.equal(executions, 0);
	});

	it("executes after the queue is idle-confirmed", async () => {
		const { deps: d } = deps({});
		let executions = 0;
		d.execute = () => {
			executions++;
			return "summary";
		};
		const summary = await executeVersionBumpsWithIdleQueue(needs, "all", true, publishingEnv, d);
		assert.equal(summary, "summary");
		assert.equal(executions, 1);
	});

	it("warns and skips publication without a token", async () => {
		const { deps: d, logs } = deps({});
		let idleCalls = 0;
		let executions = 0;
		d.awaitIdle = async () => {
			idleCalls++;
			return idleResult;
		};
		d.execute = () => {
			executions++;
			return "summary";
		};
		const env = { ...publishingEnv } as Record<string, string>;
		delete env.GITHUB_TOKEN;
		const summary = await executeVersionBumpsWithIdleQueue(needs, "all", true, env, d);
		assert.equal(summary, undefined);
		assert.equal(idleCalls, 0);
		assert.equal(executions, 0);
		assert.ok(logs.some((line) => line.includes("GITHUB_TOKEN unavailable")));
		assert.ok(logs.some((line) => line.includes("skipping the version-bump publication")));
	});

	it("re-waits when the queue refills during publication", async () => {
		let attempts = 0;
		const { deps: d, logs } = deps({
			execute: () => {
				attempts++;
				if (attempts === 1) throw new MergeQueueBusyError(1);
				return "summary";
			},
		});
		const summary = await executeVersionBumpsWithIdleQueue(needs, "all", true, publishingEnv, d);
		assert.equal(summary, "summary");
		assert.equal(attempts, 2);
		assert.ok(logs.some((line) => line.includes("refilled")));
	});

	it("gives up after the bounded re-wait rounds", async () => {
		const { deps: d } = deps({
			execute: () => {
				throw new MergeQueueBusyError(1);
			},
		});
		await assert.rejects(
			executeVersionBumpsWithIdleQueue(needs, "all", true, publishingEnv, d),
			MergeQueueBusyError,
		);
	});

	it("rethrows errors unrelated to the queue", async () => {
		const { deps: d } = deps({
			execute: () => {
				throw new Error("push failed");
			},
		});
		await assert.rejects(
			executeVersionBumpsWithIdleQueue(needs, "all", true, publishingEnv, d),
			/push failed/,
		);
	});
});
