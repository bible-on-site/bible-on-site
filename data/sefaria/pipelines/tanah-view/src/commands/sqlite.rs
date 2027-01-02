//! Generate SQLite database from MongoDB aggregation.

use anyhow::{Context, Result};
use rusqlite::{Connection, OpenFlags};
use std::collections::HashMap;
use std::fs;
use std::path::Path;

use crate::models::{Perek, Sefer};

pub fn generate(
    sefarim: &[Sefer],
    dump_name: &str,
    output_to_dependant_modules: bool,
) -> Result<()> {
    let output_path = if output_to_dependant_modules {
        // Output to app/BibleOnSite/Resources/Raw/
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../../app/BibleOnSite/Resources/Raw")
            .join(format!("{}.tanah_view.sqlite", dump_name))
    } else {
        let outputs_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join(".output");
        fs::create_dir_all(&outputs_dir)?;
        outputs_dir.join(format!("{}.tanah_view.sqlite", dump_name))
    };

    create_db(&output_path, sefarim, dump_name)?;
    println!("📁 Written to: {}", output_path.display());

    Ok(())
}

fn create_db(path: &Path, sefarim: &[Sefer], dump_name: &str) -> Result<()> {
    // Remove existing file if present
    if path.exists() {
        fs::remove_file(path)?;
    }

    let mut conn = Connection::open(path)?;

    // Read schema from tanah_structure.sql
    let schema_path =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../sqlite/tanah_structure.sql");
    let schema_sql = fs::read_to_string(&schema_path)
        .with_context(|| format!("Failed to read schema from {}", schema_path.display()))?;

    // Apply performance pragmas and then the schema
    conn.execute_batch(
        r#"
        PRAGMA journal_mode = OFF;
        PRAGMA synchronous = OFF;
        PRAGMA cache_size = 1000000;
        PRAGMA locking_mode = EXCLUSIVE;
        PRAGMA temp_store = MEMORY;
        "#,
    )?;
    conn.execute_batch(&schema_sql)?;

    // Use a transaction for all inserts (massive speedup)
    let tx = conn.transaction()?;

    insert_metadata(&tx, dump_name)?;
    insert_helek_data(&tx, sefarim)?;
    insert_sefarim(&tx, sefarim)?;
    crate::reading_units::insert_masora_reading_units(&tx, sefarim)?;
    crate::reading_units::insert_parasha_reading_units(&tx, sefarim)?;
    crate::reading_units::insert_parasha_aliyot(&tx, sefarim)?;
    crate::reading_units::insert_parasha_occasions(&tx, sefarim)?;
    crate::reading_units::insert_torah_scroll_layout(&tx, sefarim)?;

    // Commit transaction
    tx.commit()?;

    // Create indexes after bulk insert (faster)
    conn.execute_batch(
        r#"
        CREATE INDEX idx_additional_sefer ON tanah_additional(sefer_id);
        CREATE INDEX idx_perek_date_perek ON tanah_perek_date(perek_id);
        CREATE INDEX idx_segment_sefer ON tanah_pasuk_segment(sefer_id);
        CREATE INDEX idx_segment_perek ON tanah_pasuk_segment(perek_id);
        CREATE INDEX idx_segment_pasuk ON tanah_pasuk_segment(pasuk_id);
        CREATE INDEX idx_segment_type ON tanah_pasuk_segment(segment_type);
        CREATE INDEX idx_reading_unit_sefer ON tanah_reading_unit(sefer_id);
        CREATE INDEX idx_reading_unit_range_unit ON tanah_reading_unit_range(division_id, unit_id);
        CREATE INDEX idx_reading_unit_range_start ON tanah_reading_unit_range(start_perek_id);
        CREATE INDEX idx_scroll_block_first_word
          ON tanah_scroll_block(first_perek_id, first_pasuk, first_segment_index);
        CREATE INDEX idx_scroll_block_last_word
          ON tanah_scroll_block(last_perek_id, last_pasuk, last_segment_index);
        "#,
    )?;

    Ok(())
}

/// Generate a candidate pack outside the checkout and verify that `reference`
/// carries the same logical content. Volatile generation timestamps are the
/// only permitted difference: SQLite bytes are not a stable artifact contract,
/// but every delivered row must be.
pub fn verify_generated(sefarim: &[Sefer], dump_name: &str, reference: &Path) -> Result<()> {
    let temp_dir = tempfile::tempdir().context("create tanah_view verification directory")?;
    let candidate = temp_dir.path().join("candidate.tanah_view.sqlite");
    create_db(&candidate, sefarim, dump_name)?;
    verify_logical_match(&candidate, reference)?;
    println!("✅ bundled tanah_view SQLite matches the canonical corpus");
    Ok(())
}

fn open_readonly(path: &Path) -> Result<Connection> {
    Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .with_context(|| format!("open sqlite {} read-only", path.display()))
}

fn quote_identifier(identifier: &str) -> String {
    format!("\"{}\"", identifier.replace('"', "\"\""))
}

type SchemaRow = (String, String, String, String);

fn schema_rows(conn: &Connection) -> Result<Vec<SchemaRow>> {
    let mut stmt = conn.prepare(
        "SELECT type, name, tbl_name, COALESCE(sql, '')
         FROM sqlite_master
         WHERE name NOT LIKE 'sqlite_%'
         ORDER BY type, name",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
    })?;
    Ok(rows.collect::<std::result::Result<_, _>>()?)
}

fn table_names(conn: &Connection) -> Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT name FROM sqlite_master
         WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
         ORDER BY name",
    )?;
    let rows = stmt.query_map([], |row| row.get(0))?;
    Ok(rows.collect::<std::result::Result<_, _>>()?)
}

fn table_columns(conn: &Connection, table: &str) -> Result<Vec<String>> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({})", quote_identifier(table)))?;
    let rows = stmt.query_map([], |row| row.get::<_, String>(1))?;
    Ok(rows.collect::<std::result::Result<_, _>>()?)
}

fn comparison_sql(table: &str, columns: &[String]) -> String {
    let quoted = columns
        .iter()
        .map(|column| quote_identifier(column))
        .collect::<Vec<_>>()
        .join(", ");
    let metadata_filter = if table == "_metadata" {
        "WHERE \"key\" <> 'generated_at'"
    } else {
        ""
    };
    format!(
        "SELECT {quoted} FROM {} {metadata_filter} ORDER BY {quoted}",
        quote_identifier(table)
    )
}

fn same_value(left: rusqlite::types::ValueRef<'_>, right: rusqlite::types::ValueRef<'_>) -> bool {
    use rusqlite::types::ValueRef;
    match (left, right) {
        (ValueRef::Null, ValueRef::Null) => true,
        (ValueRef::Integer(left), ValueRef::Integer(right)) => left == right,
        (ValueRef::Real(left), ValueRef::Real(right)) => left == right,
        (ValueRef::Text(left), ValueRef::Text(right)) => left == right,
        (ValueRef::Blob(left), ValueRef::Blob(right)) => left == right,
        _ => false,
    }
}

fn compare_table(candidate: &Connection, reference: &Connection, table: &str) -> Result<()> {
    let candidate_columns = table_columns(candidate, table)?;
    let reference_columns = table_columns(reference, table)?;
    if candidate_columns != reference_columns {
        anyhow::bail!("column list differs in table {table}");
    }
    let columns: Vec<String> = candidate_columns
        .into_iter()
        // computed_at records when a row was computed, not what the row means.
        // Comparing it would make every regeneration irreproducible by design.
        .filter(|column| column != "computed_at")
        .collect();
    if columns.is_empty() {
        anyhow::bail!("table {table} has no stable columns to compare");
    }

    if table == "_metadata" {
        for (label, conn) in [("candidate", candidate), ("reference", reference)] {
            let generated_at_rows: i64 = conn.query_row(
                "SELECT COUNT(*) FROM _metadata WHERE key = 'generated_at'",
                [],
                |row| row.get(0),
            )?;
            if generated_at_rows != 1 {
                anyhow::bail!(
                    "{label} tanah_view metadata must carry exactly one generated_at row"
                );
            }
        }
    }

    let sql = comparison_sql(table, &columns);
    let mut candidate_stmt = candidate.prepare(&sql)?;
    let mut reference_stmt = reference.prepare(&sql)?;
    let mut candidate_rows = candidate_stmt.query([])?;
    let mut reference_rows = reference_stmt.query([])?;
    let mut row_number = 0usize;
    loop {
        let candidate_row = candidate_rows.next()?;
        let reference_row = reference_rows.next()?;
        match (candidate_row, reference_row) {
            (None, None) => return Ok(()),
            (Some(candidate_row), Some(reference_row)) => {
                for (column_index, column) in columns.iter().enumerate() {
                    let candidate_value = candidate_row.get_ref(column_index)?;
                    let reference_value = reference_row.get_ref(column_index)?;
                    if !same_value(candidate_value, reference_value) {
                        anyhow::bail!(
                            "table {table}, sorted row {row_number}, column {column} differs"
                        );
                    }
                }
            }
            _ => anyhow::bail!("row count differs in table {table} at sorted row {row_number}"),
        }
        row_number += 1;
    }
}

fn verify_logical_match_inner(candidate: &Path, reference: &Path) -> Result<()> {
    let candidate_conn = open_readonly(candidate)?;
    let reference_conn = open_readonly(reference)?;

    let candidate_schema = schema_rows(&candidate_conn)?;
    let reference_schema = schema_rows(&reference_conn)?;
    if candidate_schema != reference_schema {
        anyhow::bail!("sqlite schema objects differ");
    }
    let candidate_tables = table_names(&candidate_conn)?;
    let reference_tables = table_names(&reference_conn)?;
    if candidate_tables != reference_tables {
        anyhow::bail!("sqlite table list differs");
    }
    for table in candidate_tables {
        compare_table(&candidate_conn, &reference_conn, &table)?;
    }
    Ok(())
}

fn verify_logical_match(candidate: &Path, reference: &Path) -> Result<()> {
    verify_logical_match_inner(candidate, reference).with_context(|| {
        "bundled tanah_view SQLite is stale; regenerate it with `cd data && cargo make generate-tanah-view-sqlite-from-json` and commit the updated pack"
    })
}

fn insert_metadata(tx: &rusqlite::Transaction, dump_name: &str) -> Result<()> {
    let generated_at = chrono::Utc::now()
        .format("%Y-%m-%d %H:%M:%S UTC")
        .to_string();
    tx.execute(
        "INSERT INTO _metadata (key, value) VALUES ('generator', 'cd data && cargo make generate-tanah-view-sqlite')",
        [],
    )?;
    tx.execute(
        "INSERT INTO _metadata (key, value) VALUES ('source', ?1)",
        [dump_name],
    )?;
    tx.execute(
        "INSERT INTO _metadata (key, value) VALUES ('generated_at', ?1)",
        [&generated_at],
    )?;
    Ok(())
}

fn insert_helek_data(tx: &rusqlite::Transaction, sefarim: &[Sefer]) -> Result<()> {
    // Build helek mapping and insert helek data
    // The data uses 3 heleks: תורה, נביאים, כתובים
    let helek_map: HashMap<&str, i64> = [("תורה", 1), ("נביאים", 2), ("כתובים", 3)]
        .into_iter()
        .collect();

    // First pass to collect sefer ranges per helek
    let mut helek_ranges: HashMap<i64, (i64, i64)> = HashMap::new();

    for (sefer_idx, sefer) in sefarim.iter().enumerate() {
        let sefer_id = (sefer_idx + 1) as i64;
        let helek_id = helek_map.get(sefer.helek.as_str()).copied().unwrap_or(1);

        helek_ranges
            .entry(helek_id)
            .and_modify(|(from, to)| {
                if sefer_id < *from {
                    *from = sefer_id;
                }
                if sefer_id > *to {
                    *to = sefer_id;
                }
            })
            .or_insert((sefer_id, sefer_id));
    }

    // Insert helek data
    for (name, id) in &helek_map {
        if let Some((from, to)) = helek_ranges.get(id) {
            tx.execute(
                "INSERT INTO tanah_helek (id, name, sefer_id_from, sefer_id_to) VALUES (?1, ?2, ?3, ?4)",
                (id, name, from, to),
            )?;
        }
    }

    Ok(())
}

fn insert_sefarim(tx: &rusqlite::Transaction, sefarim: &[Sefer]) -> Result<()> {
    for (sefer_idx, sefer) in sefarim.iter().enumerate() {
        let sefer_id = (sefer_idx + 1) as i64;

        tx.execute(
            "INSERT INTO tanah_sefer (id, name, tanach_us_name, perek_id_from, perek_id_to)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            (
                sefer_id,
                &sefer.name,
                &sefer.tanach_us_name,
                sefer.perek_from,
                sefer.perek_to,
            ),
        )?;

        // Insert perakim directly under sefer
        if let Some(perakim) = &sefer.perakim {
            insert_perakim(tx, sefer_id, perakim)?;
            insert_perek_metrics(tx, perakim)?;
        }

        // Insert additionals
        if let Some(additionals) = &sefer.additionals {
            for additional in additionals {
                tx.execute(
                    "INSERT INTO tanah_additional (sefer_id, letter, tanach_us_name, perek_from, perek_to)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    (
                        sefer_id,
                        &additional.letter,
                        additional.tanach_us_name.as_deref().unwrap_or(""),
                        additional.perek_from,
                        additional.perek_to,
                    ),
                )?;

                insert_perakim(tx, sefer_id, &additional.perakim)?;
                insert_perek_metrics(tx, &additional.perakim)?;
            }
        }
    }

    Ok(())
}

fn insert_perakim(tx: &rusqlite::Transaction, sefer_id: i64, perakim: &[Perek]) -> Result<()> {
    let mut perek_stmt =
        tx.prepare("INSERT INTO tanah_perek (id, perek, header) VALUES (?1, ?2, ?3)")?;
    let mut perek_date_stmt = tx.prepare(
        "INSERT OR IGNORE INTO tanah_perek_date (perek_id, cycle, date, hebdate, star_rise)
         VALUES (?1, ?2, ?3, ?4, ?5)",
    )?;
    let mut segment_stmt = tx.prepare(
        "INSERT INTO tanah_pasuk_segment (sefer_id, perek_id, pasuk_id, segment_type)
         VALUES (?1, ?2, ?3, ?4)",
    )?;
    let mut segment_value_stmt =
        tx.prepare("INSERT INTO tanah_pasuk_segment_value (id, value) VALUES (?1, ?2)")?;
    let mut offset_stmt = tx.prepare(
        "INSERT INTO tanah_pasuk_segment_qri_ktiv_offset (id, qri_ktiv_offset) VALUES (?1, ?2)",
    )?;
    let mut time_frame_stmt = tx.prepare(
        "INSERT INTO tanah_pasuk_segment_recording_time_frame (id, recording_time_frame_from, recording_time_frame_to)
             VALUES (?1, ?2, ?3)",
    )?;

    for perek in perakim {
        // Insert perek
        perek_stmt.execute((perek.perek_id, perek.perek_id, &perek.header))?;

        // Insert perek dates (one per cycle)
        for (cycle_idx, date_val) in perek.date.iter().enumerate() {
            let cycle = (cycle_idx + 1) as i64;
            // date_val is Hebrew date in YYYYMMDD format (e.g., 57750329)
            // star_rise is in HH:MM format
            let star_rise = perek
                .star_rise
                .get(cycle_idx)
                .map(|s| s.as_str())
                .unwrap_or("");
            perek_date_stmt.execute((
                perek.perek_id,
                cycle,
                date_val.to_string(),
                date_val.to_string(),
                star_rise,
            ))?;
        }

        for (pasuk_idx, pasuk) in perek.pesukim.iter().enumerate() {
            let pasuk_id = (pasuk_idx + 1) as i64;

            for segment in pasuk.segments.iter() {
                let seg_type = &segment.segment_type;

                // Insert into base segment table (no offset here - it goes to subtable)
                segment_stmt.execute((sefer_id, perek.perek_id, pasuk_id, seg_type))?;

                let segment_id = tx.last_insert_rowid();

                // ktiv and qri segments have value
                if (seg_type == "ktiv" || seg_type == "qri")
                    && let Some(value) = &segment.value
                {
                    segment_value_stmt.execute((segment_id, value))?;
                }

                // ktiv and qri segments may have offset to paired segment
                if let Some(offset) = segment.qri_ktiv_offset() {
                    offset_stmt.execute((segment_id, offset))?;
                }

                // qri segments have recording time frame
                if seg_type == "qri"
                    && let Some(tf) = &segment.recording_time_frame
                {
                    time_frame_stmt.execute((segment_id, &tf.from, &tf.to))?;
                }

                // ptuha and stuma have no subtables - only the base segment
            }
        }
    }

    Ok(())
}

/// Write the shared reading-metrics rows (#2607) for one perakim list —
/// the identical contract the MySQL backfill produces from the same corpus:
/// per-pasuk counted text, sha256 over the "\n"-joined stream, pasuk rows
/// with cumulative_words in canonical order, and the whole-perek metric row.
fn insert_perek_metrics(tx: &rusqlite::Transaction, perakim: &[Perek]) -> Result<()> {
    let mut metric_stmt = tx.prepare(
        "INSERT INTO tanah_perek_metric
         (perek_id, word_count, estimated_seconds, words_per_minute, calc_version, source_hash)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )?;
    let mut pasuk_stmt = tx.prepare(
        "INSERT INTO tanah_perek_pasuk_metric
         (perek_id, pasuk, word_count, cumulative_words, calc_version)
         VALUES (?1, ?2, ?3, ?4, ?5)",
    )?;
    for perek in perakim {
        let texts: Vec<String> = perek
            .pesukim
            .iter()
            .map(|pasuk| {
                reading_metrics::pasuk_counted_text(pasuk.segments.iter().map(|segment| {
                    reading_metrics::CorpusSegment {
                        segment_type: &segment.segment_type,
                        value: segment.value.as_deref(),
                        qri_offset: segment.qri_offset,
                    }
                }))
            })
            .collect();
        let hash = reading_metrics::metric_source_hash(&texts.join("\n"));
        let mut cumulative: i64 = 0;
        for (pasuk_idx, text) in texts.iter().enumerate() {
            let word_count = reading_metrics::count_text_words(text);
            cumulative += word_count;
            pasuk_stmt.execute(rusqlite::params![
                perek.perek_id,
                (pasuk_idx + 1) as i64,
                word_count,
                cumulative,
                reading_metrics::READING_METRICS_CALC_VERSION,
            ])?;
        }
        metric_stmt.execute(rusqlite::params![
            perek.perek_id,
            cumulative,
            reading_metrics::estimate_reading_seconds(cumulative),
            reading_metrics::READING_WORDS_PER_MINUTE,
            reading_metrics::READING_METRICS_CALC_VERSION,
            hash,
        ])?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{Additional, Pasuk, RecordingTimeFrame, Segment};

    fn segment(segment_type: &str, value: Option<&str>) -> Segment {
        Segment {
            value: value.map(str::to_string),
            segment_type: segment_type.to_string(),
            recording_time_frame: None,
            ktiv_offset: None,
            qri_offset: None,
        }
    }

    fn perek(perek_id: i32, star_rise: Vec<&str>) -> Perek {
        Perek {
            recitation: None,
            perek_id,
            header: format!("Header {perek_id}"),
            date: vec![57750329, 57750330],
            star_rise: star_rise.into_iter().map(str::to_string).collect(),
            pesukim: vec![Pasuk {
                segments: vec![
                    Segment {
                        value: Some("written".to_string()),
                        segment_type: "ktiv".to_string(),
                        recording_time_frame: None,
                        ktiv_offset: None,
                        qri_offset: Some(1),
                    },
                    Segment {
                        value: Some("read".to_string()),
                        segment_type: "qri".to_string(),
                        recording_time_frame: Some(RecordingTimeFrame {
                            from: "00:01".to_string(),
                            to: "00:02".to_string(),
                        }),
                        ktiv_offset: Some(-1),
                        qri_offset: None,
                    },
                    // A mid-pasuk break: valid inside any perek, so the
                    // fixture also works for a sefer's final pasuk (a
                    // break after a sefer's last pasuk is invalid).
                    segment("stuma", None),
                    segment("qri", Some("tail")),
                ],
            }],
        }
    }

    fn sample_sefarim() -> Vec<Sefer> {
        vec![
            Sefer {
                id: "book-a".to_string(),
                name: "Book A".to_string(),
                tanach_us_name: Some("BookA".to_string()),
                helek: "Torah".to_string(),
                pesukim_count: 3,
                perek_from: 1,
                perek_to: 1,
                additionals: None,
                perakim: Some(vec![perek(1, vec!["05:30"])]),
            },
            Sefer {
                id: "book-b".to_string(),
                name: "Book B".to_string(),
                tanach_us_name: None,
                helek: "Torah".to_string(),
                pesukim_count: 3,
                perek_from: 2,
                perek_to: 2,
                additionals: Some(vec![Additional {
                    letter: "B".to_string(),
                    name: "Book B II".to_string(),
                    tanach_us_name: None,
                    helek: "Torah".to_string(),
                    order: 2,
                    pesukim_count: 3,
                    perek_from: 2,
                    perek_to: 2,
                    perakim: vec![perek(2, vec!["06:15", "06:16"])],
                }]),
                perakim: None,
            },
        ]
    }

    #[test]
    fn insert_metadata_writes_generator_source_and_timestamp() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE _metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            .unwrap();

        let tx = conn.transaction().unwrap();
        insert_metadata(&tx, "dump-name").unwrap();
        tx.commit().unwrap();

        let rows: Vec<(String, String)> = conn
            .prepare("SELECT key, value FROM _metadata ORDER BY key")
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();

        assert_eq!(rows.len(), 3);
        assert!(rows.iter().any(|(key, _)| key == "generated_at"));
        assert!(
            rows.iter()
                .any(|(key, value)| key == "source" && value == "dump-name")
        );
        assert!(
            rows.iter()
                .any(|(key, value)| key == "generator" && value.contains("generate-tanah-view"))
        );
    }

    #[test]
    fn create_db_roundtrips_sefarim_additionals_dates_and_segments() {
        let dir =
            std::env::temp_dir().join(format!("tanah_view_sqlite_test_{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("tanah.sqlite");

        create_db(&path, &sample_sefarim(), "dump-name").unwrap();

        let conn = Connection::open(&path).unwrap();
        let sefer_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM tanah_sefer", [], |row| row.get(0))
            .unwrap();
        assert_eq!(sefer_count, 2);

        let additional_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM tanah_additional", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(additional_count, 1);

        let perek_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM tanah_perek", [], |row| row.get(0))
            .unwrap();
        assert_eq!(perek_count, 2);

        let date_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM tanah_perek_date", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(date_count, 4);

        let fallback_star_rise: String = conn
            .query_row(
                "SELECT star_rise FROM tanah_perek_date WHERE perek_id = 1 AND cycle = 2",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(fallback_star_rise, "");

        let segment_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM tanah_pasuk_segment", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(segment_count, 8);

        let value_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_pasuk_segment_value",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(value_count, 6);

        let offsets: Vec<i64> = conn
            .prepare("SELECT qri_ktiv_offset FROM tanah_pasuk_segment_qri_ktiv_offset ORDER BY id")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(offsets, vec![1, -1, 1, -1]);

        let recording_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_pasuk_segment_recording_time_frame",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(recording_count, 2);

        // The shared reading-unit contract tables are exported too:
        // each fixture perek holds one mid-pasuk stuma, so every perek
        // produces one break-closed unit plus the sefer-end unit.
        let division_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_reading_division WHERE id = 'masora'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(division_count, 1);

        // The parasha division row is exported even though this fixture
        // corpus has no Torah sefarim — so it carries no parasha units.
        let parasha_division_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_reading_division WHERE id = 'parasha'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(parasha_division_count, 1);

        let parasha_unit_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_reading_unit WHERE division_id = 'parasha'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(parasha_unit_count, 0);

        let reading_unit_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM tanah_reading_unit", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(reading_unit_count, 4);

        let stuma_units: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_reading_unit WHERE closing_break = 'stuma'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(stuma_units, 2);

        let sefer_end_units: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM tanah_reading_unit WHERE closing_break IS NULL",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(sefer_end_units, 2);

        let reading_range_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM tanah_reading_unit_range", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(reading_range_count, 4);

        // Shared reading-metrics rows (#2607): each fixture perek holds one
        // pasuk whose counted text is "read tail" (the paired ktiv is read by
        // its qri) → 2 words, ceil(120/220) = 1 estimated second.
        let metric_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM tanah_perek_metric", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(metric_count, 2);

        let (word_count, estimated_seconds, wpm, calc_version, hash): (i64, i64, i64, i64, String) =
            conn.query_row(
                "SELECT word_count, estimated_seconds, words_per_minute, calc_version, source_hash
                 FROM tanah_perek_metric WHERE perek_id = 1",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(word_count, 2);
        assert_eq!(estimated_seconds, 1);
        assert_eq!(wpm, reading_metrics::READING_WORDS_PER_MINUTE);
        assert_eq!(calc_version, reading_metrics::READING_METRICS_CALC_VERSION);
        assert_eq!(hash, reading_metrics::metric_source_hash("read tail"));

        // Pasuk rows carry the word-weighted progress mapping.
        let pasuk_row: (i64, i64, i64) = conn
            .query_row(
                "SELECT pasuk, word_count, cumulative_words
                 FROM tanah_perek_pasuk_metric WHERE perek_id = 2",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(pasuk_row, (1, 2, 2));

        fs::remove_dir_all(&dir).ok();
    }

    fn verification_pair() -> (tempfile::TempDir, std::path::PathBuf, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let candidate = dir.path().join("candidate.sqlite");
        let reference = dir.path().join("reference.sqlite");
        create_db(&candidate, &sample_sefarim(), "dump-name").unwrap();
        create_db(&reference, &sample_sefarim(), "dump-name").unwrap();
        (dir, candidate, reference)
    }

    #[test]
    fn logical_verification_ignores_only_volatile_generation_timestamps() {
        let (_dir, candidate, reference) = verification_pair();
        {
            let conn = Connection::open(&reference).unwrap();
            conn.execute(
                "UPDATE _metadata SET value = '2000-01-01 00:00:00 UTC' WHERE key = 'generated_at'",
                [],
            )
            .unwrap();
            conn.execute(
                "UPDATE tanah_perek_metric SET computed_at = '2000-01-01 00:00:00'",
                [],
            )
            .unwrap();
        }

        verify_logical_match(&candidate, &reference).unwrap();
    }

    #[test]
    fn logical_verification_rejects_metric_contract_drift() {
        let (_dir, candidate, reference) = verification_pair();
        {
            let conn = Connection::open(&reference).unwrap();
            conn.execute(
                "UPDATE tanah_perek_metric SET calc_version = calc_version + 1 WHERE perek_id = 1",
                [],
            )
            .unwrap();
        }

        let err = verify_logical_match(&candidate, &reference).unwrap_err();
        let message = format!("{err:#}");
        assert!(message.contains("tanah_perek_metric"), "{message}");
        assert!(message.contains("calc_version"), "{message}");
        assert!(
            message.contains("generate-tanah-view-sqlite-from-json"),
            "{message}"
        );
    }

    #[test]
    fn logical_verification_rejects_content_drift() {
        let (_dir, candidate, reference) = verification_pair();
        {
            let conn = Connection::open(&reference).unwrap();
            conn.execute(
                "UPDATE tanah_pasuk_segment_value SET value = 'changed' WHERE id = 1",
                [],
            )
            .unwrap();
        }

        let err = verify_logical_match(&candidate, &reference).unwrap_err();
        let message = format!("{err:#}");
        assert!(message.contains("tanah_pasuk_segment_value"), "{message}");
    }

    #[test]
    fn logical_verification_requires_the_generation_fingerprint_row() {
        let (_dir, candidate, reference) = verification_pair();
        {
            let conn = Connection::open(&reference).unwrap();
            conn.execute("DELETE FROM _metadata WHERE key = 'generated_at'", [])
                .unwrap();
        }

        let err = verify_logical_match(&candidate, &reference).unwrap_err();
        assert!(format!("{err:#}").contains("generated_at"), "{err:#}");
    }

    #[test]
    fn same_value_compares_real_blob_and_mismatched_types() {
        use rusqlite::types::ValueRef;

        assert!(same_value(ValueRef::Real(1.5), ValueRef::Real(1.5)));
        assert!(same_value(
            ValueRef::Blob(&b"blob"[..]),
            ValueRef::Blob(&b"blob"[..])
        ));
        assert!(!same_value(ValueRef::Null, ValueRef::Integer(1)));
    }

    #[test]
    fn verification_reports_unreadable_sqlite_paths() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("missing.sqlite");

        let err = verify_logical_match(&missing, &missing).unwrap_err();
        assert!(format!("{err:#}").contains("open sqlite"), "{err:#}");
    }

    #[test]
    fn table_comparison_rejects_column_list_drift() {
        let (_dir, candidate, reference) = verification_pair();
        {
            let conn = Connection::open(&reference).unwrap();
            conn.execute("ALTER TABLE tanah_helek ADD COLUMN extra INTEGER", [])
                .unwrap();
        }
        let candidate_conn = Connection::open(&candidate).unwrap();
        let reference_conn = Connection::open(&reference).unwrap();

        let err = compare_table(&candidate_conn, &reference_conn, "tanah_helek").unwrap_err();
        assert!(err.to_string().contains("column list differs"));
    }

    #[test]
    fn logical_verification_rejects_tables_without_stable_columns() {
        let (_dir, candidate, reference) = verification_pair();
        for path in [&candidate, &reference] {
            let conn = Connection::open(path).unwrap();
            conn.execute("CREATE TABLE volatile_only (computed_at TEXT)", [])
                .unwrap();
        }

        let err = verify_logical_match(&candidate, &reference).unwrap_err();
        assert!(format!("{err:#}").contains("no stable columns"), "{err:#}");
    }

    #[test]
    fn logical_verification_rejects_row_count_drift() {
        let (_dir, candidate, reference) = verification_pair();
        {
            let conn = Connection::open(&reference).unwrap();
            conn.execute("DELETE FROM tanah_helek WHERE id = 1", [])
                .unwrap();
        }

        let err = verify_logical_match(&candidate, &reference).unwrap_err();
        assert!(format!("{err:#}").contains("row count differs"), "{err:#}");
    }

    #[test]
    fn logical_verification_rejects_schema_drift() {
        let (_dir, candidate, reference) = verification_pair();
        {
            let conn = Connection::open(&reference).unwrap();
            conn.execute(
                "CREATE INDEX idx_extra_schema_drift ON tanah_helek(name)",
                [],
            )
            .unwrap();
        }

        let err = verify_logical_match(&candidate, &reference).unwrap_err();
        assert!(
            format!("{err:#}").contains("sqlite schema objects differ"),
            "{err:#}"
        );
    }

    #[test]
    fn table_comparison_propagates_metadata_probe_errors() {
        let dir = tempfile::tempdir().unwrap();
        let candidate = dir.path().join("candidate.sqlite");
        let reference = dir.path().join("reference.sqlite");
        for path in [&candidate, &reference] {
            let conn = Connection::open(path).unwrap();
            conn.execute("CREATE TABLE _metadata (generated_at TEXT)", [])
                .unwrap();
        }
        let candidate_conn = Connection::open(&candidate).unwrap();
        let reference_conn = Connection::open(&reference).unwrap();

        let err = compare_table(&candidate_conn, &reference_conn, "_metadata").unwrap_err();
        assert!(err.to_string().contains("no such column: key"));
    }

    /// The outputs-dir path writes a real database under the crate's
    /// gitignored .output directory.
    #[test]
    fn generate_writes_database_to_outputs_dir() {
        let dump_name = format!("coverage-test-{}", std::process::id());
        let output = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join(".output")
            .join(format!("{dump_name}.tanah_view.sqlite"));

        generate(&sample_sefarim()[..1], &dump_name, false).unwrap();

        let conn = Connection::open(&output).unwrap();
        let source: String = conn
            .query_row(
                "SELECT value FROM _metadata WHERE key = 'source'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(source, dump_name);

        // Windows refuses to delete a file while a connection holds it.
        drop(conn);
        fs::remove_file(&output).ok();
    }

    /// The dependant-modules path writes a real database into the app's
    /// bundled resources directory; the uniquely-named artifact is
    /// removed so the test leaves the tree as it found it.
    #[test]
    fn generate_writes_database_to_dependant_resources() {
        let dump_name = format!("coverage-test-dependant-{}", std::process::id());
        let output = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../../app/BibleOnSite/Resources/Raw")
            .join(format!("{dump_name}.tanah_view.sqlite"));

        generate(&sample_sefarim()[..1], &dump_name, true).unwrap();
        assert!(output.exists());

        fs::remove_file(&output).ok();
    }

    #[test]
    fn create_db_overwrites_existing_file() {
        let dir = std::env::temp_dir().join(format!(
            "tanah_view_sqlite_overwrite_test_{}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("tanah.sqlite");
        fs::write(&path, b"old file").unwrap();

        create_db(&path, &sample_sefarim()[..1], "dump-v1").unwrap();

        let conn = Connection::open(&path).unwrap();
        let source: String = conn
            .query_row(
                "SELECT value FROM _metadata WHERE key = 'source'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(source, "dump-v1");

        fs::remove_dir_all(&dir).ok();
    }

    /// The metric-table DDL the tanah_view schema ships — needed by the
    /// constraint-collision tests that reach `insert_perek_metrics`'s `?`
    /// propagations.
    const PEREK_METRICS_DDL: &str = r#"
CREATE TABLE tanah_perek_metric (
  perek_id INTEGER NOT NULL,
  word_count INTEGER,
  estimated_seconds INTEGER,
  words_per_minute INTEGER NOT NULL,
  calc_version INTEGER NOT NULL,
  source_hash TEXT NOT NULL,
  computed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (perek_id)
);
CREATE TABLE tanah_perek_pasuk_metric (
  perek_id INTEGER NOT NULL,
  pasuk INTEGER NOT NULL,
  word_count INTEGER NOT NULL,
  cumulative_words INTEGER NOT NULL,
  calc_version INTEGER NOT NULL,
  PRIMARY KEY (perek_id, pasuk)
);
"#;

    #[test]
    fn insert_perek_metrics_propagates_a_pasuk_row_insert_failure() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(PEREK_METRICS_DDL).unwrap();
        // A row the computed pasuk insert collides with on (perek_id, pasuk).
        conn.execute(
            "INSERT INTO tanah_perek_pasuk_metric VALUES (7, 1, 1, 1, 1)",
            [],
        )
        .unwrap();

        let tx = conn.transaction().unwrap();
        let err = insert_perek_metrics(&tx, &[perek(7, vec!["05:30"])]).unwrap_err();

        assert!(err.to_string().contains("UNIQUE"), "{err}");
    }

    #[test]
    fn insert_perek_metrics_propagates_a_perek_row_insert_failure() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(PEREK_METRICS_DDL).unwrap();
        // The pasuk rows land cleanly; only the whole-perek row collides.
        conn.execute(
            "INSERT INTO tanah_perek_metric
             (perek_id, words_per_minute, calc_version, source_hash)
             VALUES (7, 220, 1, 'preexisting')",
            [],
        )
        .unwrap();

        let tx = conn.transaction().unwrap();
        let err = insert_perek_metrics(&tx, &[perek(7, vec!["05:30"])]).unwrap_err();

        assert!(err.to_string().contains("UNIQUE"), "{err}");
    }
}
