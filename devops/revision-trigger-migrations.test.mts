import assert from "node:assert/strict";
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
