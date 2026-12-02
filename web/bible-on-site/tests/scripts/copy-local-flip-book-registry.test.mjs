import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { prepareDevDependencies } from "../../scripts/predev-deps.mjs";
import { fixture } from "../../scripts/test-support/flip-book-fixture.mjs";
import {
	NPM_VERSION,
	toggleFlipBookDependency,
} from "../../scripts/toggle-flip-book-dep.mjs";

test("failed registry restoration rolls back the working local copy", (t) => {
	const f = fixture(t);
	prepareDevDependencies(f.project, { env: {}, run: f.run });
	assert.throws(
		() =>
			prepareDevDependencies(f.project, {
				env: { USE_LOCAL_FLIP_BOOK: "0" },
				run: (command, options) => {
					f.run(command, options);
					throw new Error("registry unavailable");
				},
			}),
		/registry unavailable/,
	);
	assert.equal(
		f.read(path.join(f.target, "dist", "flip-book.js"), "utf8"),
		"fresh source",
	);
	assert.ok(f.exists(path.join(f.target, ".local-flip-book")));
});

test("npm mode restores a same-version copied override despite inherited local opt-in", (t) => {
	const f = fixture(t, {
		localVersion: NPM_VERSION,
		publishedVersion: NPM_VERSION,
	});
	prepareDevDependencies(f.project, {
		env: { USE_LOCAL_FLIP_BOOK: "1" },
		run: f.run,
	});
	f.commands.length = 0;
	toggleFlipBookDependency("npm", {
		projectRoot: f.project,
		env: { USE_LOCAL_FLIP_BOOK: "1" },
		run: f.run,
	});
	assert.deepEqual(
		f.commands.map((call) => call.command),
		["bun install --prefer-offline"],
	);
	assert.equal(f.commands[0].env.USE_LOCAL_FLIP_BOOK, "0");
	assert.equal(
		f.read(path.join(f.target, "dist", "flip-book.js"), "utf8"),
		"published build",
	);
	assert.ok(!f.exists(path.join(f.target, ".local-flip-book")));
	assert.equal(
		f.read(path.join(f.react, "dist", "flip-book.js"), "utf8"),
		"fresh source",
	);
});

test("npm mode rolls back a same-version copied override when restoration fails", (t) => {
	const f = fixture(t, {
		localVersion: NPM_VERSION,
		publishedVersion: NPM_VERSION,
	});
	prepareDevDependencies(f.project, {
		env: { USE_LOCAL_FLIP_BOOK: "1" },
		run: f.run,
	});
	assert.throws(
		() =>
			toggleFlipBookDependency("npm", {
				projectRoot: f.project,
				env: {},
				run: (command, options) => {
					f.run(command, options);
					throw new Error("registry unavailable");
				},
			}),
		/registry unavailable/,
	);
	assert.equal(
		f.read(path.join(f.target, "dist", "flip-book.js"), "utf8"),
		"fresh source",
	);
	assert.ok(f.exists(path.join(f.target, ".local-flip-book")));
});

test("npm mode restores same-version legacy junctions and rolls back without altering their source", (t) => {
	const f = fixture(t, {
		localVersion: NPM_VERSION,
		publishedVersion: NPM_VERSION,
	});
	f.run("bun run build", { cwd: f.repo });
	f.mkdir(path.dirname(f.target));
	f.junction(f.react, f.target);
	assert.throws(
		() =>
			toggleFlipBookDependency("npm", {
				projectRoot: f.project,
				env: {},
				run: () => {
					throw new Error("offline");
				},
			}),
		/offline/,
	);
	assert.equal(f.isLink(f.target), true);
	assert.equal(
		f.read(path.join(f.react, "dist", "flip-book.js"), "utf8"),
		"fresh source",
	);
	toggleFlipBookDependency("npm", {
		projectRoot: f.project,
		env: {},
		run: f.run,
	});
	assert.equal(f.isLink(f.target), false);
	assert.equal(
		f.read(path.join(f.target, "dist", "flip-book.js"), "utf8"),
		"published build",
	);
	assert.equal(
		f.read(path.join(f.react, "dist", "flip-book.js"), "utf8"),
		"fresh source",
	);
});
