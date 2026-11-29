import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { prepareDevDependencies } from "../../scripts/predev-deps.mjs";
import { fixture } from "../../scripts/test-support/flip-book-fixture.mjs";

test("unchanged startup skips installs and builds; source, config, lock and dist changes rebuild", (t) => {
	const f = fixture(t);
	const options = { env: {}, run: f.run };
	prepareDevDependencies(f.project, options);
	assert.equal(f.commands[0].env.USE_LOCAL_FLIP_BOOK, "0");
	assert.deepEqual(
		f.commands.map((call) => call.command),
		[
			"bun install --prefer-offline",
			"bun run build",
			"bun install --production",
		],
	);
	f.commands.length = 0;
	prepareDevDependencies(f.project, options);
	assert.deepEqual(f.commands, []);
	for (const file of [
		path.join(f.react, "src", "index.ts"),
		path.join(f.repo, "vite.config.ts"),
		path.join(f.repo, "bun.lock"),
		path.join(f.base, "dist", "flipbook.js"),
	]) {
		f.write(file, "changed build input or artifact");
		prepareDevDependencies(f.project, options);
	}
	assert.deepEqual(
		f.commands.map((call) => call.command),
		Array(4).fill("bun run build"),
	);
	assert.equal(
		f.read(path.join(f.target, "dist", "flip-book.js"), "utf8"),
		"changed build input or artifact",
	);
});
