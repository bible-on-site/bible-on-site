import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { runFlipBookHook } from "../../../../devops/flip-book-dep.mjs";
import { resolveLocalFlipBook } from "../../scripts/copy-local-flip-book.mjs";
import { prepareDevDependencies } from "../../scripts/predev-deps.mjs";
import { fixture } from "../../scripts/test-support/flip-book-fixture.mjs";
import {
	NPM_VERSION,
	toggleFlipBookDependency,
} from "../../scripts/toggle-flip-book-dep.mjs";

function localRef(f) {
	toggleFlipBookDependency("local", { projectRoot: f.project });
	return JSON.parse(f.read(path.join(f.project, "package.json"), "utf8"))
		.dependencies["html-flip-book-react"];
}

test("both local modes prefer flip-book when both checkouts exist", (t) => {
	const f = fixture(t);
	const legacy = path.resolve(f.repo, "..", "html-flip-book");
	f.json(path.join(legacy, "react", "package.json"), {
		name: "html-flip-book-react",
		version: "0.0.0-alpha.99",
	});
	f.json(path.join(legacy, "base", "package.json"), {});
	assert.equal(resolveLocalFlipBook(f.project, {}, true).repoRoot, f.repo);
	assert.equal(localRef(f), "file:../../../flip-book/react");
	assert.equal(resolveLocalFlipBook(f.project, {}).reactSrc, f.react);
});

test("local mode reselects a renamed checkout when the previous reference is stale", (t) => {
	const f = fixture(t);
	const old = "file:../../../html-flip-book/react";
	const manifest = path.join(f.project, "package.json");
	const renamed = "file:../../../flip-book/react";
	f.json(manifest, { dependencies: { "html-flip-book-react": old } });
	assert.equal(localRef(f), renamed);
	f.json(
		path.resolve(f.repo, "..", "html-flip-book", "react", "package.json"),
		{
			name: "unrelated-react",
		},
	);
	f.json(manifest, { dependencies: { "html-flip-book-react": old } });
	assert.equal(localRef(f), renamed);
});

test("an explicit npm selection cancels a pending local restore after a failed commit", (t) => {
	const f = fixture(t, { publishedVersion: NPM_VERSION });
	const marker = path.join(f.project, ".flip-book-was-local");
	f.write(marker, "file:../../../flip-book/react");
	assert.throws(
		() =>
			toggleFlipBookDependency("npm", {
				projectRoot: f.project,
				run: () => {
					throw new Error("offline");
				},
			}),
		/offline/,
	);
	assert.ok(f.exists(marker));
	toggleFlipBookDependency("npm", { projectRoot: f.project, run: f.run });
	assert.equal(f.exists(marker), false);
	for (const stage of ["pre", "post"])
		runFlipBookHook(stage, f.project, () => assert.fail());
	assert.equal(resolveLocalFlipBook(f.project, {}), null);
});

test("automatic discovery falls through a stale checkout without affecting explicit opt-in", (t) => {
	const f = fixture(t, { checkout: "html-flip-book" });
	const preferred = path.resolve(f.repo, "..", "flip-book");
	f.json(path.join(preferred, "react", "package.json"), {
		name: "html-flip-book-react",
		version: "0.0.0-alpha.51",
	});
	f.json(path.join(preferred, "base", "package.json"), {});
	t.mock.method(console, "warn", () => {});
	assert.equal(resolveLocalFlipBook(f.project, {}, true).repoRoot, f.repo);
	assert.equal(
		resolveLocalFlipBook(f.project, { USE_LOCAL_FLIP_BOOK: "1" }, true)
			.repoRoot,
		preferred,
	);
});

test("commit hooks restore the exact local ref despite a second checkout and a retried commit", (t) => {
	const f = fixture(t, { checkout: "html-flip-book" });
	const selected = localRef(f);
	f.json(path.resolve(f.repo, "..", "flip-book", "react", "package.json"), {
		name: "html-flip-book-react",
		version: "0.0.0-alpha.99",
	});
	const current = () =>
		JSON.parse(f.read(path.join(f.project, "package.json"), "utf8"))
			.dependencies["html-flip-book-react"];
	const commands = [];
	const run = (_command, args, { cwd }) => {
		assert.equal(cwd, f.project);
		commands.push(args);
	};
	assert.throws(
		() =>
			runFlipBookHook("pre", f.project, run, () => {
				throw new Error("registry unreachable");
			}),
		/registry unreachable/,
	);
	assert.equal(current(), NPM_VERSION);
	runFlipBookHook("pre", f.project, run, f.run);
	assert.equal(current(), NPM_VERSION);
	assert.throws(
		() =>
			runFlipBookHook("post", f.project, () => {
				throw new Error("install failed");
			}),
		/install failed/,
	);
	assert.equal(current(), selected);
	runFlipBookHook("post", f.project, run);
	assert.equal(current(), selected);
	assert.equal(resolveLocalFlipBook(f.project, {}).repoRoot, f.repo);
	runFlipBookHook("post", f.project, run);
	assert.deepEqual(commands, [
		["add", "package.json", "bun.lock"],
		["install"],
	]);
});

test("commit hooks reject invalid markers and support empty legacy markers", (t) => {
	const f = fixture(t);
	const marker = path.join(f.project, ".flip-book-was-local");
	f.write(marker, "invalid");
	assert.throws(
		() => runFlipBookHook("post", f.project, () => assert.fail()),
		/Invalid local flip-book restoration marker/,
	);
	f.write(marker, "file:../../../html-flip-book/react");
	assert.throws(
		() => runFlipBookHook("post", f.project, () => assert.fail()),
		/Cannot restore missing local flip-book package/,
	);
	assert.ok(f.exists(marker));
	assert.equal(resolveLocalFlipBook(f.project, {}), null);
	f.write(marker, "");
	runFlipBookHook("post", f.project, (_command, args) =>
		assert.deepEqual(args, ["install"]),
	);
	assert.equal(resolveLocalFlipBook(f.project, {}).repoRoot, f.repo);
	assert.equal(f.exists(marker), false);
});

test("existing html-flip-book worktrees and package folders remain usable", (t) => {
	const f = fixture(t, {
		checkout: "html-flip-book",
		folderNames: ["html-flip-book-react", "html-flip-book-base"],
	});
	// Never auto-build a different project's react/ directory.
	f.json(path.resolve(f.repo, "..", "flip-book", "react", "package.json"), {
		name: "unrelated-react",
		version: "1.0.0",
	});
	assert.equal(resolveLocalFlipBook(f.project, {}, true).repoRoot, f.repo);
	assert.equal(
		localRef(f),
		"file:../../../html-flip-book/html-flip-book-react",
	);
});

test("a copied worktree stays selected when a new sibling appears", (t) => {
	const f = fixture(t, { checkout: "html-flip-book" });
	prepareDevDependencies(f.project, { env: {}, run: f.run });
	f.json(path.resolve(f.repo, "..", "flip-book", "react", "package.json"), {
		name: "html-flip-book-react",
		version: "0.0.0-alpha.99",
	});
	assert.equal(resolveLocalFlipBook(f.project, {}).repoRoot, f.repo);
});

test("an unrelated sibling never replaces the registry dependency", (t) => {
	const f = fixture(t);
	f.json(path.join(f.react, "package.json"), { name: "unrelated-react" });
	const manifest = f.read(path.join(f.project, "package.json"), "utf8");
	assert.equal(resolveLocalFlipBook(f.project, {}, true), null);
	assert.throws(() => localRef(f), /Local flip-book package is missing/);
	assert.equal(f.read(path.join(f.project, "package.json"), "utf8"), manifest);
});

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
