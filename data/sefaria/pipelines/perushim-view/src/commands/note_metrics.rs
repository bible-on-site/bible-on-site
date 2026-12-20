//! Shared perush reading-metrics derivation (issue #2607), plus a command
//! that decorates an existing v2 notes SQLite with `tanah_note_metric` +
//! `tanah_perush_metric`.
//!
//! Fresh generations write the tables through `perushim_notes_structure.sql`
//! + `insert_note_metrics`.
//!
//! This command back-fills a pack that was built before the contract existed
//! by decoding its own `note_blob` rows — the same source content, so the
//! rows match a from-scratch generation exactly. The DDL mirrors the
//! structure file's tables (drop + recreate so stale or half-populated rows
//! can never survive).

use std::path::Path;

use anyhow::{Context, Result};
use rusqlite::Connection;

use crate::commands::note_blob;
use crate::data::extract::Note;

/// One derived note-level reading-metric row (#2607), before any storage
/// adapter writes it. `cumulative_words` is scoped to `(perush_id, perek_id)`
/// and ordered by `(pasuk, note_idx)` — the shared MySQL/SQLite contract.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct NoteMetricRow {
    pub(crate) perush_id: i64,
    pub(crate) perek_id: i64,
    pub(crate) pasuk: i64,
    pub(crate) note_idx: i64,
    pub(crate) word_count: i64,
    pub(crate) cumulative_words: i64,
    pub(crate) source_hash: String,
}

/// One derived perush×perek aggregate row (#2607), before storage adaptation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PerushMetricRow {
    pub(crate) perush_id: i64,
    pub(crate) perek_id: i64,
    pub(crate) word_count: i64,
    pub(crate) estimated_seconds: i64,
    pub(crate) source_hash: String,
}

/// Calculate the shared reading-metrics rows from note bodies. This pure
/// calculation feeds both delivery writers — the MySQL import and the notes
/// SQLite pack — so their rows cannot drift while using the same input text.
pub(crate) fn calculate_note_metrics(notes: &[Note]) -> (Vec<NoteMetricRow>, Vec<PerushMetricRow>) {
    use std::collections::BTreeMap;

    // Group by (perush, perek); order members by (pasuk, note_idx) — the
    // canonical scope order the MySQL contract uses.
    let mut groups: BTreeMap<(i64, i64), Vec<&Note>> = BTreeMap::new();
    for note in notes {
        groups
            .entry((note.perush_id, note.perek_id))
            .or_default()
            .push(note);
    }

    let mut note_rows = Vec::with_capacity(notes.len());
    let mut perush_rows = Vec::with_capacity(groups.len());
    for ((perush_id, perek_id), mut group) in groups {
        group.sort_by_key(|n| (n.pasuk, n.note_idx));
        let mut cumulative: i64 = 0;
        let mut hashes: Vec<String> = Vec::with_capacity(group.len());
        for note in group {
            let plain = reading_metrics::html_to_plain_text(&note.note_content);
            let word_count = reading_metrics::count_text_words(&plain);
            let hash = reading_metrics::metric_source_hash(&plain);
            cumulative += word_count;
            note_rows.push(NoteMetricRow {
                perush_id: note.perush_id,
                perek_id: note.perek_id,
                pasuk: note.pasuk,
                note_idx: note.note_idx,
                word_count,
                cumulative_words: cumulative,
                source_hash: hash.clone(),
            });
            hashes.push(hash);
        }
        let group_hash = reading_metrics::metric_source_hash(&hashes.join("\n"));
        perush_rows.push(PerushMetricRow {
            perush_id,
            perek_id,
            word_count: cumulative,
            estimated_seconds: reading_metrics::estimate_reading_seconds(cumulative),
            source_hash: group_hash,
        });
    }
    (note_rows, perush_rows)
}

/// Write the shared reading-metrics rows (#2607) — the identical contract
/// the MySQL import and backfill produce from the same note bodies.
/// source_hash parity lets the app detect a stale pack against the online copy.
pub(crate) fn insert_note_metrics(tx: &rusqlite::Transaction, notes: &[Note]) -> Result<()> {
    let (note_rows, perush_rows) = calculate_note_metrics(notes);
    let mut note_stmt = tx.prepare(
        "INSERT INTO tanah_note_metric
         (perush_id, perek_id, pasuk, note_idx, word_count, cumulative_words, calc_version, source_hash)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
    )?;
    let mut perush_stmt = tx.prepare(
        "INSERT INTO tanah_perush_metric
         (perush_id, perek_id, word_count, estimated_seconds, words_per_minute, calc_version, source_hash)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )?;

    for row in note_rows {
        note_stmt.execute(rusqlite::params![
            row.perush_id,
            row.perek_id,
            row.pasuk,
            row.note_idx,
            row.word_count,
            row.cumulative_words,
            reading_metrics::READING_METRICS_CALC_VERSION,
            row.source_hash,
        ])?;
    }
    for row in perush_rows {
        perush_stmt.execute(rusqlite::params![
            row.perush_id,
            row.perek_id,
            row.word_count,
            row.estimated_seconds,
            reading_metrics::READING_WORDS_PER_MINUTE,
            reading_metrics::READING_METRICS_CALC_VERSION,
            row.source_hash,
        ])?;
    }
    Ok(())
}

const METRICS_DDL: &str = r#"
DROP TABLE IF EXISTS tanah_note_metric;
DROP TABLE IF EXISTS tanah_perush_metric;

CREATE TABLE tanah_note_metric (
  perush_id INTEGER NOT NULL,
  perek_id INTEGER NOT NULL,
  pasuk INTEGER NOT NULL,
  note_idx INTEGER NOT NULL,
  word_count INTEGER NOT NULL,
  cumulative_words INTEGER NOT NULL,
  calc_version INTEGER NOT NULL,
  source_hash TEXT NOT NULL,
  PRIMARY KEY (perush_id, perek_id, pasuk, note_idx)
);

CREATE TABLE tanah_perush_metric (
  perush_id INTEGER NOT NULL,
  perek_id INTEGER NOT NULL,
  word_count INTEGER,
  estimated_seconds INTEGER,
  words_per_minute INTEGER NOT NULL,
  calc_version INTEGER NOT NULL,
  source_hash TEXT NOT NULL,
  computed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (perush_id, perek_id)
);
"#;

/// Read every note back out of the v2 blob storage — the read shape the
/// metrics computation shares with a fresh generation.
fn read_all_notes(conn: &Connection) -> Result<Vec<Note>> {
    let mut stmt = conn.prepare("SELECT perek_id, data FROM note_blob ORDER BY perek_id")?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, i64>(0)?, row.get::<_, Vec<u8>>(1)?))
    })?;
    let mut notes = Vec::new();
    for row in rows {
        let (perek_id, blob) = row?;
        for decoded in note_blob::decode_perek_blob(&blob)? {
            notes.push(Note {
                perush_id: decoded.perush_id,
                perek_id,
                pasuk: decoded.pasuk,
                note_idx: decoded.note_idx,
                note_content: decoded.content,
            });
        }
    }
    Ok(notes)
}

/// Recreate the metric tables inside `input` and fill them from its own
/// note blobs. Idempotent: rerunning drops and rewrites the same rows.
pub fn apply(input: &Path) -> Result<()> {
    let mut conn = Connection::open(input)
        .with_context(|| format!("open notes sqlite {}", input.display()))?;
    let schema_version: String = conn
        .query_row(
            "SELECT value FROM _metadata WHERE key = 'schema_version'",
            [],
            |row| row.get(0),
        )
        .context("notes pack lacks _metadata.schema_version — not a v2 notes sqlite")?;
    if schema_version != note_blob::SCHEMA_VERSION {
        anyhow::bail!(
            "unsupported notes schema_version '{schema_version}' (expected {})",
            note_blob::SCHEMA_VERSION
        );
    }

    let notes = read_all_notes(&conn)?;
    // DDL + inserts share one transaction: a failed refresh rolls the drops
    // back too, leaving an already-decorated pack's previous metrics intact.
    let tx = conn.transaction()?;
    tx.execute_batch(METRICS_DDL)?;
    insert_note_metrics(&tx, &notes)?;
    tx.commit()?;
    conn.execute_batch("VACUUM")?;
    println!(
        "✅ reading metrics applied: {} notes → {}",
        notes.len(),
        input.display()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::fixtures::{temp_dir, v2_notes_db};

    fn note(perush_id: i64, perek_id: i64, pasuk: i64, note_idx: i64, content: &str) -> Note {
        Note {
            perush_id,
            perek_id,
            pasuk,
            note_idx,
            note_content: content.to_string(),
        }
    }

    fn metric_counts(conn: &Connection) -> (i64, i64) {
        (
            conn.query_row("SELECT COUNT(*) FROM tanah_note_metric", [], |r| r.get(0))
                .unwrap(),
            conn.query_row("SELECT COUNT(*) FROM tanah_perush_metric", [], |r| r.get(0))
                .unwrap(),
        )
    }

    #[test]
    fn calculate_note_metrics_orders_scopes_and_counts_plain_html_text() {
        let notes = vec![
            // Deliberately unordered input: cumulative positions and aggregate
            // hashes must still follow the canonical (pasuk, note_idx) order.
            note(7, 1, 2, 0, "<p>second <b>note</b></p>"),
            note(7, 2, 1, 0, "next perek"),
            note(7, 1, 1, 1, "first&nbsp;note"),
            note(7, 1, 1, 0, "opening"),
        ];

        let (note_rows, perush_rows) = calculate_note_metrics(&notes);

        let positions: Vec<_> = note_rows
            .iter()
            .map(|row| {
                (
                    row.perush_id,
                    row.perek_id,
                    row.pasuk,
                    row.note_idx,
                    row.word_count,
                    row.cumulative_words,
                )
            })
            .collect();
        assert_eq!(
            positions,
            vec![
                (7, 1, 1, 0, 1, 1),
                (7, 1, 1, 1, 2, 3),
                (7, 1, 2, 0, 2, 5),
                (7, 2, 1, 0, 2, 2),
            ]
        );
        assert_eq!(
            note_rows[1].source_hash,
            reading_metrics::metric_source_hash("first\u{a0}note")
        );

        let aggregates: Vec<_> = perush_rows
            .iter()
            .map(|row| {
                (
                    row.perush_id,
                    row.perek_id,
                    row.word_count,
                    row.estimated_seconds,
                )
            })
            .collect();
        assert_eq!(aggregates, vec![(7, 1, 5, 2), (7, 2, 2, 1)]);
        let first_group_hashes = [
            reading_metrics::metric_source_hash("opening"),
            reading_metrics::metric_source_hash("first\u{a0}note"),
            reading_metrics::metric_source_hash("second note"),
        ];
        assert_eq!(
            perush_rows[0].source_hash,
            reading_metrics::metric_source_hash(&first_group_hashes.join("\n"))
        );
    }

    #[test]
    fn apply_backfills_metrics_from_the_packs_own_blobs() {
        let dir = temp_dir("note_metrics_apply");
        let path = dir.join("notes.sqlite");
        // A pre-#2607 pack: blobs + metadata but no metric tables.
        v2_notes_db(
            &path,
            Some(note_blob::SCHEMA_VERSION),
            None,
            &[
                (
                    1,
                    vec![
                        note(1, 1, 1, 0, "בראשית - בשביל התורה"),
                        note(1, 1, 2, 0, "והארץ היתה תהו"),
                        note(2, 1, 1, 0, "בראשית ברא - הפועל"),
                    ],
                ),
                (2, vec![note(1, 2, 1, 0, "next perek note")]),
            ],
            &[],
        );

        apply(&path).unwrap();

        let conn = Connection::open(&path).unwrap();
        // Same contract create_notes_db emits: 3 words per fixture note,
        // cumulative inside each (perush, perek) scope.
        let note_metrics: Vec<(i64, i64, i64)> = conn
            .prepare(
                "SELECT pasuk, word_count, cumulative_words FROM tanah_note_metric
                 WHERE perush_id = 1 AND perek_id = 1 ORDER BY pasuk, note_idx",
            )
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(note_metrics, vec![(1, 3, 3), (2, 3, 6)]);
        let perush_metric: (i64, i64) = conn
            .query_row(
                "SELECT word_count, estimated_seconds FROM tanah_perush_metric
                 WHERE perush_id = 1 AND perek_id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(perush_metric, (6, 2));
        assert_eq!(metric_counts(&conn), (4, 3));
        conn.close().unwrap();

        // Rerunning drops and rewrites the same rows — the backfill is
        // idempotent rather than duplicating.
        apply(&path).unwrap();
        let conn = Connection::open(&path).unwrap();
        assert_eq!(metric_counts(&conn), (4, 3));
        conn.close().unwrap();
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn apply_fails_when_the_input_cannot_be_opened() {
        let dir = temp_dir("note_metrics_missing");
        let missing = dir.join("nope/notes.sqlite");

        let err = apply(&missing).unwrap_err();

        assert!(err.to_string().contains("open notes sqlite"), "{err}");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn apply_rejects_a_pack_without_schema_version() {
        let dir = temp_dir("note_metrics_no_version");
        let path = dir.join("notes.sqlite");
        v2_notes_db(&path, None, None, &[], &[]);

        let err = apply(&path).unwrap_err();

        assert!(err.to_string().contains("not a v2 notes sqlite"), "{err}");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn apply_rejects_a_mismatched_schema_version() {
        let dir = temp_dir("note_metrics_bad_version");
        let path = dir.join("notes.sqlite");
        v2_notes_db(&path, Some("99"), None, &[], &[]);

        let err = apply(&path).unwrap_err();

        assert!(
            err.to_string()
                .contains("unsupported notes schema_version '99'"),
            "{err}"
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn apply_fails_when_a_blob_cannot_be_decoded() {
        let dir = temp_dir("note_metrics_corrupt");
        let path = dir.join("notes.sqlite");
        // A corrupt blob must fail the backfill, not write half metrics.
        v2_notes_db(
            &path,
            Some(note_blob::SCHEMA_VERSION),
            None,
            &[],
            &[(1, b"not-a-blob".to_vec())],
        );

        assert!(apply(&path).is_err());
        std::fs::remove_dir_all(&dir).ok();
    }
}
