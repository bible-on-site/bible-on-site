import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import {
	copyLocalFlipBook,
	resolveLocalFlipBook,
} from "./copy-local-flip-book.mjs";
import { prepareDevDependencies } from "./predev-deps.mjs";
import { fixture } from "./test-support/flip-book-fixture.mjs";

test("fixture filesystem helpers reject paths outside their temporary root", (t) => {
	const f = fixture(t);
	const outside = path.resolve(
		f.project,
		"..",
		"..",
		"..",
		"..",
		"outside-fixture.js",
	);
	assert.throws(
		() => f.write(outside, "must not be written"),
		/must stay inside/,
	);
	assert.throws(() => f.read(outside), /must stay inside/);
	assert.throws(() => f.realpath(outside), /must stay inside/);
	assert.throws(
		() => f.rename(f.target, outside, () => {}),
		/must stay inside/,
	);
	assert.throws(() => f.junction(f.react, outside), /must stay inside/);
});

test("automatic local override keeps the published fix when a stale sibling is older", (t) => {
	const f = fixture(t, { localVersion: "0.0.0-alpha.51" });
	t.mock.method(console, "warn", () => {});
	assert.equal(resolveLocalFlipBook(f.project, {}, true), null);
	prepareDevDependencies(f.project, { env: {}, run: f.run });
	assert.deepEqual(
		f.commands.map((call) => call.command),
		["bun install --prefer-offline"],
	);
	assert.equal(
		f.read(path.join(f.target, "dist", "flip-book.js"), "utf8"),
		"published build",
	);
	assert.match(console.warn.mock.calls[0].arguments[0], /local 0.0.0-alpha.51/);
});

test("explicit opt-in allows older branches, and renamed package folders work in a sibling worktree", (t) => {
	const f = fixture(t, {
		localVersion: "0.0.0-alpha.51",
		folderNames: ["html-flip-book-react", "html-flip-book-base"],
	});
	const local = resolveLocalFlipBook(f.project, { USE_LOCAL_FLIP_BOOK: "1" });
	assert.equal(local.reactSrc, f.react);
	assert.equal(copyLocalFlipBook(f.project, { local, run: f.run }), true);
	assert.equal(
		f.read(path.join(f.target, "dist", "flip-book.js"), "utf8"),
		"fresh source",
	);
});

test("build and nested install failures preserve the previously installed package", (t) => {
	const f = fixture(t);
	f.run("bun install --prefer-offline", { cwd: f.project });
	const local = resolveLocalFlipBook(f.project, {}, true);
	assert.throws(
		() =>
			copyLocalFlipBook(f.project, {
				local,
				run: () => {
					throw new Error("build failed");
				},
			}),
		/build failed/,
	);
	assert.equal(
		f.read(path.join(f.target, "dist", "flip-book.js"), "utf8"),
		"published build",
	);
	assert.throws(
		() =>
			copyLocalFlipBook(f.project, {
				local,
				run: (command, options) => {
					if (command === "bun install --production")
						throw new Error("install failed");
					f.run(command, options);
				},
			}),
		/install failed/,
	);
	assert.equal(
		f.read(path.join(f.target, "dist", "flip-book.js"), "utf8"),
		"published build",
	);
	assert.ok(
		!f
			.entries(path.join(f.project, "node_modules"))
			.some((name) => name.startsWith(".flip-book-local-")),
	);
});

test("incomplete output fails before the installed package is replaced", (t) => {
	const f = fixture(t);
	f.run("bun install --prefer-offline", { cwd: f.project });
	assert.throws(
		() =>
			copyLocalFlipBook(f.project, {
				local: resolveLocalFlipBook(f.project, {}, true),
				run: () => {},
			}),
		/build is incomplete/,
	);
	assert.equal(
		f.read(path.join(f.target, "dist", "flip-book.js"), "utf8"),
		"published build",
	);
});

test("disabling a copied local build restores the registry even when dependency inputs did not change", (t) => {
	const f = fixture(t);
	prepareDevDependencies(f.project, { env: {}, run: f.run });
	f.commands.length = 0;
	prepareDevDependencies(f.project, {
		env: { USE_LOCAL_FLIP_BOOK: "0" },
		run: f.run,
	});
	assert.deepEqual(
		f.commands.map((call) => call.command),
		["bun install --prefer-offline"],
	);
	assert.equal(
		f.read(path.join(f.target, "dist", "flip-book.js"), "utf8"),
		"published build",
	);
	assert.ok(!f.exists(path.join(f.target, ".local-flip-book")));
});

test("postinstall is inactive by default and file dependencies resolve their actual checkout", (t) => {
	const f = fixture(t);
	assert.equal(copyLocalFlipBook(f.project, { env: {}, run: f.run }), false);
	f.json(path.join(f.project, "package.json"), {
		dependencies: {
			"html-flip-book-react": `file:${path.relative(f.project, f.react).split(path.sep).join("/")}`,
		},
	});
	assert.equal(resolveLocalFlipBook(f.project, {}).reactSrc, f.react);
	assert.equal(copyLocalFlipBook(f.project, { env: {}, run: f.run }), true);
});

test("explicit missing repo fails; unknown prereleases require opt-in", (t) => {
	const f = fixture(t, { localVersion: "0.0.0-experimental.1" });
	t.mock.method(console, "warn", () => {});
	assert.equal(resolveLocalFlipBook(f.project, {}, true), null);
	f.json(path.join(f.project, "package.json"), {
		dependencies: { "html-flip-book-react": "file:missing" },
	});
	assert.throws(
		() => resolveLocalFlipBook(f.project, {}),
		/package is missing/,
	);
});

test("replacing a file dependency junction preserves the sibling build", (t) => {
	const f = fixture(t);
	f.run("bun run build", { cwd: f.repo });
	f.mkdir(path.dirname(f.target));
	f.junction(f.react, f.target);
	copyLocalFlipBook(f.project, {
		local: resolveLocalFlipBook(f.project, {}, true),
		run: f.run,
	});
	assert.equal(f.isLink(f.target), process.platform === "win32");
	assert.equal(
		f.read(path.join(f.react, "dist", "flip-book.js"), "utf8"),
		"fresh source",
	);
});

test("an active copied override refreshes changed source without another opt-in", (t) => {
	const f = fixture(t);
	copyLocalFlipBook(f.project, {
		local: resolveLocalFlipBook(f.project, {}, true),
		run: f.run,
	});
	const manifest = f.read(path.join(f.project, "package.json"), "utf8");
	f.write(path.join(f.react, "src", "index.ts"), "next local source");
	assert.equal(copyLocalFlipBook(f.project, { env: {}, run: f.run }), true);
	assert.equal(
		f.read(path.join(f.target, "dist", "flip-book.js"), "utf8"),
		"next local source",
	);
	assert.equal(f.read(path.join(f.project, "package.json"), "utf8"), manifest);
	assert.equal(
		resolveLocalFlipBook(f.project, { USE_LOCAL_FLIP_BOOK: "0" }),
		null,
	);
});
