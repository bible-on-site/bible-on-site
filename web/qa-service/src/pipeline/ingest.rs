//! INGEST: Load the Phase 0 perushim SQLite corpus and MySQL articles into unified chunks.

use anyhow::{Context, Result, anyhow};
use flate2::read::{GzDecoder, ZlibDecoder};
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use sqlx::MySqlPool;
use std::collections::HashMap;
use std::fs;
use std::io::{self, Read};
use std::ops::Range;
use std::path::Path;
use std::thread;

/// One searchable chunk; source_type distinguishes perush vs article.
#[derive(Clone, Debug, Serialize)]
pub struct Chunk {
    pub source_type: String, // "perush" | "article"
    pub perek_id: i32,
    pub text: String,
    pub author: String,
    pub perush_id: Option<i32>,
    pub perush_name: Option<String>,
    pub pasuk: Option<i16>,
    pub note_idx: Option<i16>,
    pub article_id: Option<i32>,
    pub article_name: Option<String>,
}

// ─── Perushim ──────────────────────────────────────────────────────────────

const MAX_CHUNK: usize = 600;
const BLOB_MAGIC: &[u8; 4] = b"PNB1";
const NOTES_SCHEMA_VERSION: &str = "2";
// Real notes peak far below this bound. The cap prevents a corrupt blob length
// from becoming an oversized read/allocation before truncation validation.
const MAX_NOTE_CONTENT_BYTES: usize = 64 * 1024 * 1024;
// The compressed pack is tens of megabytes and expands to hundreds of
// megabytes of commentary. Decode contiguous, size-balanced ranges in parallel
// while preserving the pack's perek order in the final corpus.
const PERUSH_INGEST_WORKERS: usize = 8;

#[derive(Debug)]
struct PerushMeta {
    perush_name: String,
    author: String,
}

/// Load the static perushim pack. Production no longer serves this corpus from
/// MySQL: the durable source is the generated v2 SQLite asset used by the app
/// and website. Articles remain dynamic website content and still load below.
pub async fn load_perush_chunks(notes_path: &Path, catalog_path: &Path) -> Result<Vec<Chunk>> {
    let notes_path = notes_path.to_path_buf();
    let catalog_path = catalog_path.to_path_buf();
    tokio::task::spawn_blocking(move || load_perush_chunks_sync(&notes_path, &catalog_path)).await?
}

fn load_perush_chunks_sync(notes_path: &Path, catalog_path: &Path) -> Result<Vec<Chunk>> {
    ensure_notes_sqlite(notes_path)?;
    let catalog = read_perush_catalog(catalog_path)?;
    let conn = Connection::open_with_flags(notes_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .with_context(|| format!("failed to open notes sqlite {}", notes_path.display()))?;
    let schema_version: String = conn
        .query_row(
            "SELECT value FROM _metadata WHERE key = 'schema_version'",
            [],
            |row| row.get(0),
        )
        .context("notes pack lacks _metadata.schema_version")?;
    anyhow::ensure!(
        schema_version == NOTES_SCHEMA_VERSION,
        "unsupported notes schema_version '{schema_version}' (expected {NOTES_SCHEMA_VERSION})"
    );

    let mut stmt = conn.prepare("SELECT perek_id, data FROM note_blob ORDER BY perek_id")?;
    let mut blob_rows = Vec::new();
    for row in stmt.query_map([], |row| {
        Ok((row.get::<_, i32>(0)?, row.get::<_, Vec<u8>>(1)?))
    })? {
        blob_rows.push(row?);
    }
    drop(stmt);
    drop(conn);

    let ranges = contiguous_weighted_ranges(
        &blob_rows
            .iter()
            .map(|(_, blob)| blob.len())
            .collect::<Vec<_>>(),
        PERUSH_INGEST_WORKERS,
    );
    thread::scope(|scope| -> Result<Vec<Chunk>> {
        let handles = ranges
            .into_iter()
            .map(|range| {
                let rows = &blob_rows[range];
                let catalog = &catalog;
                scope.spawn(move || decode_perush_rows(rows, catalog))
            })
            .collect::<Vec<_>>();
        let mut out = Vec::new();
        for handle in handles {
            out.extend(
                handle
                    .join()
                    .map_err(|_| anyhow!("perush ingest worker panicked"))??,
            );
        }
        Ok(out)
    })
}

/// The repository commits the large notes pack as gzip so Git stays small.
/// Materialize the SQLite sibling once, refreshing it when the compressed
/// source is newer. This mirrors devops/setup-dev-env's app setup while keeping
/// a direct cargo run self-contained for the QA service.
fn ensure_notes_sqlite(notes_path: &Path) -> Result<()> {
    let gz_path = notes_path.with_extension("sqlite.gz");
    let notes_mtime = fs::metadata(notes_path)
        .and_then(|metadata| metadata.modified())
        .ok();
    let gz_mtime = fs::metadata(&gz_path)
        .and_then(|metadata| metadata.modified())
        .ok();
    if notes_mtime
        .zip(gz_mtime)
        .is_some_and(|(notes, gz)| notes >= gz)
    {
        return Ok(());
    }
    if notes_path.exists() && !gz_path.exists() {
        return Ok(());
    }
    anyhow::ensure!(
        gz_path.exists(),
        "perushim notes sqlite is missing and no compressed source exists at {}",
        gz_path.display()
    );

    let temp_path = notes_path.with_extension(format!("sqlite.tmp-{}", std::process::id()));
    let decompress_result = (|| -> Result<()> {
        let input = fs::File::open(&gz_path)
            .with_context(|| format!("failed to open {}", gz_path.display()))?;
        let mut decoder = GzDecoder::new(input);
        let mut output = fs::File::create(&temp_path)
            .with_context(|| format!("failed to create {}", temp_path.display()))?;
        io::copy(&mut decoder, &mut output)
            .with_context(|| format!("failed to decompress {}", gz_path.display()))?;
        Ok(())
    })();
    if let Err(error) = decompress_result {
        let _ = fs::remove_file(&temp_path);
        return Err(error);
    }
    if notes_path.exists() {
        fs::remove_file(notes_path)
            .with_context(|| format!("failed to replace {}", notes_path.display()))?;
    }
    fs::rename(&temp_path, notes_path).with_context(|| {
        format!(
            "failed to move decompressed notes sqlite into {}",
            notes_path.display()
        )
    })
}

fn read_perush_catalog(catalog_path: &Path) -> Result<HashMap<i32, PerushMeta>> {
    let conn = Connection::open_with_flags(catalog_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .with_context(|| format!("failed to open perushim catalog {}", catalog_path.display()))?;
    let mut stmt = conn.prepare(
        "SELECT p.id, p.name, a.name
         FROM perush p
         JOIN parshan a ON a.id = p.parshan_id",
    )?;
    let mut catalog = HashMap::new();
    for row in stmt.query_map([], |row| {
        Ok((
            row.get::<_, i32>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
        ))
    })? {
        let (id, perush_name, author) = row?;
        catalog.insert(
            id,
            PerushMeta {
                perush_name,
                author,
            },
        );
    }
    Ok(catalog)
}

fn decode_perush_rows(
    rows: &[(i32, Vec<u8>)],
    catalog: &HashMap<i32, PerushMeta>,
) -> Result<Vec<Chunk>> {
    let mut out = Vec::new();
    for (perek_id, blob) in rows {
        for note in decode_perek_blob(blob)
            .with_context(|| format!("invalid note blob for perek {perek_id}"))?
        {
            // Match the old MySQL inner join: catalog-less rows are not part of
            // the published corpus. The generated pack is expected to be exact.
            let Some(meta) = catalog.get(&note.perush_id) else {
                continue;
            };
            let pasuk = i16::try_from(note.pasuk).with_context(|| {
                format!("pasuk {} out of range in perek {perek_id}", note.pasuk)
            })?;
            let note_idx = i16::try_from(note.note_idx).with_context(|| {
                format!(
                    "note index {} out of range in perek {perek_id}",
                    note.note_idx
                )
            })?;
            // Long notes get the same chunking as articles: every piece keeps
            // the note's citation identity so surfacing can still cite it.
            for piece in chunk_text(&strip_html(&note.content), MAX_CHUNK) {
                out.push(Chunk {
                    source_type: "perush".into(),
                    perek_id: *perek_id,
                    text: piece,
                    author: meta.author.clone(),
                    perush_id: Some(note.perush_id),
                    perush_name: Some(meta.perush_name.clone()),
                    pasuk: Some(pasuk),
                    note_idx: Some(note_idx),
                    article_id: None,
                    article_name: None,
                });
            }
        }
    }
    Ok(out)
}

/// Split ordered rows into contiguous ranges with approximately equal compressed
/// byte weight. Contiguity preserves corpus order after worker results are
/// concatenated; weighting avoids leaving one worker with the large early books.
fn contiguous_weighted_ranges(weights: &[usize], partition_count: usize) -> Vec<Range<usize>> {
    if weights.is_empty() {
        return Vec::new();
    }
    let partition_count = partition_count.max(1).min(weights.len());
    let weights = weights
        .iter()
        .map(|weight| (*weight).max(1))
        .collect::<Vec<_>>();
    let total = weights.iter().sum::<usize>();
    let target = total.div_ceil(partition_count);
    let mut ranges = Vec::new();
    let mut start = 0;
    let mut current_weight = 0;
    for (index, weight) in weights.iter().enumerate() {
        current_weight += weight;
        if current_weight >= target && ranges.len() + 1 < partition_count {
            ranges.push(start..index + 1);
            start = index + 1;
            current_weight = 0;
        }
    }
    if start < weights.len() {
        ranges.push(start..weights.len());
    }
    ranges
}

#[derive(Debug, PartialEq, Eq)]
struct DecodedNote {
    perush_id: i32,
    pasuk: u32,
    note_idx: u32,
    content: String,
}

// Keep this reader in sync with the PNB1 writer in
// data/sefaria/pipelines/perushim-view/src/commands/note_blob.rs.
fn decode_perek_blob(blob: &[u8]) -> Result<Vec<DecodedNote>> {
    let mut raw = Vec::new();
    ZlibDecoder::new(blob)
        .read_to_end(&mut raw)
        .context("invalid zlib stream in note blob")?;

    let mut cursor: &[u8] = &raw;
    anyhow::ensure!(
        cursor.len() >= 4 && &cursor[..4] == BLOB_MAGIC,
        "bad note blob magic"
    );
    cursor = &cursor[4..];

    let count = take_u32(&mut cursor)? as usize;
    // Every record has a 16-byte header even when its content is empty. This
    // bound rejects impossible counts before using the count as a capacity.
    anyhow::ensure!(
        count <= cursor.len() / 16,
        "truncated note blob record count"
    );
    let mut notes = Vec::with_capacity(count);
    for _ in 0..count {
        let perush_id = take_u32(&mut cursor)?;
        let pasuk = take_u32(&mut cursor)?;
        let note_idx = take_u32(&mut cursor)?;
        let len = take_u32(&mut cursor)? as usize;
        anyhow::ensure!(
            len <= MAX_NOTE_CONTENT_BYTES,
            "note blob record is implausibly large"
        );
        let (content, tail) = cursor
            .split_at_checked(len)
            .context("truncated note blob content")?;
        cursor = tail;
        notes.push(DecodedNote {
            perush_id: i32::try_from(perush_id).context("perush id out of range")?,
            pasuk,
            note_idx,
            content: String::from_utf8(content.to_vec()).context("non-utf8 note content")?,
        });
    }
    Ok(notes)
}

fn take_u32(cursor: &mut &[u8]) -> Result<u32> {
    let (head, tail) = cursor
        .split_first_chunk::<4>()
        .context("truncated note blob record")?;
    *cursor = tail;
    Ok(u32::from_le_bytes(*head))
}

// ─── Articles ──────────────────────────────────────────────────────────────

fn is_block_tag(tag: &str) -> bool {
    let name = tag
        .trim_start_matches('/')
        .trim_end_matches('/')
        .split_whitespace()
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(
        name.as_str(),
        "p" | "div"
            | "br"
            | "li"
            | "ul"
            | "ol"
            | "h1"
            | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
            | "blockquote"
            | "tr"
            | "table"
            | "section"
            | "article"
            | "header"
            | "footer"
            | "hr"
    )
}

fn push_paragraph_break(out: &mut String) {
    if out.ends_with("\n\n") || out.is_empty() {
        return;
    }
    if out.ends_with('\n') {
        out.push('\n');
    } else {
        out.push_str("\n\n");
    }
}

/// Strip tags, emitting a paragraph break at every block-level boundary so
/// adjacent `<p>` sections survive as separate paragraphs instead of joining
/// into one unchunkable string.
fn strip_html(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    let mut tag = String::new();
    for c in html.chars() {
        match c {
            '<' => {
                in_tag = true;
                tag.clear();
            }
            '>' => {
                in_tag = false;
                if is_block_tag(&tag) {
                    push_paragraph_break(&mut out);
                }
            }
            _ if in_tag => tag.push(c),
            _ => out.push(c),
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
}

fn char_len(text: &str) -> usize {
    text.chars().count()
}

/// Split text into paragraph-based chunks up to max_chunk_len chars.
fn chunk_text(text: &str, max_chunk_len: usize) -> Vec<String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return vec![];
    }
    let paragraphs: Vec<&str> = trimmed
        .split("\n\n")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if paragraphs.is_empty() {
        if char_len(trimmed) <= max_chunk_len {
            return vec![trimmed.to_string()];
        }
        return trimmed
            .chars()
            .collect::<Vec<_>>()
            .chunks(max_chunk_len)
            .map(|c| c.iter().collect::<String>())
            .collect();
    }
    let mut chunks = Vec::new();
    let mut current = String::new();
    for p in paragraphs {
        if char_len(&current) + char_len(p) + 2 > max_chunk_len && !current.is_empty() {
            chunks.push(std::mem::take(&mut current).trim().to_string());
        }
        if char_len(p) > max_chunk_len {
            // Keep displayed retrieval passages bounded; a hit near the end
            // of an oversized paragraph must not surface the whole section.
            if !current.is_empty() {
                chunks.push(std::mem::take(&mut current).trim().to_string());
            }
            chunks.extend(split_oversized(p, max_chunk_len));
            continue;
        }
        if !current.is_empty() {
            current.push_str("\n\n");
        }
        current.push_str(p);
    }
    let tail = current.trim().to_string();
    if !tail.is_empty() {
        chunks.push(tail);
    }
    chunks
}

/// Split an oversized paragraph into windows of at most `max_len` chars with
/// an overlap, preferring whitespace boundaries so answers near a split
/// survive whole in at least one window.
fn split_oversized(text: &str, max_len: usize) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() <= max_len {
        return vec![text.to_string()];
    }
    let overlap = max_len / 7; // ~15%
    let step = max_len - overlap;
    let mut out = Vec::new();
    let mut start = 0;
    while start < chars.len() {
        let mut end = (start + max_len).min(chars.len());
        if end < chars.len() {
            // Prefer breaking at whitespace within the trailing quarter.
            let floor = start + max_len * 3 / 4;
            let mut probe = end;
            while probe > floor && !chars[probe - 1].is_whitespace() {
                probe -= 1;
            }
            if probe > floor {
                end = probe;
            }
        }
        let piece: String = chars[start..end]
            .iter()
            .collect::<String>()
            .trim()
            .to_string();
        if !piece.is_empty() {
            out.push(piece);
        }
        if end >= chars.len() {
            break;
        }
        start = (start + step).min(end);
        // Skip whitespace at the window start.
        while start < chars.len() && chars[start].is_whitespace() {
            start += 1;
        }
    }
    out
}

pub async fn load_article_chunks(pool: &MySqlPool) -> Result<Vec<Chunk>> {
    let rows: Vec<ArticleRow> = sqlx::query_as::<_, ArticleRow>(
        r#"
        SELECT a.id AS article_id, a.perek_id, a.name AS article_name,
               a.content, a.abstract AS abstract_field, au.name AS author
        FROM tanah_article a
        JOIN tanah_author au ON a.author_id = au.id
        WHERE a.perek_id BETWEEN 1 AND 929
        ORDER BY a.perek_id, a.id
        "#,
    )
    .fetch_all(pool)
    .await?;

    const MAX_CHUNK: usize = 600;

    let mut out = Vec::new();
    for r in rows {
        let mut combined = String::new();
        if let Some(ref abs) = r.abstract_field {
            let stripped = strip_html(abs);
            let trimmed = stripped.trim();
            if !trimmed.is_empty() {
                combined.push_str(trimmed);
                combined.push_str("\n\n");
            }
        }
        if let Some(ref c) = r.content {
            combined.push_str(&strip_html(c));
        }
        for piece in chunk_text(&combined, MAX_CHUNK) {
            out.push(Chunk {
                source_type: "article".into(),
                perek_id: r.perek_id,
                text: piece,
                author: r.author.clone(),
                perush_id: None,
                perush_name: None,
                pasuk: None,
                note_idx: None,
                article_id: Some(r.article_id),
                article_name: Some(r.article_name.clone()),
            });
        }
    }
    Ok(out)
}

#[derive(Debug, sqlx::FromRow)]
struct ArticleRow {
    article_id: i32,
    perek_id: i32,
    article_name: String,
    content: Option<String>,
    abstract_field: Option<String>,
    author: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::Compression;
    use flate2::write::{GzEncoder, ZlibEncoder};
    use std::io::Write;

    fn encode_blob(notes: &[(u32, u32, u32, &str)]) -> Vec<u8> {
        let mut raw = Vec::new();
        raw.extend_from_slice(BLOB_MAGIC);
        raw.extend_from_slice(&(notes.len() as u32).to_le_bytes());
        for (perush_id, pasuk, note_idx, content) in notes {
            raw.extend_from_slice(&perush_id.to_le_bytes());
            raw.extend_from_slice(&pasuk.to_le_bytes());
            raw.extend_from_slice(&note_idx.to_le_bytes());
            raw.extend_from_slice(&(content.len() as u32).to_le_bytes());
            raw.extend_from_slice(content.as_bytes());
        }
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::best());
        encoder.write_all(&raw).unwrap();
        encoder.finish().unwrap()
    }

    fn gzip_bytes(bytes: &[u8]) -> Vec<u8> {
        let mut encoder = GzEncoder::new(Vec::new(), Compression::best());
        encoder.write_all(bytes).unwrap();
        encoder.finish().unwrap()
    }

    fn write_catalog_fixture(path: &Path) {
        let conn = Connection::open(path).unwrap();
        conn.execute_batch(
            "CREATE TABLE parshan (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
             CREATE TABLE perush (id INTEGER PRIMARY KEY, name TEXT NOT NULL, parshan_id INTEGER NOT NULL);",
        )
        .unwrap();
        conn.execute("INSERT INTO parshan VALUES (1, 'מחבר')", [])
            .unwrap();
        conn.execute("INSERT INTO perush VALUES (7, 'פירוש', 1)", [])
            .unwrap();
    }

    fn write_notes_fixture(path: &Path, blob: &[u8]) {
        let conn = Connection::open(path).unwrap();
        conn.execute_batch(
            "CREATE TABLE _metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             CREATE TABLE note_blob (perek_id INTEGER PRIMARY KEY, data BLOB NOT NULL);",
        )
        .unwrap();
        conn.execute("INSERT INTO _metadata VALUES ('schema_version', '2')", [])
            .unwrap();
        conn.execute(
            "INSERT INTO note_blob VALUES (1, ?1)",
            rusqlite::params![blob],
        )
        .unwrap();
    }

    #[test]
    fn strip_html_removes_tags() {
        assert_eq!(strip_html("<p>שלום <b>עולם</b></p>").trim(), "שלום עולם");
        assert_eq!(strip_html("plain"), "plain");
        assert_eq!(strip_html("<div><br/></div>").trim(), "");
    }

    #[test]
    fn strip_html_decodes_entities() {
        assert_eq!(strip_html("a&nbsp;b"), "a b");
        assert_eq!(
            strip_html("&lt;x&gt; &amp; &quot;q&quot; &#39;y&#39;"),
            "<x> & \"q\" 'y'"
        );
    }

    #[test]
    fn chunk_text_empty_and_whitespace() {
        assert!(chunk_text("", 100).is_empty());
        assert!(chunk_text("   \n\n  ", 100).is_empty());
    }

    #[test]
    fn chunk_text_short_text_single_chunk() {
        assert_eq!(chunk_text("short text", 100), vec!["short text"]);
    }

    #[test]
    fn chunk_text_merges_paragraphs_up_to_limit() {
        let out = chunk_text("para one\n\npara two", 100);
        assert_eq!(out, vec!["para one\n\npara two"]);
    }

    #[test]
    fn chunk_text_splits_when_over_limit() {
        let out = chunk_text("aaa\n\nbbb\n\nccc", 8);
        // Merging "aaa" + "bbb" costs 3+3+2=8 chars, exactly the limit, so the
        // pair stays together; adding "ccc" would exceed it and starts a new chunk.
        assert_eq!(out, vec!["aaa\n\nbbb", "ccc"]);
    }

    #[test]
    fn chunk_text_splits_an_oversize_paragraph_with_overlap() {
        // Words make whitespace-boundary splitting deterministic.
        let text = "aa bb cc dd ee ff gg hh ii jj kk ll mm nn oo pp";
        let out = chunk_text(text, 20);
        assert!(out.len() > 1, "oversized paragraph must split: {out:?}");
        assert!(out.iter().all(|c| c.len() <= 20), "window bound: {out:?}");
        // Overlapping windows keep boundary words whole in at least one chunk.
        for word in text.split(' ') {
            assert!(
                out.iter().any(|c| c.split(' ').any(|w| w == word)),
                "word {word} lost across splits: {out:?}"
            );
        }
    }

    #[test]
    fn chunk_text_counts_hebrew_characters_not_bytes() {
        // Ten Hebrew letters are thirty UTF-8 bytes; byte counting would split
        // this paragraph despite it fitting the ten-character budget.
        let text = "אבגדהוזחטי";
        assert_eq!(chunk_text(text, 10), vec![text]);
    }

    #[test]
    fn chunk_text_oversize_after_normal_paragraphs() {
        let long = "l".repeat(50);
        let out = chunk_text(&format!("intro\n\n{long}"), 20);
        assert_eq!(out[0], "intro");
        assert!(out.len() > 2, "the long tail splits into windows: {out:?}");
    }

    #[test]
    fn strip_html_separates_block_paragraphs() {
        assert_eq!(strip_html("<p>one</p><p>two</p>").trim(), "one\n\ntwo");
        assert_eq!(strip_html("<div>a</div><div>b</div>").trim(), "a\n\nb");
        assert_eq!(strip_html("line<br/>next").trim(), "line\n\nnext");
    }

    #[test]
    fn contiguous_weighted_ranges_preserves_order_and_balances_weight() {
        assert_eq!(
            contiguous_weighted_ranges(&[10, 10, 10, 10], 2),
            vec![0..2, 2..4]
        );
        assert_eq!(
            contiguous_weighted_ranges(&[8, 1, 1, 8], 2),
            vec![0..2, 2..4]
        );
    }

    #[test]
    fn contiguous_weighted_ranges_handles_edge_counts() {
        assert!(contiguous_weighted_ranges(&[], 8).is_empty());
        assert_eq!(contiguous_weighted_ranges(&[1], 0), vec![0..1]);
        assert_eq!(contiguous_weighted_ranges(&[1, 1], 8), vec![0..1, 1..2]);
    }

    #[test]
    fn decode_perek_blob_roundtrips_notes() {
        let blob = encode_blob(&[(7, 3, 1, "בראשית"), (8, 4, 0, "second")]);
        let decoded = decode_perek_blob(&blob).unwrap();
        assert_eq!(
            decoded,
            vec![
                DecodedNote {
                    perush_id: 7,
                    pasuk: 3,
                    note_idx: 1,
                    content: "בראשית".into(),
                },
                DecodedNote {
                    perush_id: 8,
                    pasuk: 4,
                    note_idx: 0,
                    content: "second".into(),
                },
            ]
        );
    }

    #[test]
    fn decode_perek_blob_rejects_impossible_counts_and_bad_content() {
        let mut raw = Vec::new();
        raw.extend_from_slice(BLOB_MAGIC);
        raw.extend_from_slice(&2_u32.to_le_bytes());
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::best());
        encoder.write_all(&raw).unwrap();
        let blob = encoder.finish().unwrap();
        let error = decode_perek_blob(&blob).unwrap_err();
        assert!(error.to_string().contains("record count"), "{error}");
        assert!(decode_perek_blob(b"not a blob").is_err());
    }

    #[test]
    fn load_perush_chunks_reads_a_compressed_v2_sqlite_pack() {
        let dir = tempfile::tempdir().unwrap();
        let notes_path = dir.path().join("notes.sqlite");
        let catalog_path = dir.path().join("catalog.sqlite");
        let blob = encode_blob(&[
            (7, 3, 1, "<p>בראשית <b>ברא</b></p>"),
            (99, 1, 0, "catalog-less note"),
        ]);
        write_catalog_fixture(&catalog_path);
        write_notes_fixture(&notes_path, &blob);

        let sqlite_bytes = std::fs::read(&notes_path).unwrap();
        std::fs::write(
            notes_path.with_extension("sqlite.gz"),
            gzip_bytes(&sqlite_bytes),
        )
        .unwrap();
        std::fs::remove_file(&notes_path).unwrap();

        let chunks = load_perush_chunks_sync(&notes_path, &catalog_path).unwrap();
        assert_eq!(chunks.len(), 1, "catalog-less notes mirror the inner join");
        assert_eq!(chunks[0].text, "בראשית ברא");
        assert_eq!(chunks[0].author, "מחבר");
        assert_eq!(chunks[0].perush_name.as_deref(), Some("פירוש"));
        assert_eq!(chunks[0].perush_id, Some(7));
        assert_eq!(chunks[0].pasuk, Some(3));
        assert_eq!(chunks[0].note_idx, Some(1));
    }
}
