//! Derived-index persistence: four rebuildable tables owned by the API.
//!
//! - `article_search_queue` — sync requests left by write paths (admin article
//!   CRUD, future API mutations, and the periodic reconcile sweep). A row means
//!   "make the index reflect `tanah_article` for this id"; inserts are
//!   idempotent (`ON DUPLICATE KEY UPDATE`) so writers may safely re-enqueue.
//! - `article_search_doc` — per-article embedding, term statistics, and the
//!   MySQL-side content hash used to detect drift.
//! - `article_search_state` — singleton model row (vocabulary, idf, and the
//!   quantized term-space basis) with an epoch counter that bumps on retrain.
//! - `article_search_sync_state` — singleton high-water generation advanced
//!   after committed incremental document batches so lock-losing replicas can
//!   probe one integer instead of rebuilding an unchanged snapshot.
//!
//! None of these hold authoritative content — they are derived and rebuildable
//! from `tanah_article` at any time.

use std::collections::HashMap;

use sea_orm::{ConnectionTrait, DbBackend, DbErr, Statement, Value};

/// Schema version persisted in `article_search_state`; bump when the model
/// format, normalization, or public eligibility changes so stale indexes rebuild.
/// Version 3 widened the block-tag set in `strip_html` (search normalization).
/// Version 2 includes articles independently of daily bulletin approval.
pub const SCHEMA_VERSION: i32 = 3;

/// Queue rows failing this many times are skipped by the regular drain and are
/// retried only after a reconcile sweep resets their attempts — protects the
/// worker from burning cycles on poison rows while never giving up entirely.
const MAX_ATTEMPTS: i64 = 20;

const ENSURE_STATE: &str = "CREATE TABLE IF NOT EXISTS article_search_state (
    id TINYINT NOT NULL PRIMARY KEY,
    schema_version INT NOT NULL,
    model_epoch INT NOT NULL,
    dims SMALLINT UNSIGNED NOT NULL,
    doc_count INT NOT NULL,
    model MEDIUMBLOB NOT NULL,
    rebuilt_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";

const ENSURE_DOC: &str = "CREATE TABLE IF NOT EXISTS article_search_doc (
    article_id MEDIUMINT NOT NULL PRIMARY KEY,
    model_epoch INT NOT NULL,
    content_hash BINARY(16) NOT NULL,
    plain_len INT NOT NULL,
    vector BLOB NOT NULL,
    terms MEDIUMBLOB NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";

const ENSURE_SYNC: &str = "CREATE TABLE IF NOT EXISTS article_search_sync_state (
    id TINYINT NOT NULL PRIMARY KEY,
    generation BIGINT NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";

const ENSURE_QUEUE: &str = "CREATE TABLE IF NOT EXISTS article_search_queue (
    article_id MEDIUMINT NOT NULL PRIMARY KEY,
    queued_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    last_error VARCHAR(240) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";

fn mysql(sql: &str, values: Vec<Value>) -> Statement {
    Statement::from_sql_and_values(DbBackend::MySql, sql, values)
}

/// Creates the four derived tables when absent. Idempotent; safe to run on
/// every API boot.
pub async fn ensure_schema<C: ConnectionTrait>(conn: &C) -> Result<(), DbErr> {
    for ddl in [ENSURE_STATE, ENSURE_DOC, ENSURE_QUEUE, ENSURE_SYNC] {
        conn.execute_raw(Statement::from_string(DbBackend::MySql, ddl))
            .await?;
    }
    Ok(())
}

/// Enqueues an article for (re)indexing. Idempotent: a second enqueue resets
/// the retry state so a fresh write is processed promptly.
pub async fn enqueue<C: ConnectionTrait>(conn: &C, article_id: i32) -> Result<(), DbErr> {
    conn.execute_raw(mysql(
        "INSERT INTO article_search_queue (article_id) VALUES (?)
         ON DUPLICATE KEY UPDATE queued_at = CURRENT_TIMESTAMP(6), attempts = 0, last_error = NULL",
        vec![article_id.into()],
    ))
    .await?;
    Ok(())
}

/// A worker may finish after an editor enqueues the same article again.
/// Keep the full TIMESTAMP(6) so completion and failure only touch this version.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PendingArticle {
    pub article_id: i32,
    pub queued_at: chrono::DateTime<chrono::Utc>,
}

/// Reads up to `limit` pending jobs, oldest first. The reconcile sweep
/// re-enqueues articles that have reached the retry limit.
pub async fn pending<C: ConnectionTrait>(
    conn: &C,
    limit: u32,
) -> Result<Vec<PendingArticle>, DbErr> {
    conn.query_all_raw(mysql(
        "SELECT article_id, queued_at FROM article_search_queue WHERE attempts < ? ORDER BY queued_at, article_id LIMIT ?",
        vec![MAX_ATTEMPTS.into(), (limit as i64).into()],
    ))
    .await?
    .into_iter()
    .map(|row| Ok(PendingArticle {
        article_id: row.try_get("", "article_id")?,
        queued_at: row.try_get("", "queued_at")?,
    }))
    .collect()
}

/// Only acknowledge the versions that were processed. A later enqueue
/// must survive even when it lands before the rest of the batch finishes.
pub async fn dequeue_many<C: ConnectionTrait>(
    conn: &C,
    jobs: &[PendingArticle],
) -> Result<(), DbErr> {
    if jobs.is_empty() {
        return Ok(());
    }
    let placeholders = vec!["(?, ?)"; jobs.len()].join(",");
    let values = jobs
        .iter()
        .flat_map(|job| [job.article_id.into(), job.queued_at.into()])
        .collect();
    conn.execute_raw(mysql(
        &format!(
            "DELETE FROM article_search_queue WHERE (article_id, queued_at) IN ({placeholders})"
        ),
        values,
    ))
    .await?;
    Ok(())
}

pub async fn mark_attempt<C: ConnectionTrait>(
    conn: &C,
    job: PendingArticle,
    error: &str,
) -> Result<(), DbErr> {
    let clipped: String = error.chars().take(240).collect();
    conn.execute_raw(mysql(
        "UPDATE article_search_queue SET attempts = attempts + 1, last_error = ? WHERE article_id = ? AND queued_at = ?",
        vec![clipped.into(), job.article_id.into(), job.queued_at.into()],
    ))
    .await?;
    Ok(())
}

/// An article row as consumed by the indexer (display fields are fetched
/// separately at query time).
#[derive(Debug, Clone)]
pub struct ArticleSource {
    pub id: i32,
    pub name: String,
    pub article_abstract: Option<String>,
    pub content: Option<String>,
    pub content_hash: Vec<u8>,
}

fn read_hash(row: &sea_orm::QueryResult) -> [u8; 16] {
    row.try_get::<Vec<u8>>("", "content_hash")
        .ok()
        .and_then(|v| <[u8; 16]>::try_from(v).ok())
        .unwrap_or_default()
}

/// Batched article fetch, keyed by article id. Missing ids mean the
/// article vanished or no longer has a canonical perek; callers key deletion
/// by id rather than treating an absent row as a per-row fetch failure.
pub async fn fetch_articles<C: ConnectionTrait>(
    conn: &C,
    article_ids: &[i32],
) -> Result<HashMap<i32, ArticleSource>, DbErr> {
    if article_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let placeholders = vec!["?"; article_ids.len()].join(",");
    let rows = conn
        .query_all_raw(mysql(
            &format!(
                "SELECT id, name, abstract, content, content_hash FROM tanah_article \
                 WHERE id IN ({placeholders}) AND perek_id BETWEEN 1 AND 929"
            ),
            article_ids.iter().map(|id| (*id).into()).collect(),
        ))
        .await?;
    rows.into_iter()
        .map(|row| {
            let article = ArticleSource {
                id: row.try_get("", "id")?,
                name: row.try_get("", "name")?,
                article_abstract: row.try_get("", "abstract")?,
                content: row.try_get("", "content")?,
                content_hash: row.try_get("", "content_hash")?,
            };
            Ok((article.id, article))
        })
        .collect()
}

/// `(article_id, content_hash)` for every stored article — the reconcile sweep
/// diffs this against `article_search_doc`. `tanah_article.content_hash` is a
/// STORED generated column, so the sweep reads small fingerprint pairs instead
/// of re-hashing every article's `content` on each pass.
pub async fn sweep_hashes<C: ConnectionTrait>(conn: &C) -> Result<Vec<(i32, [u8; 16])>, DbErr> {
    let rows = conn
        .query_all_raw(Statement::from_string(
            DbBackend::MySql,
            "SELECT id, content_hash FROM tanah_article WHERE perek_id BETWEEN 1 AND 929",
        ))
        .await?;
    rows.into_iter()
        .map(|row| Ok((row.try_get::<i32>("", "id")?, read_hash(&row))))
        .collect()
}

/// `(article_id, content_hash)` for every indexed document.
pub async fn indexed_hashes<C: ConnectionTrait>(conn: &C) -> Result<Vec<(i32, [u8; 16])>, DbErr> {
    let rows = conn
        .query_all_raw(Statement::from_string(
            DbBackend::MySql,
            "SELECT article_id, content_hash FROM article_search_doc",
        ))
        .await?;
    rows.into_iter()
        .map(|row| {
            Ok((
                row.try_get::<i32>("", "article_id")?,
                row.try_get::<Vec<u8>>("", "content_hash")
                    .ok()
                    .and_then(|v| <[u8; 16]>::try_from(v).ok())
                    .unwrap_or_default(),
            ))
        })
        .collect()
}

/// Stored model row: serialized model blob, schema version, and epoch.
/// The training-time count distinguishes a valid empty corpus from missing docs.
/// The blob carries its own dimensions.
#[derive(Debug, Clone)]
pub struct StoredState {
    pub doc_count: i32,
    pub schema_version: i32,
    pub model_epoch: i32,
    pub sync_generation: i64,
    pub blob: Vec<u8>,
}

pub async fn load_state<C: ConnectionTrait>(conn: &C) -> Result<Option<StoredState>, DbErr> {
    let row = conn
        .query_one_raw(Statement::from_string(
            DbBackend::MySql,
            "SELECT s.schema_version, s.model_epoch, s.doc_count, s.model, \
             COALESCE(g.generation, 0) AS sync_generation \
             FROM article_search_state s \
             LEFT JOIN article_search_sync_state g ON g.id = 1 \
             WHERE s.id = 1",
        ))
        .await?;
    row.map(|row| {
        Ok(StoredState {
            doc_count: row.try_get("", "doc_count")?,
            schema_version: row.try_get("", "schema_version")?,
            model_epoch: row.try_get("", "model_epoch")?,
            sync_generation: row.try_get("", "sync_generation").unwrap_or(0),
            blob: row.try_get("", "model")?,
        })
    })
    .transpose()
}

/// Persists a freshly trained model; bumps `model_epoch` so readers can detect
/// the swap and reload.
pub async fn save_state<C: ConnectionTrait>(
    conn: &C,
    dims: i32,
    doc_count: i32,
    blob: Vec<u8>,
) -> Result<(), DbErr> {
    conn.execute_raw(mysql(
        "INSERT INTO article_search_state (id, schema_version, model_epoch, dims, doc_count, model)
         VALUES (1, ?, 1, ?, ?, ?)
         ON DUPLICATE KEY UPDATE schema_version = VALUES(schema_version),
             model_epoch = model_epoch + 1, dims = VALUES(dims), doc_count = VALUES(doc_count),
             model = VALUES(model)",
        vec![
            SCHEMA_VERSION.into(),
            dims.into(),
            doc_count.into(),
            blob.into(),
        ],
    ))
    .await?;
    Ok(())
}

/// The current model epoch and incremental-write generation without the blob —
/// one cheap change probe. An older schema returns no state so startup rebuilds
/// it before serving hits.
pub async fn change_probe<C: ConnectionTrait>(conn: &C) -> Result<Option<(i32, i64)>, DbErr> {
    let row = conn
        .query_one_raw(mysql(
            "SELECT s.model_epoch, COALESCE(g.generation, 0) AS sync_generation \
             FROM article_search_state s \
             LEFT JOIN article_search_sync_state g ON g.id = 1 \
             WHERE s.id = 1 AND s.schema_version = ?",
            vec![SCHEMA_VERSION.into()],
        ))
        .await?;
    row.map(|row| {
        Ok((
            row.try_get::<i32>("", "model_epoch")?,
            row.try_get::<i64>("", "sync_generation").unwrap_or(0),
        ))
    })
    .transpose()
}

/// Advances the generation after a complete index-write batch. Only the
/// lock-owning worker writes index rows, so the increment need not be atomic
/// with every individual upsert/delete to be a safe high-water mark.
pub async fn advance_sync_generation<C: ConnectionTrait>(conn: &C) -> Result<(), DbErr> {
    conn.execute_raw(Statement::from_string(
        DbBackend::MySql,
        "INSERT INTO article_search_sync_state (id, generation) VALUES (1, 1)
         ON DUPLICATE KEY UPDATE generation = generation + 1",
    ))
    .await?;
    Ok(())
}

/// Indexed document row: unit embedding plus compressed term statistics.
#[derive(Debug, Clone)]
pub struct StoredDoc {
    pub model_epoch: i32,
    pub article_id: i32,
    pub plain_len: i32,
    pub vector: Vec<u8>,
    pub terms: Vec<u8>,
}

pub async fn load_docs<C: ConnectionTrait>(conn: &C) -> Result<Vec<StoredDoc>, DbErr> {
    let rows = conn
        .query_all_raw(Statement::from_string(
            DbBackend::MySql,
            "SELECT article_id, model_epoch, plain_len, vector, terms FROM article_search_doc",
        ))
        .await?;
    rows.into_iter()
        .map(|row| {
            Ok(StoredDoc {
                model_epoch: row.try_get("", "model_epoch")?,
                article_id: row.try_get("", "article_id")?,
                plain_len: row.try_get("", "plain_len")?,
                vector: row.try_get("", "vector")?,
                terms: row.try_get("", "terms")?,
            })
        })
        .collect()
}

/// A batch can be stale by the time an individual article is embedded.
/// Only store an incremental vector if the hash still matches its source.
/// Otherwise the queue or the next hash sweep will pick up the edit.
pub async fn upsert_doc<C: ConnectionTrait>(
    conn: &C,
    article_id: i32,
    model_epoch: i32,
    plain_len: i32,
    vector: Vec<u8>,
    terms: Vec<u8>,
    expected_hash: Option<&[u8]>,
) -> Result<(), DbErr> {
    let mut sql = String::from(
        "REPLACE INTO article_search_doc (article_id, model_epoch, content_hash, plain_len, vector, terms)
         SELECT a.id, ?, a.content_hash, ?, ?, ? FROM tanah_article a
         WHERE a.id = ? AND a.perek_id BETWEEN 1 AND 929"
    );
    let mut values = vec![
        model_epoch.into(),
        plain_len.into(),
        vector.into(),
        terms.into(),
        article_id.into(),
    ];
    if let Some(hash) = expected_hash {
        sql.push_str(" AND a.content_hash = ?");
        values.push(hash.to_vec().into());
    }
    conn.execute_raw(mysql(&sql, values)).await?;
    Ok(())
}

// A fixed row ceiling bounds parameters; the byte ceiling counts the actual
// vector/term payload plus a conservative SQL/protocol allowance. A single
// larger row retains the existing scalar path rather than adding a content cap.
const DOCUMENT_BATCH_ROWS: usize = 64;
const DOCUMENT_BATCH_BYTES: usize = 256 * 1024;
const DOCUMENT_BATCH_FIXED_BYTES: usize = 4096;
const DOCUMENT_BATCH_ROW_OVERHEAD: usize = 512;

fn document_batches(docs: Vec<super::PreparedDoc>) -> Vec<Vec<super::PreparedDoc>> {
    let mut batches = Vec::new();
    let mut batch = Vec::new();
    let mut bytes = DOCUMENT_BATCH_FIXED_BYTES;
    for doc in docs {
        let cost = doc
            .vector
            .len()
            .saturating_add(doc.terms.len())
            .saturating_add(DOCUMENT_BATCH_ROW_OVERHEAD);
        if !batch.is_empty()
            && (batch.len() == DOCUMENT_BATCH_ROWS
                || bytes.saturating_add(cost) > DOCUMENT_BATCH_BYTES)
        {
            batches.push(std::mem::take(&mut batch));
            bytes = DOCUMENT_BATCH_FIXED_BYTES;
        }
        bytes = bytes.saturating_add(cost);
        batch.push(doc);
    }
    if !batch.is_empty() {
        batches.push(batch);
    }
    batches
}

fn document_batch_statement(model_epoch: i32, batch: Vec<super::PreparedDoc>) -> Statement {
    let mut branches = Vec::with_capacity(batch.len());
    let mut values = Vec::with_capacity(batch.len() * 5);
    for (ordinal, doc) in batch.into_iter().enumerate() {
        branches.push(if ordinal == 0 {
            "SELECT 0 AS ordinal, ? AS model_epoch, ? AS plain_len, ? AS vector, ? AS terms, ? AS article_id".to_owned()
        } else {
            format!("SELECT {ordinal}, ?, ?, ?, ?, ?")
        });
        values.extend([
            model_epoch.into(),
            doc.plain_len.into(),
            doc.vector.into(),
            doc.terms.into(),
            doc.article_id.into(),
        ]);
    }
    mysql(&format!(
        "REPLACE INTO article_search_doc (article_id, model_epoch, content_hash, plain_len, vector, terms)
         SELECT a.id, prepared.model_epoch, a.content_hash, prepared.plain_len, prepared.vector, prepared.terms
         FROM ({}) AS prepared JOIN tanah_article a ON a.id = prepared.article_id
         WHERE a.perek_id BETWEEN 1 AND 929 ORDER BY prepared.ordinal",
        branches.join(" UNION ALL ")
    ), values)
}

/// Writes full-retrain documents in bounded statements. The enclosing publisher
/// owns the transaction and advisory-lock session; incremental updates continue
/// to use `upsert_doc` unchanged. Ordering is explicit, including repeated ids.
pub(super) async fn upsert_docs<C: ConnectionTrait>(
    conn: &C,
    model_epoch: i32,
    docs: Vec<super::PreparedDoc>,
) -> Result<(), DbErr> {
    for mut batch in document_batches(docs) {
        if batch.len() == 1 {
            let doc = batch.pop().expect("one document in scalar batch");
            upsert_doc(
                conn,
                doc.article_id,
                model_epoch,
                doc.plain_len,
                doc.vector,
                doc.terms,
                None,
            )
            .await?;
        } else {
            conn.execute_raw(document_batch_statement(model_epoch, batch))
                .await?;
        }
    }
    Ok(())
}

/// Deletes a batch of indexed documents whose source articles are gone.
pub async fn delete_docs<C: ConnectionTrait>(conn: &C, article_ids: &[i32]) -> Result<(), DbErr> {
    if article_ids.is_empty() {
        return Ok(());
    }
    let placeholders = vec!["?"; article_ids.len()].join(",");
    conn.execute_raw(mysql(
        &format!("DELETE FROM article_search_doc WHERE article_id IN ({placeholders})"),
        article_ids.iter().map(|id| (*id).into()).collect(),
    ))
    .await?;
    Ok(())
}

/// Acquires the cross-instance advisory retrain lock. Returns true when held.
pub async fn try_lock<C: ConnectionTrait>(conn: &C) -> Result<bool, DbErr> {
    let row = conn
        .query_one_raw(Statement::from_string(
            DbBackend::MySql,
            "SELECT GET_LOCK('article_search_retrain', 0) AS acquired",
        ))
        .await?;
    Ok(row
        .and_then(|row| row.try_get::<Option<i64>>("", "acquired").ok().flatten())
        .map(|v| v == 1)
        .unwrap_or(false))
}

pub async fn release_lock<C: ConnectionTrait>(conn: &C) -> Result<(), DbErr> {
    conn.execute_raw(Statement::from_string(
        DbBackend::MySql,
        "SELECT RELEASE_LOCK('article_search_retrain')",
    ))
    .await?;
    Ok(())
}

/// Articles joined with author/perek display data for the result page.
#[derive(Debug, Clone)]
pub struct ArticleHitRow {
    pub id: i32,
    pub perek_id: i32,
    pub author_id: i32,
    pub author_name: Option<String>,
    pub name: String,
    pub article_abstract: Option<String>,
    pub content: Option<String>,
    pub sefer_name: Option<String>,
    pub additional_letter: Option<String>,
    pub perek_in_context: Option<i32>,
}

/// Fetches full display rows for a page of ranked article ids.
pub async fn fetch_hit_rows<C: ConnectionTrait>(
    conn: &C,
    ids: &[i32],
) -> Result<Vec<ArticleHitRow>, DbErr> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let placeholders = ids.iter().map(|_| "?").collect::<Vec<_>>().join(", ");
    let mut values: Vec<Value> = ids.iter().map(|id| (*id).into()).collect();
    values.extend(ids.iter().map(|id| (*id).into()));
    let rows = conn
        .query_all_raw(mysql(
            &format!(
                "SELECT a.id, a.perek_id, a.author_id, au.name AS author_name, a.name, a.abstract, a.content,
                        p.sefer_name, p.additional_letter, p.perek_in_context
                 FROM tanah_article a
                 LEFT JOIN tanah_author au ON au.id = a.author_id
                 LEFT JOIN tanah_perek_view p ON p.perek_id = a.perek_id
                 WHERE a.id IN ({placeholders}) AND a.perek_id BETWEEN 1 AND 929
                 ORDER BY FIELD(a.id, {placeholders})"
            ),
            values,
        ))
        .await?;
    rows.into_iter()
        .map(|row| {
            Ok(ArticleHitRow {
                id: row.try_get("", "id")?,
                perek_id: row.try_get::<i16>("", "perek_id")? as i32,
                author_id: row.try_get::<i16>("", "author_id")? as i32,
                author_name: row.try_get("", "author_name")?,
                name: row.try_get("", "name")?,
                article_abstract: row.try_get("", "abstract")?,
                content: row.try_get("", "content")?,
                sefer_name: row.try_get("", "sefer_name")?,
                additional_letter: row.try_get("", "additional_letter")?,
                perek_in_context: row.try_get("", "perek_in_context")?,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use sea_orm::{DatabaseBackend, MockDatabase, MockExecResult};
    use std::collections::BTreeMap;

    fn mock_row(
        values: impl IntoIterator<Item = (&'static str, Value)>,
    ) -> BTreeMap<String, Value> {
        values
            .into_iter()
            .map(|(key, value)| (key.to_string(), value))
            .collect()
    }

    fn conn_with_queries(
        results: Vec<Vec<BTreeMap<String, Value>>>,
    ) -> sea_orm::DatabaseConnection {
        MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>(
                results,
            )
            .into_connection()
    }

    fn conn_with_execs(affected: usize) -> sea_orm::DatabaseConnection {
        MockDatabase::new(DatabaseBackend::MySql)
            .append_exec_results(vec![
                MockExecResult {
                    last_insert_id: 0,
                    rows_affected: 1,
                };
                affected
            ])
            .into_connection()
    }

    #[tokio::test]
    async fn ensure_schema_creates_all_four_tables() {
        let conn = conn_with_execs(4);
        ensure_schema(&conn)
            .await
            .expect("schema should be ensured");
    }

    #[tokio::test]
    async fn enqueue_dequeue_and_mark_attempt_run_their_statements() {
        let conn = conn_with_execs(3);
        enqueue(&conn, 7).await.expect("enqueue");
        let job = PendingArticle {
            article_id: 7,
            queued_at: chrono::Utc::now(),
        };
        dequeue_many(&conn, &[job]).await.expect("dequeue");
        mark_attempt(&conn, job, &"x".repeat(300))
            .await
            .expect("mark_attempt clips long errors");
    }

    #[tokio::test]
    async fn pending_returns_queued_versions_in_order() {
        let queued_at = chrono::DateTime::from_timestamp_micros(1_700_000_000_123_456).unwrap();
        let conn = conn_with_queries(vec![vec![
            mock_row([
                ("article_id", 3_i32.into()),
                ("queued_at", queued_at.into()),
            ]),
            mock_row([
                ("article_id", 9_i32.into()),
                ("queued_at", queued_at.into()),
            ]),
        ]]);
        let jobs = pending(&conn, 10).await.expect("pending rows");
        assert_eq!(
            jobs,
            [3, 9].map(|article_id| PendingArticle {
                article_id,
                queued_at
            })
        );
    }

    #[tokio::test]
    async fn pending_rejects_a_missing_queue_version() {
        let conn = conn_with_queries(vec![vec![mock_row([("article_id", 5_i32.into())])]]);
        assert!(pending(&conn, 10).await.is_err());
    }

    #[tokio::test]
    async fn fetch_articles_short_circuits_empty_ids_without_querying() {
        let conn = MockDatabase::new(DatabaseBackend::MySql).into_connection();

        let articles = fetch_articles(&conn, &[]).await.expect("empty fetch");

        assert!(articles.is_empty());
        assert!(conn.into_transaction_log().is_empty());
    }

    #[tokio::test]
    async fn fetch_articles_maps_rows_and_omits_missing_articles() {
        let conn = conn_with_queries(vec![vec![mock_row([
            ("id", 4_i32.into()),
            ("name", "שם".into()),
            ("abstract", Value::String(None)),
            ("content", "גוף".into()),
            ("content_hash", vec![5_u8; 16].into()),
        ])]]);
        let articles = fetch_articles(&conn, &[4]).await.expect("fetch");
        let article = articles.get(&4).expect("row");
        assert_eq!(article.id, 4);
        assert_eq!(article.name, "שם");
        assert_eq!(article.article_abstract, None);
        assert_eq!(article.content.as_deref(), Some("גוף"));
        assert_eq!(article.content_hash, vec![5_u8; 16]);

        let conn = conn_with_queries(vec![vec![]]);
        assert!(fetch_articles(&conn, &[4]).await.expect("fetch").is_empty());
    }

    #[tokio::test]
    async fn sweep_and_indexed_hashes_parse_binary_hashes() {
        let hash: Vec<u8> = (0..16).collect();
        let conn = conn_with_queries(vec![vec![mock_row([
            ("id", 2_i32.into()),
            ("content_hash", hash.clone().into()),
        ])]]);
        let rows = sweep_hashes(&conn).await.expect("sweep");
        assert_eq!(rows, vec![(2, <[u8; 16]>::try_from(hash.clone()).unwrap())]);

        // Short blobs degrade to the zero hash instead of failing the sweep.
        let conn = conn_with_queries(vec![vec![mock_row([
            ("article_id", 8_i32.into()),
            ("content_hash", vec![1_u8, 2].into()),
        ])]]);
        let rows = indexed_hashes(&conn).await.expect("indexed");
        assert_eq!(rows, vec![(8, [0_u8; 16])]);
    }

    #[tokio::test]
    async fn load_state_and_change_probe_map_the_singleton_rows() {
        let conn = conn_with_queries(vec![vec![mock_row([
            ("schema_version", SCHEMA_VERSION.into()),
            ("doc_count", 42_i32.into()),
            ("model_epoch", 7_i32.into()),
            ("sync_generation", 3_i64.into()),
            ("model", vec![9_u8, 8].into()),
        ])]]);
        let state = load_state(&conn).await.expect("state").expect("row");
        assert_eq!(state.model_epoch, 7);
        assert_eq!(state.doc_count, 42);
        assert_eq!(state.sync_generation, 3);
        assert_eq!(state.blob, vec![9_u8, 8]);

        let conn = conn_with_queries(vec![vec![]]);
        assert!(load_state(&conn).await.expect("state").is_none());

        let conn = conn_with_queries(vec![vec![mock_row([
            ("model_epoch", 3_i32.into()),
            ("sync_generation", 42_i64.into()),
        ])]]);
        assert_eq!(change_probe(&conn).await.expect("probe"), Some((3, 42)));

        let conn = conn_with_queries(vec![vec![]]);
        assert_eq!(change_probe(&conn).await.expect("probe"), None);
    }

    #[tokio::test]
    async fn load_docs_maps_stored_rows() {
        let conn = conn_with_queries(vec![vec![mock_row([
            ("article_id", 6_i32.into()),
            ("model_epoch", 7_i32.into()),
            ("plain_len", 120_i32.into()),
            ("vector", vec![0_u8, 0, 0, 0].into()),
            ("terms", vec![1_u8].into()),
        ])]]);
        let docs = load_docs(&conn).await.expect("docs");
        assert_eq!(docs.len(), 1);
        assert_eq!(docs[0].article_id, 6);
        assert_eq!(docs[0].model_epoch, 7);
        assert_eq!(docs[0].plain_len, 120);
        assert_eq!(docs[0].vector, vec![0_u8, 0, 0, 0]);
    }

    #[tokio::test]
    async fn save_upsert_and_delete_execute_writes() {
        let conn = conn_with_execs(3);
        save_state(&conn, 4, 2, vec![1_u8])
            .await
            .expect("save_state");
        upsert_doc(&conn, 5, 2, 11, vec![1_u8], vec![2_u8], None)
            .await
            .expect("upsert_doc");
        delete_docs(&conn, &[5]).await.expect("delete_docs");
    }

    #[tokio::test]
    async fn try_lock_and_release_cover_the_advisory_lock() {
        let conn = conn_with_queries(vec![vec![mock_row([("acquired", 1_i64.into())])]]);
        assert!(try_lock(&conn).await.expect("lock"));

        let conn = conn_with_queries(vec![vec![mock_row([("acquired", 0_i64.into())])]]);
        assert!(!try_lock(&conn).await.expect("lock miss"));

        // A NULL/absent lock result means "not held", not an error.
        let conn = conn_with_queries(vec![vec![]]);
        assert!(!try_lock(&conn).await.expect("empty lock result"));

        let conn = conn_with_execs(1);
        release_lock(&conn).await.expect("release");
    }

    #[tokio::test]
    async fn fetch_hit_rows_short_circuits_on_empty_and_maps_rows() {
        let conn = conn_with_queries(vec![]);
        assert!(fetch_hit_rows(&conn, &[]).await.expect("empty").is_empty());

        let conn = conn_with_queries(vec![vec![mock_row([
            ("id", 12_i32.into()),
            ("perek_id", 3_i16.into()),
            ("author_id", 4_i16.into()),
            ("author_name", "רש\"י".into()),
            ("name", "מאמר".into()),
            ("abstract", Value::String(None)),
            ("content", Value::String(None)),
            ("sefer_name", "בראשית".into()),
            ("additional_letter", Value::String(None)),
            ("perek_in_context", Value::Int(None)),
        ])]]);
        let rows = fetch_hit_rows(&conn, &[12, 13]).await.expect("rows");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, 12);
        assert_eq!(rows[0].perek_id, 3);
        assert_eq!(rows[0].author_name.as_deref(), Some("רש\"י"));
        assert_eq!(rows[0].sefer_name.as_deref(), Some("בראשית"));
    }

    fn batch_doc(id: i32, vector: Vec<u8>, terms: Vec<u8>) -> super::super::PreparedDoc {
        super::super::PreparedDoc {
            article_id: id,
            plain_len: id.max(1),
            vector,
            terms,
        }
    }

    #[test]
    fn full_document_batches_bound_rows_bytes_and_preserve_input_order() {
        assert!(document_batches(Vec::new()).is_empty());
        let batches = document_batches(
            (1..=130)
                .map(|id| batch_doc(id, vec![0, 255], vec![]))
                .collect(),
        );
        assert_eq!(
            batches.iter().map(Vec::len).collect::<Vec<_>>(),
            [64, 64, 2]
        );
        assert_eq!(
            batches
                .into_iter()
                .flatten()
                .map(|d| d.article_id)
                .collect::<Vec<_>>(),
            (1..=130).collect::<Vec<_>>()
        );
        let batches = document_batches(
            (1..=5)
                .map(|id| batch_doc(id, vec![0; 60_000], vec![255; 60_000]))
                .collect(),
        );
        assert_eq!(batches.iter().map(Vec::len).collect::<Vec<_>>(), [2, 2, 1]);
        for batch in batches {
            let payload: usize = batch
                .iter()
                .map(|d| d.vector.len() + d.terms.len() + 12 + 5 * 16)
                .sum();
            let statement = document_batch_statement(9, batch);
            assert!(statement.sql.len() + payload + 128 <= DOCUMENT_BATCH_BYTES);
        }
        let batches = document_batches(vec![
            batch_doc(1, vec![], vec![]),
            batch_doc(2, vec![0; DOCUMENT_BATCH_BYTES], vec![255]),
            batch_doc(3, vec![128], vec![]),
        ]);
        assert_eq!(batches.iter().map(Vec::len).collect::<Vec<_>>(), [1, 1, 1]);
        assert_eq!(batches[1][0].vector.len(), DOCUMENT_BATCH_BYTES);
    }

    #[test]
    fn full_document_batch_binds_binary_data_and_orders_the_outer_select() {
        let statement = document_batch_statement(
            7,
            vec![
                batch_doc(9, vec![0, 255, 128], vec![]),
                batch_doc(2, vec![], vec![255, 0]),
            ],
        );
        assert!(statement.sql.ends_with("ORDER BY prepared.ordinal"));
        assert!(statement.sql.contains("a.content_hash"));
        assert!(statement.sql.contains("a.perek_id BETWEEN 1 AND 929"));
        assert_eq!(
            statement.values.unwrap().0,
            vec![
                7.into(),
                9.into(),
                vec![0_u8, 255, 128].into(),
                Vec::<u8>::new().into(),
                9.into(),
                7.into(),
                2.into(),
                Vec::<u8>::new().into(),
                vec![255_u8, 0].into(),
                2.into()
            ]
        );
    }

    #[tokio::test]
    async fn full_document_empty_and_oversized_scalar_paths_keep_the_contract() {
        let conn = conn_with_execs(0);
        upsert_docs(&conn, 0, vec![]).await.unwrap();
        assert!(conn.into_transaction_log().is_empty());
        let conn = conn_with_execs(1);
        upsert_docs(
            &conn,
            0,
            vec![batch_doc(8, vec![0; DOCUMENT_BATCH_BYTES], vec![255])],
        )
        .await
        .unwrap();
        let log = conn.into_transaction_log();
        assert_eq!(log.len(), 1);
        assert!(format!("{log:?}").contains("WHERE a.id = ?"));
    }
}
