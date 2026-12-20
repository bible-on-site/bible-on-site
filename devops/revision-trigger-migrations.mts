export function revisionTriggerMigrations(
	snapshotHasHebrewDateTable: boolean,
): string[] {
	return [
		"tanah_article_covering_source_upgrade.sql",
		"tanah_article_revision_upgrade.sql",
		// The Hebrew-date migration also carries content seeds. Only run it when
		// the sync is upgrading an old snapshot that lacks the table; when the
		// snapshot already has it, its admin-authored assignments are authoritative.
		...(snapshotHasHebrewDateTable ? [] : ["tanah_article_hebrew_date_upgrade.sql"]),
		"tanah_reading_metrics_upgrade.sql",
		"tanah_starter_revision_upgrade.sql",
	];
}
