import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const packageJson = JSON.parse(
	readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);

test("predev keeps initialized article-free databases intact", () => {
	const tablesArg = /--tables\s+([^\s&]+)/.exec(packageJson.scripts.predev)?.[1];
	const requiredRowTables = tablesArg?.split(",") ?? [];

	// tanah_article may legitimately be empty in an initialized local database
	// when production sync is disabled. Requiring a row there makes ensure-dev-db
	// repeat the destructive bootstrap forever and drops unrelated local edits.
	assert.deepEqual(requiredRowTables, ["tanah_sefer", "tanahpedia_entry"]);
});

test("predev leaves QA process ownership to the QA launcher", () => {
	// SKIP_QA_SERVICE=1 is honored inside ensure-qa-service. Killing port 3004
	// before that point destroys a manually started service the opt-out was
	// meant to preserve.
	assert.equal(packageJson.scripts.predev.includes("kill-port.mjs 3004"), false);
	assert.ok(packageJson.scripts.predev.includes("node scripts/ensure-qa-service.mjs"));
});

test("the QA launcher starts the service with the website environment", () => {
	const launcher = readFileSync(
		new URL("./ensure-qa-service.mjs", import.meta.url),
		"utf8",
	);

	// The Rust service resolves .dev.env relative to its working directory.
	// Spawning it from web/bible-on-site makes QA citations and reader content
	// come from the same DB_URL even when local development overrides it.
	assert.match(launcher, /cwd:\s*websiteDir/);
});
