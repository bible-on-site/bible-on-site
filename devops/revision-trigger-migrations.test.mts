import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { revisionTriggerMigrations } from "./revision-trigger-migrations.mts";

const HEBREW_DATE_MIGRATION = "tanah_article_hebrew_date_upgrade.sql";
const STARTER_MIGRATION = "tanah_starter_revision_upgrade.sql";

test("revisionTriggerMigrations preserves restored Hebrew-date assignments", () => {
	const migrations = revisionTriggerMigrations(true);

	assert.equal(migrations.includes(HEBREW_DATE_MIGRATION), false);
	assert.equal(migrations.at(-1), STARTER_MIGRATION);
});

test("revisionTriggerMigrations creates a missing Hebrew-date table", () => {
	const migrations = revisionTriggerMigrations(false);

	assert.equal(
		migrations.indexOf(HEBREW_DATE_MIGRATION) <
			migrations.indexOf(STARTER_MIGRATION),
		true,
	);
});

test("sync-from-prod decides Hebrew-date seeding from the production snapshot", () => {
	const source = readFileSync(
		new URL("./setup-dev-env.mts", import.meta.url),
		"utf8",
	);

	assert.match(
		source,
		/prodHasHebrewDateTable\s*=\s*mysqlQuery\(\s*prodDb,[\s\S]*?tanah_article_hebrew_date/,
		"production, not the overwritten development schema, must answer whether the dump contained the table",
	);
	assert.match(source, /recreateRevisionTriggers\(devDb, prodHasHebrewDateTable\)/);

	const recreateStart = source.indexOf("function recreateRevisionTriggers");
	const recreateEnd = source.indexOf("\nfunction mysqlQuery", recreateStart);
	const recreate = source.slice(recreateStart, recreateEnd);
	assert.equal(
		recreate.includes("information_schema.TABLES"),
		false,
		"a table left behind in the development schema must not suppress the seed-bearing migration",
	);
	assert.match(recreate, /revisionTriggerMigrations\(prodHasHebrewDateTable\)/);
});
