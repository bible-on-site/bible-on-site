use crate::{
    common::{
        error_handling::{INTERNAL_SERVER_ERROR, ServiceError},
        website_revalidate::{Revalidation, WebsiteRevalidator},
    },
    dtos::tanahpedia_entry_revision::SubmitEntryRevisionInput,
    providers::Database,
    services::{
        reading_metrics_service::is_missing_metrics_schema,
        tanahpedia_aliases_service::{
            PEDIA_NAME_MAX_LEN, normalize_pedia_name, reserved_category_label_for,
        },
    },
};
use entities::tanahpedia::{entry, entry_revision};
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DatabaseBackend, EntityTrait, FromQueryResult, IntoActiveModel,
    QueryFilter, QueryOrder, QuerySelect, Statement, TransactionTrait,
};

const REVISION_STATUS_PENDING: &str = "PENDING";
const REVISION_STATUS_APPLIED: &str = "APPLIED";

/// Topological APPLIED-head lookup shared with the admin writer: an APPLIED
/// row is superseded when another APPLIED row names it as `base_revision_id`.
/// Timestamp/id ordering is only the deterministic fallback for a corrupt or
/// branching graph with several unreferenced tips — it must never make a
/// displaced row win merely because timestamps share a second and UUIDs are
/// random.
const APPLIED_HEAD_SQL: &str = concat!(
    "SELECT id, entry_id, proposed_unique_name, proposed_title, proposed_content, source, notes, ",
    "status, base_revision_id, created_at, updated_at ",
    "FROM tanahpedia_entry_revision ",
    "WHERE entry_id = ? AND status = 'APPLIED' ",
    "AND NOT EXISTS (",
    "SELECT 1 FROM tanahpedia_entry_revision c ",
    "WHERE c.entry_id = ? AND c.status = 'APPLIED' ",
    "AND c.base_revision_id = tanahpedia_entry_revision.id",
    ") ",
    "ORDER BY created_at DESC, id DESC LIMIT 1"
);

/// Result of a committed apply: the audit row plus the post-commit public-cache
/// invalidation outcome. Revalidation is intentionally outside the write
/// transaction — its failure never makes a committed write look uncommitted.
#[derive(Clone, Debug)]
pub struct ApplyRevisionOutcome {
    pub revision: entry_revision::Model,
    pub revalidation: Revalidation,
}

fn db_error(db_err: sea_orm::DbErr) -> ServiceError {
    ServiceError::internal_server_error(INTERNAL_SERVER_ERROR, Some(db_err))
}

fn is_entry_name_key(message: &str) -> bool {
    // SQLx reports the MySQL key in the message, after the duplicate value.
    message.ends_with("'tanahpedia_entry.uk_entry_unique_name'")
        || message.ends_with("'uk_entry_unique_name'")
}

fn entry_write_error(err: sea_orm::DbErr) -> ServiceError {
    // Let MySQL arbitrate concurrent claims using the column's collation.
    if let Some(sea_orm::SqlErr::UniqueConstraintViolation(message)) = err.sql_err()
        && is_entry_name_key(&message)
    {
        return ServiceError::bad_request("proposedUniqueName is already in use");
    }
    db_error(err)
}

/// Normalizes an optional, possibly-blank string into `Some(trimmed)` or `None`.
fn normalize(value: Option<String>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// Validates the normalized stored form of an entry address before any write.
/// The public router resolves decoded/NFC path segments and category routes
/// win over entries, so a name failing these checks would be unreachable.
fn validate_proposed_unique_name(name: &str) -> Result<(), ServiceError> {
    if name.is_empty() {
        return Err(ServiceError::bad_request(
            "proposedUniqueName must not be empty",
        ));
    }
    if name.contains('/') {
        return Err(ServiceError::bad_request(
            "proposedUniqueName must not contain '/'",
        ));
    }
    if name.chars().count() > PEDIA_NAME_MAX_LEN {
        return Err(ServiceError::bad_request(&format!(
            "proposedUniqueName is too long ({PEDIA_NAME_MAX_LEN} characters maximum)"
        )));
    }
    if let Some(category_label) = reserved_category_label_for(name) {
        return Err(ServiceError::bad_request(&format!(
            "proposedUniqueName \"{name}\" is reserved for the category route \"{category_label}\""
        )));
    }
    Ok(())
}

// The write shape intentionally mirrors web/admin/src/server/reading-metrics.ts.
// SeaORM entities are not used here because `computed_at` must advance on every
// overwrite without making the upsert depend on a client-generated timestamp.
const ENTRY_METRIC_UPSERT_SQL: &str = concat!(
    "INSERT INTO tanahpedia_entry_metric ",
    "(entry_id, word_count, estimated_seconds, words_per_minute, calc_version, source_hash) ",
    "VALUES (?, ?, ?, ?, ?, ?) ",
    "ON DUPLICATE KEY UPDATE ",
    "word_count = VALUES(word_count), ",
    "estimated_seconds = VALUES(estimated_seconds), ",
    "words_per_minute = VALUES(words_per_minute), ",
    "calc_version = VALUES(calc_version), ",
    "source_hash = VALUES(source_hash), ",
    "computed_at = CURRENT_TIMESTAMP"
);
const ENTRY_METRIC_BLOCKS_DELETE_SQL: &str =
    "DELETE FROM tanahpedia_entry_metric_block WHERE entry_id = ?";
const ENTRY_METRIC_BLOCK_INSERT_SQL: &str = concat!(
    "INSERT INTO tanahpedia_entry_metric_block ",
    "(entry_id, block_idx, word_count, cumulative_words, calc_version) ",
    "VALUES (?, ?, ?, ?, ?)"
);

fn integer_overflow(err: std::num::TryFromIntError) -> ServiceError {
    ServiceError::internal_server_error(INTERNAL_SERVER_ERROR, Some(err))
}

/// Recomputes the HTML body being written and replaces its whole metric plus
/// ordered progress blocks. The caller must run this inside the entry-write
/// transaction: a partially replaced metric would be corrupt, so any failure
/// after the upsert aborts the content write instead of committing it.
///
/// A null body is only passed for a brand-new entry, where null is verified
/// empty rather than unknown legacy content. It therefore writes the canonical
/// empty metric (zero words and no blocks). Existing-entry metadata-only
/// revisions do not call this function and do not fabricate metrics for a body
/// this transaction did not overwrite.
///
/// Databases that predate the reading-metrics migration skip the whole write
/// so revision ingestion can roll out before the schema upgrade. Once the
/// metric upsert succeeds, missing/corrupt block storage is not downgraded —
/// a metric without its positional blocks would lie to consumers.
async fn recompute_entry_metrics(
    conn: &impl ConnectionTrait,
    entry_id: &str,
    content_html: Option<&str>,
) -> Result<(), ServiceError> {
    let html = content_html.unwrap_or("");
    let counted = reading_metrics::count_html_blocks(html);
    let word_count = u32::try_from(counted.word_count).map_err(integer_overflow)?;
    let estimated_seconds = u32::try_from(reading_metrics::estimate_reading_seconds(
        counted.word_count,
    ))
    .map_err(integer_overflow)?;
    let words_per_minute =
        u16::try_from(reading_metrics::READING_WORDS_PER_MINUTE).map_err(integer_overflow)?;
    let calc_version =
        u16::try_from(reading_metrics::READING_METRICS_CALC_VERSION).map_err(integer_overflow)?;
    let source_hash =
        reading_metrics::metric_source_hash(&reading_metrics::html_to_plain_text(html));

    let upsert = conn
        .execute_raw(Statement::from_sql_and_values(
            DatabaseBackend::MySql,
            ENTRY_METRIC_UPSERT_SQL,
            [
                entry_id.into(),
                word_count.into(),
                estimated_seconds.into(),
                words_per_minute.into(),
                calc_version.into(),
                source_hash.into(),
            ],
        ))
        .await;
    if let Err(err) = upsert {
        if is_missing_metrics_schema(&err) {
            tracing::warn!(
                %entry_id,
                "Skipping tanahpedia entry metric write because the metrics schema is absent"
            );
            return Ok(());
        }
        return Err(db_error(err));
    }

    conn.execute_raw(Statement::from_sql_and_values(
        DatabaseBackend::MySql,
        ENTRY_METRIC_BLOCKS_DELETE_SQL,
        [entry_id.into()],
    ))
    .await
    .map_err(db_error)?;

    let mut cumulative_word_count = 0u32;
    for (index, count) in counted.blocks.iter().enumerate() {
        let block_index = u16::try_from(index).map_err(integer_overflow)?;
        let block_word_count = u16::try_from(*count).map_err(integer_overflow)?;
        cumulative_word_count = cumulative_word_count
            .checked_add(u32::from(block_word_count))
            .ok_or_else(|| {
                ServiceError::internal_server_error(
                    INTERNAL_SERVER_ERROR,
                    Some("tanahpedia entry cumulative word count overflow"),
                )
            })?;
        conn.execute_raw(Statement::from_sql_and_values(
            DatabaseBackend::MySql,
            ENTRY_METRIC_BLOCK_INSERT_SQL,
            [
                entry_id.into(),
                block_index.into(),
                block_word_count.into(),
                cumulative_word_count.into(),
                calc_version.into(),
            ],
        ))
        .await
        .map_err(db_error)?;
    }
    Ok(())
}

/// Finds the APPLIED head revision of an entry — the row that produced the
/// entry's current content. `None` when the entry has no revision history yet
/// (e.g. seeded or legacy content).
///
/// The head is topological, matching the admin writer: every APPLIED child
/// records the head it displaced in `base_revision_id`, so the row no APPLIED
/// child points at is the current tip. `created_at`/`id` ordering is retained
/// only as the admin's deterministic fallback when corruption or a branch
/// leaves several topological tips.
async fn latest_applied_revision(
    conn: &impl ConnectionTrait,
    entry_id: &str,
) -> Result<Option<entry_revision::Model>, ServiceError> {
    entry_revision::Model::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::MySql,
        APPLIED_HEAD_SQL,
        [entry_id.into(), entry_id.into()],
    ))
    .one(conn)
    .await
    .map_err(|db_err| ServiceError::internal_server_error(INTERNAL_SERVER_ERROR, Some(db_err)))
}

/// Persists a revision proposed by an external AI client for human triage.
///
/// Validation:
/// - `source` is required (non-blank).
/// - at least one of `proposed_unique_name` / `proposed_title` /
///   `proposed_content` must be present.
/// - when `entry_id` is supplied it must reference an existing entry; omit it to
///   propose a brand-new entry.
/// - when `base_revision_id` is supplied it must reference an existing revision
///   of the same entry; it is only meaningful for proposals targeting an
///   existing entry.
///
/// The revision is always stored with status `PENDING`; nothing is applied to
/// `tanahpedia_entry` here — a human reviews it later.
pub async fn create_revision(
    db: &Database,
    input: SubmitEntryRevisionInput,
) -> Result<entry_revision::Model, ServiceError> {
    tracing::info_span!("tanahpedia_revisions_service::create_revision");

    let source = normalize(Some(input.source))
        .ok_or_else(|| ServiceError::bad_request("source is required"))?;
    let proposed_unique_name = normalize(input.proposed_unique_name);
    let proposed_title = normalize(input.proposed_title);
    let proposed_content = normalize(input.proposed_content);
    let notes = normalize(input.notes);
    let entry_id = normalize(input.entry_id);
    let base_revision_id = normalize(input.base_revision_id);

    if proposed_unique_name.is_none() && proposed_title.is_none() && proposed_content.is_none() {
        return Err(ServiceError::bad_request(
            "at least one of proposedUniqueName, proposedTitle or proposedContent is required",
        ));
    }

    // When targeting an existing entry, it must exist.
    if let Some(ref id) = entry_id {
        let existing = entry::Entity::find_by_id(id.clone())
            .one(db.get_connection())
            .await
            .map_err(|db_err| {
                ServiceError::internal_server_error(INTERNAL_SERVER_ERROR, Some(db_err))
            })?;
        if existing.is_none() {
            return Err(ServiceError::bad_request(
                "entryId does not reference an existing entry",
            ));
        }
    }

    // A declared base must reference a real revision of the same entry.
    if let Some(ref base_id) = base_revision_id {
        if entry_id.is_none() {
            return Err(ServiceError::bad_request(
                "baseRevisionId is only meaningful when entryId targets an existing entry",
            ));
        }
        let base = entry_revision::Entity::find_by_id(base_id.clone())
            .one(db.get_connection())
            .await
            .map_err(|db_err| {
                ServiceError::internal_server_error(INTERNAL_SERVER_ERROR, Some(db_err))
            })?;
        match base {
            Some(base) if base.entry_id.as_deref() == entry_id.as_deref() => {}
            Some(_) => {
                return Err(ServiceError::bad_request(
                    "baseRevisionId references a revision of a different entry",
                ));
            }
            None => {
                return Err(ServiceError::bad_request(
                    "baseRevisionId does not reference an existing revision",
                ));
            }
        }
    }

    let now = chrono::Utc::now().naive_utc();
    let model = entry_revision::Model {
        id: uuid::Uuid::new_v4().to_string(),
        entry_id,
        proposed_unique_name,
        proposed_title,
        proposed_content,
        source,
        notes,
        status: REVISION_STATUS_PENDING.to_string(),
        base_revision_id,
        created_at: now,
        updated_at: now,
    };

    entry_revision::Entity::insert(model.clone().into_active_model())
        .exec(db.get_connection())
        .await
        .map_err(|db_err| {
            ServiceError::internal_server_error(INTERNAL_SERVER_ERROR, Some(db_err))
        })?;

    tracing::info!(revision_id = %model.id, source = %model.source, "Stored entry revision");
    Ok(model)
}

/// Lists entry revisions, newest first, optionally filtered by status and/or the
/// targeted entry. Intended for the admin triage view. `limit`/`offset` page the
/// result — the table is append-only, so the listing must stay bounded.
pub async fn find_revisions(
    db: &Database,
    status: Option<String>,
    entry_id: Option<String>,
    limit: u64,
    offset: u64,
) -> Result<Vec<entry_revision::Model>, ServiceError> {
    tracing::info_span!("tanahpedia_revisions_service::find_revisions");

    let mut query = entry_revision::Entity::find();
    if let Some(status) = normalize(status) {
        query = query.filter(entry_revision::Column::Status.eq(status));
    }
    if let Some(entry_id) = normalize(entry_id) {
        query = query.filter(entry_revision::Column::EntryId.eq(entry_id));
    }

    let revisions = query
        .order_by_desc(entry_revision::Column::CreatedAt)
        .order_by_desc(entry_revision::Column::Id)
        .limit(limit)
        .offset(offset)
        .all(db.get_connection())
        .await
        .map_err(|db_err| {
            ServiceError::internal_server_error(INTERNAL_SERVER_ERROR, Some(db_err))
        })?;

    tracing::info!("Found {} entry revisions", revisions.len());
    Ok(revisions)
}

/// Applies a stored revision to the live `tanahpedia_entry`, then marks the
/// revision `APPLIED`. Gated by the same API key that authorizes submission, so
/// an authorized client can apply directly; the revision row is retained as the
/// audit/history record for the change.
///
/// - When the revision targets an existing entry, its present `proposed_*`
///   fields overwrite that entry (absent fields are left untouched).
/// - When the revision has no `entry_id`, a brand-new entry is created — this
///   requires both `proposed_unique_name` and `proposed_title` (the entry's
///   non-null columns) — and the revision is linked to the new entry.
///
/// When the revision declares a `base_revision_id`, applying it while the
/// entry's APPLIED head has moved elsewhere is rejected (optimistic
/// concurrency) instead of silently overwriting a newer change. The applied
/// row keeps that base — or is stamped with the head it displaced — so the
/// history graph records what each change was based on.
///
/// Re-applying an already-`APPLIED` revision is rejected. After commit the
/// current entry route — and the old route when the write renamed it — is
/// invalidated; that delivery outcome is reported without hiding the commit.
pub async fn apply_revision(
    db: &Database,
    revalidator: &WebsiteRevalidator,
    revision_id: String,
) -> Result<ApplyRevisionOutcome, ServiceError> {
    tracing::info_span!("tanahpedia_revisions_service::apply_revision");

    // One transaction + row locks: the entry write and the revision status
    // update commit together, the locked revision row makes the status check
    // atomic, and the locked entry row serializes the head check against
    // concurrent applies on the same entry.
    let transaction = db.get_connection().begin().await.map_err(db_error)?;
    let conn = &transaction;

    let revision = entry_revision::Entity::find_by_id(revision_id.clone())
        .lock_exclusive()
        .one(conn)
        .await
        .map_err(db_error)?
        .ok_or_else(|| ServiceError::not_found("revision not found", Option::<String>::None))?;

    if revision.status == REVISION_STATUS_APPLIED {
        return Err(ServiceError::bad_request(
            "revision has already been applied",
        ));
    }

    // Normalize once and persist the stored canonical form, matching the
    // admin writer. The public router URL-decodes and NFC-normalizes its path
    // segment before lookup; storing the verbatim proposal would otherwise
    // create an entry no route can resolve (or one shadowed by a category).
    let normalized_unique_name = revision
        .proposed_unique_name
        .as_deref()
        .map(normalize_pedia_name);

    let now = chrono::Utc::now().naive_utc();
    let mut head_revision_id: Option<String> = None;
    let mut previous_unique_name: Option<String> = None;

    let (target_entry_id, applied_unique_name) = match revision.entry_id.clone() {
        Some(entry_id) => {
            let existing_entry = entry::Entity::find_by_id(entry_id.clone())
                .lock_exclusive()
                .one(conn)
                .await
                .map_err(|db_err| {
                    ServiceError::internal_server_error(INTERNAL_SERVER_ERROR, Some(db_err))
                })?
                .ok_or_else(|| {
                    ServiceError::not_found(
                        "the entry targeted by this revision no longer exists",
                        Option::<String>::None,
                    )
                })?;
            previous_unique_name = Some(existing_entry.unique_name.clone());
            let applied_unique_name = normalized_unique_name
                .clone()
                .unwrap_or(existing_entry.unique_name);

            let head = latest_applied_revision(conn, &entry_id).await?;
            if let Some(declared_base) = revision.base_revision_id.as_deref()
                && head.as_ref().map(|h| h.id.as_str()) != Some(declared_base)
            {
                return Err(ServiceError::bad_request(
                    "revision base is stale: the entry head has moved since the revision was proposed",
                ));
            }
            head_revision_id = head.map(|h| h.id);

            if let Some(unique_name) = normalized_unique_name.as_deref() {
                validate_proposed_unique_name(unique_name)?;
            }

            let mut update =
                entry::Entity::update_many().filter(entry::Column::Id.eq(entry_id.clone()));
            if let Some(unique_name) = normalized_unique_name.clone() {
                update = update.col_expr(entry::Column::UniqueName, Expr::value(unique_name));
            }
            if let Some(title) = revision.proposed_title.clone() {
                update = update.col_expr(entry::Column::Title, Expr::value(title));
            }
            if let Some(content) = revision.proposed_content.clone() {
                update = update.col_expr(entry::Column::Content, Expr::value(content));
            }
            update = update.col_expr(entry::Column::UpdatedAt, Expr::value(now));
            update.exec(conn).await.map_err(entry_write_error)?;
            if revision.proposed_content.is_some() {
                recompute_entry_metrics(conn, &entry_id, revision.proposed_content.as_deref())
                    .await?;
            }

            (entry_id, applied_unique_name)
        }
        None => {
            let unique_name = normalized_unique_name.clone().ok_or_else(|| {
                ServiceError::bad_request(
                    "applying a new-entry revision requires proposedUniqueName",
                )
            })?;
            let title = revision.proposed_title.clone().ok_or_else(|| {
                ServiceError::bad_request("applying a new-entry revision requires proposedTitle")
            })?;
            validate_proposed_unique_name(&unique_name)?;

            let applied_unique_name = unique_name.clone();
            let new_entry = entry::Model {
                id: uuid::Uuid::new_v4().to_string(),
                unique_name,
                title,
                content: revision.proposed_content.clone(),
                created_at: now,
                updated_at: now,
            };
            let new_id = new_entry.id.clone();
            entry::Entity::insert(new_entry.into_active_model())
                .exec(conn)
                .await
                .map_err(entry_write_error)?;
            recompute_entry_metrics(conn, &new_id, revision.proposed_content.as_deref()).await?;

            (new_id, applied_unique_name)
        }
    };

    let final_base_revision_id = revision.base_revision_id.clone().or(head_revision_id);

    entry_revision::Entity::update_many()
        .col_expr(
            entry_revision::Column::Status,
            Expr::value(REVISION_STATUS_APPLIED.to_string()),
        )
        .col_expr(
            entry_revision::Column::EntryId,
            Expr::value(target_entry_id.clone()),
        )
        .col_expr(
            entry_revision::Column::BaseRevisionId,
            Expr::value(final_base_revision_id.clone()),
        )
        .col_expr(entry_revision::Column::UpdatedAt, Expr::value(now))
        .filter(entry_revision::Column::Id.eq(revision.id.clone()))
        .exec(conn)
        .await
        .map_err(|db_err| {
            ServiceError::internal_server_error(INTERNAL_SERVER_ERROR, Some(db_err))
        })?;

    transaction.commit().await.map_err(db_error)?;

    let mut applied = revision;
    applied.status = REVISION_STATUS_APPLIED.to_string();
    applied.entry_id = Some(target_entry_id);
    applied.base_revision_id = final_base_revision_id;
    applied.updated_at = now;

    let old_unique_name = previous_unique_name
        .as_deref()
        .filter(|previous| *previous != applied_unique_name.as_str());
    let revalidation = revalidator
        .invalidate_pedia_entry(&applied_unique_name, old_unique_name)
        .await;

    tracing::info!(
        revision_id = %applied.id,
        revalidation = revalidation.as_str(),
        "Applied entry revision"
    );
    Ok(ApplyRevisionOutcome {
        revision: applied,
        revalidation,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::common::website_revalidate::serve_revalidation_requests;
    use sea_orm::{DatabaseBackend, MockDatabase, MockExecResult};

    fn skipped_revalidator() -> WebsiteRevalidator {
        WebsiteRevalidator::new(None, None)
    }

    async fn apply_test_revision(
        db: &Database,
        revision_id: &str,
    ) -> Result<entry_revision::Model, ServiceError> {
        let outcome = apply_revision(db, &skipped_revalidator(), revision_id.to_string()).await?;
        assert_eq!(
            outcome.revalidation,
            Revalidation::Skipped,
            "the test revalidator is intentionally unconfigured"
        );
        Ok(outcome.revision)
    }

    fn input_with_title(title: &str) -> SubmitEntryRevisionInput {
        SubmitEntryRevisionInput {
            source: "gpt-4o".to_string(),
            proposed_title: Some(title.to_string()),
            ..Default::default()
        }
    }

    fn entry_model(id: &str) -> entry::Model {
        entry::Model {
            id: id.to_string(),
            unique_name: "avraham".to_string(),
            title: "אברהם".to_string(),
            content: None,
            created_at: chrono::Utc::now().naive_utc(),
            updated_at: chrono::Utc::now().naive_utc(),
        }
    }

    #[tokio::test]
    async fn create_revision_rejects_blank_source() {
        let db =
            Database::from_connection(MockDatabase::new(DatabaseBackend::MySql).into_connection());
        let input = SubmitEntryRevisionInput {
            source: "   ".to_string(),
            proposed_title: Some("x".to_string()),
            ..Default::default()
        };

        let err = create_revision(&db, input).await.unwrap_err();
        assert!(matches!(err, ServiceError::BadRequest(_)));
    }

    #[tokio::test]
    async fn create_revision_rejects_when_no_proposed_fields() {
        let db =
            Database::from_connection(MockDatabase::new(DatabaseBackend::MySql).into_connection());
        let input = SubmitEntryRevisionInput {
            source: "gpt-4o".to_string(),
            proposed_title: Some("  ".to_string()),
            ..Default::default()
        };

        let err = create_revision(&db, input).await.unwrap_err();
        assert!(matches!(err, ServiceError::BadRequest(_)));
    }

    #[tokio::test]
    async fn create_revision_rejects_unknown_entry_id() {
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![]])
            .into_connection();
        let db = Database::from_connection(mock_db);
        let input = SubmitEntryRevisionInput {
            source: "gpt-4o".to_string(),
            entry_id: Some("does-not-exist".to_string()),
            proposed_title: Some("x".to_string()),
            ..Default::default()
        };

        let err = create_revision(&db, input).await.unwrap_err();
        assert!(matches!(err, ServiceError::BadRequest(_)));
    }

    #[tokio::test]
    async fn create_revision_stores_new_entry_proposal() {
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_exec_results([MockExecResult {
                last_insert_id: 0,
                rows_affected: 1,
            }])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let revision = create_revision(&db, input_with_title("ערך חדש"))
            .await
            .expect("revision should be created");

        assert_eq!(revision.source, "gpt-4o");
        assert_eq!(revision.status, "PENDING");
        assert_eq!(revision.proposed_title.as_deref(), Some("ערך חדש"));
        assert!(revision.entry_id.is_none());
        assert!(!revision.id.is_empty());
    }

    #[tokio::test]
    async fn create_revision_stores_revision_for_existing_entry() {
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_exec_results([MockExecResult {
                last_insert_id: 0,
                rows_affected: 1,
            }])
            .into_connection();
        let db = Database::from_connection(mock_db);
        let input = SubmitEntryRevisionInput {
            source: "claude".to_string(),
            entry_id: Some("entry-1".to_string()),
            proposed_content: Some("<p>טקסט</p>".to_string()),
            ..Default::default()
        };

        let revision = create_revision(&db, input)
            .await
            .expect("revision should be created");

        assert_eq!(revision.entry_id.as_deref(), Some("entry-1"));
        assert_eq!(revision.proposed_content.as_deref(), Some("<p>טקסט</p>"));
    }

    #[tokio::test]
    async fn create_revision_surfaces_db_errors() {
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_exec_errors([sea_orm::DbErr::Custom("insert failed".to_string())])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let err = create_revision(&db, input_with_title("x"))
            .await
            .unwrap_err();
        assert!(matches!(err, ServiceError::InternalServerError(_)));
    }

    #[tokio::test]
    async fn find_revisions_returns_rows() {
        let row = entry_revision::Model {
            id: "rev-1".to_string(),
            entry_id: None,
            proposed_unique_name: None,
            proposed_title: Some("t".to_string()),
            proposed_content: None,
            source: "gpt-4o".to_string(),
            notes: None,
            status: "PENDING".to_string(),
            base_revision_id: None,
            created_at: chrono::Utc::now().naive_utc(),
            updated_at: chrono::Utc::now().naive_utc(),
        };
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                row,
            ]])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let revisions = find_revisions(&db, Some("PENDING".to_string()), None, 50, 0)
            .await
            .expect("should query");
        assert_eq!(revisions.len(), 1);
        assert_eq!(revisions[0].id, "rev-1");
    }

    #[tokio::test]
    async fn find_revisions_bounds_the_query() {
        let conn = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![]])
            .into_connection();
        let db = Database::from_connection(conn.clone());

        find_revisions(&db, None, None, 50, 100)
            .await
            .expect("should query");

        let log = conn.into_transaction_log();
        let sql = format!("{:?}", log[0]);
        assert!(
            sql.contains("LIMIT") && sql.contains("OFFSET"),
            "the append-only history listing must stay bounded: {sql}"
        );
    }

    #[tokio::test]
    async fn find_revisions_surfaces_db_errors() {
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_errors([sea_orm::DbErr::Custom("boom".to_string())])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let err = find_revisions(&db, None, None, 50, 0).await.unwrap_err();
        assert!(matches!(err, ServiceError::InternalServerError(_)));
    }

    fn timestamp(value: &str) -> chrono::NaiveDateTime {
        chrono::NaiveDateTime::parse_from_str(value, "%Y-%m-%d %H:%M:%S").unwrap()
    }

    fn revision_model(entry_id: Option<&str>, status: &str) -> entry_revision::Model {
        entry_revision::Model {
            id: "rev-1".to_string(),
            entry_id: entry_id.map(|s| s.to_string()),
            proposed_unique_name: Some("avraham".to_string()),
            proposed_title: Some("אברהם".to_string()),
            proposed_content: Some("<p>תוכן</p>".to_string()),
            source: "gpt-4o".to_string(),
            notes: None,
            status: status.to_string(),
            base_revision_id: None,
            created_at: chrono::Utc::now().naive_utc(),
            updated_at: chrono::Utc::now().naive_utc(),
        }
    }

    #[tokio::test]
    async fn apply_revision_rejects_unknown_revision() {
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![]])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let err = apply_test_revision(&db, "missing").await.unwrap_err();
        assert!(matches!(err, ServiceError::NotFound(_)));
    }

    #[tokio::test]
    async fn apply_revision_rejects_already_applied() {
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision_model(Some("entry-1"), "APPLIED"),
            ]])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let err = apply_test_revision(&db, "rev-1").await.unwrap_err();
        assert!(matches!(err, ServiceError::BadRequest(_)));
    }

    #[tokio::test]
    async fn apply_revision_new_entry_requires_unique_name() {
        let mut revision = revision_model(None, "PENDING");
        revision.proposed_unique_name = None;
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision,
            ]])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let err = apply_test_revision(&db, "rev-1").await.unwrap_err();
        assert!(matches!(err, ServiceError::BadRequest(_)));
    }

    #[test]
    fn matches_the_reported_name_key_only() {
        assert!(is_entry_name_key(
            "Duplicate entry 'avraham' for key 'uk_entry_unique_name'"
        ));
        assert!(!is_entry_name_key(
            "Duplicate entry 'uk_entry_unique_name' for key 'tanahpedia_entry.PRIMARY'"
        ));
    }

    #[tokio::test]
    #[ignore = "requires the explicitly named disposable MySQL fixture"]
    async fn mysql_revision_name_collisions() {
        use crate::common::auth::ApiAuth;
        use crate::services::article_search::ArticleSearchIndex;
        use crate::startup::schema_builder::build_schema;
        use async_graphql::{Request, Value};
        use sea_orm::{
            SqlxMySqlConnector,
            sqlx::mysql::{MySqlConnectOptions, MySqlPoolOptions},
        };

        let url = std::env::var("ARTICLE_SEARCH_LOCK_TEST_DB_URL").expect("isolated fixture URL");
        let options: MySqlConnectOptions = url.parse().unwrap();
        assert_eq!(options.get_database(), Some("article_search_lock_test"));
        let pool = MySqlPoolOptions::new()
            .max_connections(1)
            .connect_with(options)
            .await
            .unwrap();
        let db = Database::from_connection(SqlxMySqlConnector::from_sqlx_mysql_pool(pool));
        let conn = db.get_connection();

        // Use the real MySQL key and collation. MockDatabase cannot produce a
        // driver constraint error or catch a case-only collision.
        for statement in [
            "CREATE TEMPORARY TABLE tanahpedia_entry (
                id CHAR(36) PRIMARY KEY, unique_name VARCHAR(255) NOT NULL,
                title VARCHAR(255) NOT NULL, content MEDIUMTEXT,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uk_entry_unique_name (unique_name)
            ) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
            "CREATE TEMPORARY TABLE tanahpedia_entry_revision (
                id CHAR(36) PRIMARY KEY, entry_id CHAR(36), proposed_unique_name VARCHAR(255),
                proposed_title VARCHAR(255), proposed_content MEDIUMTEXT, source VARCHAR(255),
                notes TEXT, status VARCHAR(20), base_revision_id CHAR(36),
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )",
            "INSERT INTO tanahpedia_entry (id, unique_name, title)
             VALUES ('owner', 'avraham', 'Avraham'), ('target', 'yitzhak', 'Yitzhak')",
            "INSERT INTO tanahpedia_entry_revision
                (id, entry_id, proposed_unique_name, proposed_title, source, status)
             VALUES ('create', NULL, 'avraham', 'New', 'test', 'PENDING'),
                    ('rename', 'target', 'Avraham', 'Changed', 'test', 'PENDING')",
        ] {
            conn.execute_unprepared(statement).await.unwrap();
        }

        let schema = build_schema(&db, &ArticleSearchIndex::new(db.clone()));
        let entries = entry::Entity::find().order_by_asc(entry::Column::Id);
        let before = entries.clone().all(conn).await.unwrap();
        let pending = find_revisions(&db, None, None, 10, 0).await.unwrap();
        for id in ["create", "rename"] {
            let request = Request::new(format!(
                r#"mutation {{ applyEntryRevision(id: "{id}") {{ status }} }}"#
            ))
            .data(ApiAuth::with_revision_api_key(
                Some("test".into()),
                Some("test".into()),
            ));
            let response = schema.execute(request).await;
            assert_eq!(response.errors.len(), 1, "{id}: {:?}", response.errors);
            let error = &response.errors[0];
            let extensions = error.extensions.as_ref().unwrap();
            assert_eq!(
                extensions.get("code"),
                Some(&Value::from("BAD_REQUEST")),
                "{id}"
            );
            assert_eq!(extensions.get("statusCode"), Some(&Value::from(400)));
            assert_eq!(error.message, "proposedUniqueName is already in use");
            assert_eq!(entries.clone().all(conn).await.unwrap(), before);
            assert_eq!(
                find_revisions(&db, None, None, 10, 0).await.unwrap(),
                pending
            );
        }

        // A duplicate generated ID is a server fault, even though MySQL
        // reports the same error number as a name collision.
        let duplicate_id = conn
            .execute_unprepared(
                "INSERT INTO tanahpedia_entry (id, unique_name, title)
                 VALUES ('owner', 'another-name', 'Other')",
            )
            .await
            .unwrap_err();
        assert!(matches!(
            entry_write_error(duplicate_id),
            ServiceError::InternalServerError(_)
        ));
    }

    #[tokio::test]
    async fn apply_revision_creates_new_entry() {
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision_model(None, "PENDING"),
            ]])
            .append_exec_results([
                exec_result(), // entry write
                exec_result(), // metric upsert
                exec_result(), // block replacement delete
                exec_result(), // one content block
                exec_result(), // revision status update
            ])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let applied = apply_test_revision(&db, "rev-1")
            .await
            .expect("revision should apply");

        assert_eq!(applied.status, "APPLIED");
        assert!(applied.entry_id.is_some());
        assert!(!applied.entry_id.unwrap().is_empty());
    }

    #[tokio::test]
    async fn apply_revision_normalizes_percent_encoded_new_entry_name_before_insert() {
        let mut revision = revision_model(None, "PENDING");
        revision.proposed_unique_name = Some("%D7%90%D7%91%D7%A8%D7%94%D7%9D".to_string());
        revision.proposed_content = None;
        let conn = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision,
            ]])
            .append_exec_results([
                exec_result(), // entry insert
                exec_result(), // metric upsert
                exec_result(), // block replacement delete
                exec_result(), // revision status update
            ])
            .into_connection();
        let db = Database::from_connection(conn.clone());

        apply_test_revision(&db, "rev-1")
            .await
            .expect("encoded new-entry name should normalize and apply");

        let statements = statement_log(conn);
        let insert = statements
            .iter()
            .find(|statement| statement.contains("INSERT INTO `tanahpedia_entry`"))
            .unwrap_or_else(|| panic!("missing entry insert: {statements:#?}"));
        assert!(
            insert.contains("'אברהם'"),
            "the canonical decoded form must be persisted: {insert}"
        );
        assert!(
            !insert.contains("%D7%90"),
            "the verbatim percent-encoded proposal must not be persisted: {insert}"
        );
    }

    #[tokio::test]
    async fn apply_revision_rejects_invalid_normalized_new_entry_name_before_insert() {
        let mut revision = revision_model(None, "PENDING");
        revision.proposed_unique_name = Some("בעלי-חיים".to_string());
        let conn = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision,
            ]])
            .into_connection();
        let db = Database::from_connection(conn.clone());

        let err = apply_test_revision(&db, "rev-1").await.unwrap_err();

        assert!(matches!(err, ServiceError::BadRequest(_)));
        assert!(
            err.to_string().contains("reserved for the category route"),
            "{err}"
        );
        let statements = statement_log(conn);
        assert!(
            !statements
                .iter()
                .any(|statement| statement.contains("INSERT INTO `tanahpedia_entry`")),
            "a reserved name must be rejected before the entry write: {statements:#?}"
        );
    }

    #[tokio::test]
    async fn apply_revision_rejects_invalid_normalized_rename_before_write() {
        let cases = [
            ("   ".to_string(), "proposedUniqueName must not be empty"),
            (
                "bad/name".to_string(),
                "proposedUniqueName must not contain '/'",
            ),
            (
                "bad%2Fname".to_string(),
                "proposedUniqueName must not contain '/'",
            ),
            (
                "א".repeat(256),
                "proposedUniqueName is too long (255 characters maximum)",
            ),
            (
                "%D7%91%D7%A2%D7%9C%D7%99-%D7%97%D7%99%D7%99%D7%9D".to_string(),
                "reserved for the category route",
            ),
        ];
        for (raw_name, expected_error) in cases {
            let mut revision = revision_model(Some("entry-1"), "PENDING");
            revision.proposed_unique_name = Some(raw_name);
            let conn = MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([
                    vec![revision],
                ])
                .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                    "entry-1",
                )]])
                .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([
                    vec![],
                ])
                .into_connection();
            let db = Database::from_connection(conn.clone());

            let err = apply_test_revision(&db, "rev-1").await.unwrap_err();

            assert!(matches!(err, ServiceError::BadRequest(_)));
            assert!(
                err.to_string().contains(expected_error),
                "expected {expected_error:?}, got {err}"
            );
            let statements = statement_log(conn);
            assert!(
                !statements
                    .iter()
                    .any(|statement| statement.contains("UPDATE `tanahpedia_entry`")),
                "an invalid name must be rejected before the entry write: {statements:#?}"
            );
        }
    }

    #[tokio::test]
    async fn apply_revision_updates_existing_entry() {
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision_model(Some("entry-1"), "PENDING"),
            ]])
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![]])
            .append_exec_results([
                exec_result(), // entry write
                exec_result(), // metric upsert
                exec_result(), // block replacement delete
                exec_result(), // one content block
                exec_result(), // revision status update
            ])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let applied = apply_test_revision(&db, "rev-1")
            .await
            .expect("revision should apply");

        assert_eq!(applied.status, "APPLIED");
        assert_eq!(applied.entry_id.as_deref(), Some("entry-1"));
        assert_eq!(applied.base_revision_id, None);
    }

    #[tokio::test]
    async fn apply_revision_stamps_current_head_as_base() {
        let mut head = revision_model(Some("entry-1"), "APPLIED");
        head.id = "rev-head".to_string();
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision_model(Some("entry-1"), "PENDING"),
            ]])
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                head,
            ]])
            .append_exec_results([
                exec_result(), // entry write
                exec_result(), // metric upsert
                exec_result(), // block replacement delete
                exec_result(), // one content block
                exec_result(), // revision status update
            ])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let applied = apply_test_revision(&db, "rev-1")
            .await
            .expect("revision should apply");

        assert_eq!(applied.base_revision_id.as_deref(), Some("rev-head"));
    }

    /// MockDatabase cannot execute the SQL anti-exists filter, so this test
    /// pins the lookup's topology/fallback shape while also proving the apply
    /// path stamps whichever head that lookup returns. The real-driver
    /// regression below feeds the same inverted timestamp/UUID order to MySQL.
    #[tokio::test]
    async fn apply_revision_head_query_is_topological_before_timestamp_uuid_fallback() {
        let displaced_id = "ffffffff-ffff-ffff-ffff-ffffffffffff";
        let tip_id = "00000000-0000-0000-0000-000000000001";
        let mut head = revision_model(Some("entry-1"), "APPLIED");
        head.id = tip_id.to_string();
        head.base_revision_id = Some(displaced_id.to_string());
        head.created_at = timestamp("2030-01-01 10:00:00");
        head.updated_at = head.created_at;
        let conn = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision_model(Some("entry-1"), "PENDING"),
            ]])
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                head,
            ]])
            .append_exec_results([
                exec_result(), // entry write
                exec_result(), // metric upsert
                exec_result(), // block replacement delete
                exec_result(), // one content block
                exec_result(), // revision status update
            ])
            .into_connection();
        let db = Database::from_connection(conn.clone());

        let applied = apply_test_revision(&db, "rev-1")
            .await
            .expect("revision should apply");

        assert_eq!(applied.base_revision_id.as_deref(), Some(tip_id));
        let statements = statement_log(conn);
        let head_query = statements
            .iter()
            .find(|statement| statement.contains("NOT EXISTS"))
            .unwrap_or_else(|| panic!("missing topological head query: {statements:#?}"));
        assert!(
            head_query.contains("c.base_revision_id = tanahpedia_entry_revision.id"),
            "the topology filter must disqualify rows an APPLIED child points at: {head_query}"
        );
        assert!(
            head_query.contains("ORDER BY created_at DESC, id DESC LIMIT 1"),
            "the deterministic fallback must match the admin writer: {head_query}"
        );
    }

    #[tokio::test]
    async fn apply_revision_accepts_matching_declared_base() {
        let mut head = revision_model(Some("entry-1"), "APPLIED");
        head.id = "rev-head".to_string();
        let mut proposal = revision_model(Some("entry-1"), "PENDING");
        proposal.base_revision_id = Some("rev-head".to_string());
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                proposal,
            ]])
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                head,
            ]])
            .append_exec_results([
                exec_result(), // entry write
                exec_result(), // metric upsert
                exec_result(), // block replacement delete
                exec_result(), // one content block
                exec_result(), // revision status update
            ])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let applied = apply_test_revision(&db, "rev-1")
            .await
            .expect("revision should apply");

        assert_eq!(applied.base_revision_id.as_deref(), Some("rev-head"));
    }

    #[tokio::test]
    async fn apply_revision_rejects_stale_declared_base() {
        let displaced_id = "ffffffff-ffff-ffff-ffff-ffffffffffff";
        let tip_id = "00000000-0000-0000-0000-000000000001";
        let mut head = revision_model(Some("entry-1"), "APPLIED");
        head.id = tip_id.to_string();
        head.base_revision_id = Some(displaced_id.to_string());
        head.created_at = timestamp("2030-01-01 10:00:00");
        head.updated_at = head.created_at;
        let mut proposal = revision_model(Some("entry-1"), "PENDING");
        proposal.base_revision_id = Some(displaced_id.to_string());
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                proposal,
            ]])
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                head,
            ]])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let err = apply_test_revision(&db, "rev-1").await.unwrap_err();
        assert!(matches!(err, ServiceError::BadRequest(_)));
        assert_eq!(
            err.to_string(),
            "revision base is stale: the entry head has moved since the revision was proposed"
        );
    }

    #[tokio::test]
    async fn create_revision_rejects_base_for_new_entry_proposal() {
        let db =
            Database::from_connection(MockDatabase::new(DatabaseBackend::MySql).into_connection());
        let input = SubmitEntryRevisionInput {
            source: "gpt-4o".to_string(),
            proposed_title: Some("x".to_string()),
            base_revision_id: Some("rev-9".to_string()),
            ..Default::default()
        };

        let err = create_revision(&db, input).await.unwrap_err();
        assert!(matches!(err, ServiceError::BadRequest(_)));
    }

    #[tokio::test]
    async fn create_revision_rejects_unknown_base_revision() {
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![]])
            .into_connection();
        let db = Database::from_connection(mock_db);
        let input = SubmitEntryRevisionInput {
            source: "gpt-4o".to_string(),
            entry_id: Some("entry-1".to_string()),
            proposed_title: Some("x".to_string()),
            base_revision_id: Some("rev-missing".to_string()),
            ..Default::default()
        };

        let err = create_revision(&db, input).await.unwrap_err();
        assert!(matches!(err, ServiceError::BadRequest(_)));
    }

    #[tokio::test]
    async fn create_revision_rejects_base_of_other_entry() {
        let mut base = revision_model(Some("entry-2"), "APPLIED");
        base.id = "rev-base".to_string();
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                base,
            ]])
            .into_connection();
        let db = Database::from_connection(mock_db);
        let input = SubmitEntryRevisionInput {
            source: "gpt-4o".to_string(),
            entry_id: Some("entry-1".to_string()),
            proposed_title: Some("x".to_string()),
            base_revision_id: Some("rev-base".to_string()),
            ..Default::default()
        };

        let err = create_revision(&db, input).await.unwrap_err();
        assert!(matches!(err, ServiceError::BadRequest(_)));
    }

    #[tokio::test]
    async fn create_revision_accepts_declared_base_of_same_entry() {
        let mut base = revision_model(Some("entry-1"), "APPLIED");
        base.id = "rev-base".to_string();
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                base,
            ]])
            .append_exec_results([MockExecResult {
                last_insert_id: 0,
                rows_affected: 1,
            }])
            .into_connection();
        let db = Database::from_connection(mock_db);
        let input = SubmitEntryRevisionInput {
            source: "gpt-4o".to_string(),
            entry_id: Some("entry-1".to_string()),
            proposed_content: Some("<p>טקסט</p>".to_string()),
            base_revision_id: Some("rev-base".to_string()),
            ..Default::default()
        };

        let revision = create_revision(&db, input)
            .await
            .expect("revision should be created");

        assert_eq!(revision.base_revision_id.as_deref(), Some("rev-base"));
    }

    #[tokio::test]
    async fn apply_revision_rejects_when_target_entry_missing() {
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision_model(Some("gone"), "PENDING"),
            ]])
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![]])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let err = apply_test_revision(&db, "rev-1").await.unwrap_err();
        assert!(matches!(err, ServiceError::NotFound(_)));
    }

    #[tokio::test]
    async fn apply_revision_surfaces_db_errors() {
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_errors([sea_orm::DbErr::Custom("boom".to_string())])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let err = apply_test_revision(&db, "rev-1").await.unwrap_err();
        assert!(matches!(err, ServiceError::InternalServerError(_)));
    }

    fn exec_result() -> MockExecResult {
        MockExecResult {
            last_insert_id: 0,
            rows_affected: 1,
        }
    }

    fn statement_log(conn: sea_orm::DatabaseConnection) -> Vec<String> {
        conn.into_transaction_log()
            .iter()
            .flat_map(|transaction| {
                transaction
                    .statements()
                    .iter()
                    .map(ToString::to_string)
                    .collect::<Vec<_>>()
            })
            .collect()
    }

    fn position_containing(statements: &[String], needle: &str) -> usize {
        statements
            .iter()
            .position(|statement| statement.contains(needle))
            .unwrap_or_else(|| panic!("missing statement containing {needle}: {statements:#?}"))
    }

    #[tokio::test]
    async fn apply_revision_recomputes_entry_metrics_and_blocks_in_the_same_transaction() {
        let mut revision = revision_model(Some("entry-1"), "PENDING");
        revision.proposed_content = Some("<p>שלום עולם</p><p>בית־לחם</p>".to_string());
        let conn = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision,
            ]])
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![]])
            .append_exec_results([
                exec_result(), // entry update
                exec_result(), // metric upsert
                exec_result(), // block replacement delete
                exec_result(), // first block
                exec_result(), // second block
                exec_result(), // revision status update
            ])
            .into_connection();
        let db = Database::from_connection(conn.clone());

        apply_test_revision(&db, "rev-1")
            .await
            .expect("revision should apply");

        let statements = statement_log(conn);
        let entry_update = position_containing(&statements, "UPDATE `tanahpedia_entry`");
        let metric_upsert = position_containing(&statements, "INSERT INTO tanahpedia_entry_metric");
        let block_delete =
            position_containing(&statements, "DELETE FROM tanahpedia_entry_metric_block");
        let revision_update =
            position_containing(&statements, "UPDATE `tanahpedia_entry_revision`");
        let commit = position_containing(&statements, "COMMIT");
        assert!(entry_update < metric_upsert, "{statements:#?}");
        assert!(metric_upsert < block_delete, "{statements:#?}");
        assert!(block_delete < revision_update, "{statements:#?}");
        assert!(revision_update < commit, "{statements:#?}");

        assert!(
            statements[metric_upsert].contains(
                "(entry_id, word_count, estimated_seconds, words_per_minute, calc_version, source_hash)"
            ),
            "metric upsert must use the deployed aggregate columns: {}",
            statements[metric_upsert]
        );
        assert!(
            statements[metric_upsert].contains(
                "('entry-1', 3, 1, 220, 2, '2a910090f2fc95fe16547df4497982a53e28f1ce7c44ded9f952f241fb7e54c4')"
            ),
            "metric upsert must carry the counted body values: {}",
            statements[metric_upsert]
        );
        let block_inserts = statements
            .iter()
            .filter(|statement| statement.contains("INSERT INTO tanahpedia_entry_metric_block"))
            .collect::<Vec<_>>();
        assert_eq!(block_inserts.len(), 2, "{statements:#?}");
        assert!(
            block_inserts[0]
                .contains("(entry_id, block_idx, word_count, cumulative_words, calc_version)"),
            "block insert must use the deployed positional columns: {}",
            block_inserts[0]
        );
        assert!(
            block_inserts[0].contains("('entry-1', 0, 2, 2, 2)"),
            "first block: {}",
            block_inserts[0]
        );
        assert!(
            block_inserts[1].contains("('entry-1', 1, 1, 3, 2)"),
            "second block: {}",
            block_inserts[1]
        );
    }

    #[tokio::test]
    async fn apply_revision_new_entry_writes_a_verified_empty_metric() {
        let mut revision = revision_model(None, "PENDING");
        revision.proposed_content = None;
        let conn = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision,
            ]])
            .append_exec_results([
                exec_result(), // entry insert
                exec_result(), // metric upsert
                exec_result(), // block replacement delete
                exec_result(), // revision status update
            ])
            .into_connection();
        let db = Database::from_connection(conn.clone());

        apply_test_revision(&db, "rev-1")
            .await
            .expect("new-entry revision should apply");

        let statements = statement_log(conn);
        let metric_upsert = position_containing(&statements, "INSERT INTO tanahpedia_entry_metric");
        assert!(
            statements[metric_upsert].contains(
                "0, 0, 220, 2, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'"
            ),
            "a null body on a brand-new entry is verified empty, not unknown: {}",
            statements[metric_upsert]
        );
        assert_eq!(
            statements
                .iter()
                .filter(|statement| statement.contains("INSERT INTO tanahpedia_entry_metric_block"))
                .count(),
            0,
            "an empty body has no progress blocks: {statements:#?}"
        );
    }

    #[tokio::test]
    async fn apply_revision_title_only_does_not_fabricate_content_metrics() {
        let mut revision = revision_model(Some("entry-1"), "PENDING");
        revision.proposed_content = None;
        let conn = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision,
            ]])
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![]])
            .append_exec_results([exec_result(), exec_result()])
            .into_connection();
        let db = Database::from_connection(conn.clone());

        apply_test_revision(&db, "rev-1")
            .await
            .expect("title-only revision should apply");

        let statements = statement_log(conn);
        assert!(
            !statements
                .iter()
                .any(|statement| statement.contains("tanahpedia_entry_metric")),
            "a metadata-only apply must not write a metric for untouched content: {statements:#?}"
        );
    }

    #[tokio::test]
    async fn apply_revision_degrades_when_the_metrics_schema_is_not_deployed() {
        let conn = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision_model(Some("entry-1"), "PENDING"),
            ]])
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![]])
            .append_exec_results([exec_result()])
            .append_exec_errors([sea_orm::DbErr::Custom(
                "Query Error: Table 'tanah.tanahpedia_entry_metric' doesn't exist (1146)"
                    .to_string(),
            )])
            .append_exec_results([exec_result()])
            .into_connection();
        let db = Database::from_connection(conn.clone());

        apply_test_revision(&db, "rev-1")
            .await
            .expect("pre-upgrade databases keep accepting content writes");

        let statements = statement_log(conn);
        assert!(
            statements.iter().any(|statement| statement == "COMMIT"),
            "the content write and revision status must still commit: {statements:#?}"
        );
    }

    #[tokio::test]
    async fn apply_revision_rolls_back_a_genuine_metric_upsert_error() {
        let conn = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision_model(Some("entry-1"), "PENDING"),
            ]])
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![]])
            .append_exec_results([exec_result()])
            .append_exec_errors([sea_orm::DbErr::Custom(
                "Query Error: connection lost while writing metric 1146".to_string(),
            )])
            .into_connection();
        let db = Database::from_connection(conn.clone());

        let err = apply_test_revision(&db, "rev-1").await.unwrap_err();
        assert!(matches!(err, ServiceError::InternalServerError(_)));

        let statements = statement_log(conn);
        assert!(
            !statements.iter().any(|statement| statement == "COMMIT"),
            "a numeric-looking genuine failure must not degrade into a skipped metric: {statements:#?}"
        );
    }

    #[tokio::test]
    async fn apply_revision_rolls_back_when_the_block_schema_is_half_missing() {
        let conn = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision_model(Some("entry-1"), "PENDING"),
            ]])
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![]])
            .append_exec_results([exec_result(), exec_result()])
            .append_exec_errors([sea_orm::DbErr::Custom(
                "Query Error: Table 'tanah.tanahpedia_entry_metric_block' doesn't exist (1146)"
                    .to_string(),
            )])
            .into_connection();
        let db = Database::from_connection(conn.clone());

        let err = apply_test_revision(&db, "rev-1").await.unwrap_err();
        assert!(matches!(err, ServiceError::InternalServerError(_)));

        let statements = statement_log(conn);
        assert!(
            !statements.iter().any(|statement| statement == "COMMIT"),
            "a metric without its positional blocks is corrupt and must not commit: {statements:#?}"
        );
    }

    /// Real-driver schema regression: MockDatabase verifies statement order and
    /// parameters, but only MySQL can prove the raw upsert/block SQL matches the
    /// deployed unsigned column names and types.
    #[tokio::test]
    #[ignore = "requires isolated MySQL and ARTICLE_SEARCH_LOCK_TEST_DB_URL; API coverage CI runs it"]
    async fn mysql_apply_revision_writes_entry_metrics() {
        use entities::tanahpedia::{entry_metric, entry_metric_block};
        use sea_orm::SqlxMySqlConnector;
        use sea_orm::sqlx;
        use sea_orm::sqlx::mysql::{MySqlConnectOptions, MySqlPoolOptions};

        let url = std::env::var("ARTICLE_SEARCH_LOCK_TEST_DB_URL").expect("isolated fixture URL");
        let options: MySqlConnectOptions = url.parse().expect("valid fixture URL");
        assert_eq!(options.get_database(), Some("article_search_lock_test"));
        let pool = MySqlPoolOptions::new()
            .max_connections(1)
            .connect_with(options)
            .await
            .expect("isolated MySQL fixture");

        for statement in [
            "DROP TABLE IF EXISTS tanahpedia_entry_metric_block",
            "DROP TABLE IF EXISTS tanahpedia_entry_metric",
            "DROP TABLE IF EXISTS tanahpedia_entry_revision",
            "DROP TABLE IF EXISTS tanahpedia_entry",
            "CREATE TABLE tanahpedia_entry (
                id char(36) NOT NULL,
                unique_name varchar(255) NOT NULL,
                normalized_name varchar(255) GENERATED ALWAYS AS (REPLACE(unique_name, '-', ' ')) VIRTUAL,
                title varchar(255) NOT NULL,
                content mediumtext,
                created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uk_entry_unique_name (unique_name),
                KEY idx_entry_normalized_name (normalized_name)
            ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci",
            "CREATE TABLE tanahpedia_entry_revision (
                id char(36) NOT NULL,
                entry_id char(36) DEFAULT NULL,
                proposed_unique_name varchar(255) DEFAULT NULL,
                proposed_title varchar(255) DEFAULT NULL,
                proposed_content mediumtext,
                source varchar(255) NOT NULL,
                notes text,
                status varchar(20) NOT NULL DEFAULT 'PENDING',
                base_revision_id char(36) DEFAULT NULL,
                created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                KEY idx_entry_revision_entry (entry_id),
                KEY idx_entry_revision_status (status),
                CONSTRAINT fk_entry_revision_entry FOREIGN KEY (entry_id)
                    REFERENCES tanahpedia_entry (id) ON DELETE CASCADE
            ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci",
            "CREATE TABLE tanahpedia_entry_metric (
                entry_id char(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
                word_count mediumint unsigned DEFAULT NULL,
                estimated_seconds mediumint unsigned DEFAULT NULL,
                words_per_minute smallint unsigned NOT NULL,
                calc_version smallint unsigned NOT NULL,
                source_hash char(64) NOT NULL,
                computed_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (entry_id),
                CONSTRAINT fk_entry_metric_entry FOREIGN KEY (entry_id)
                    REFERENCES tanahpedia_entry (id) ON DELETE CASCADE ON UPDATE CASCADE
            ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4",
            "CREATE TABLE tanahpedia_entry_metric_block (
                entry_id char(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
                block_idx smallint unsigned NOT NULL,
                word_count smallint unsigned NOT NULL,
                cumulative_words mediumint unsigned NOT NULL,
                calc_version smallint unsigned NOT NULL,
                PRIMARY KEY (entry_id, block_idx),
                CONSTRAINT fk_entry_metric_block FOREIGN KEY (entry_id)
                    REFERENCES tanahpedia_entry (id) ON DELETE CASCADE ON UPDATE CASCADE
            ) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4",
            "INSERT INTO tanahpedia_entry (
                id, unique_name, title, content, created_at, updated_at
            ) VALUES (
                'mysql-entry', 'avraham', 'אברהם', '<p>old</p>', NOW(), NOW()
            )",
            "INSERT INTO tanahpedia_entry_revision (
                id, entry_id, proposed_unique_name, proposed_title, proposed_content,
                source, notes, status, base_revision_id, created_at, updated_at
            ) VALUES (
                'ffffffff-ffff-ffff-ffff-ffffffffffff', 'mysql-entry', 'avraham', 'אברהם',
                '<p>displaced</p>', 'mysql-test', NULL,
                'APPLIED', NULL, '2030-01-01 10:00:00', '2030-01-01 10:00:00'
            )",
            // Same-second commits make the random UUID tie-breaker choose the
            // displaced row (all-f sorts after all-0 descending). Only the
            // topological filter can identify the real tip.
            "INSERT INTO tanahpedia_entry_revision (
                id, entry_id, proposed_unique_name, proposed_title, proposed_content,
                source, notes, status, base_revision_id, created_at, updated_at
            ) VALUES (
                '00000000-0000-0000-0000-000000000001', 'mysql-entry', 'avraham', 'אברהם',
                '<p>tip</p>', 'mysql-test', NULL,
                'APPLIED', 'ffffffff-ffff-ffff-ffff-ffffffffffff',
                '2030-01-01 10:00:00', '2030-01-01 10:00:00'
            )",
            "INSERT INTO tanahpedia_entry_revision (
                id, entry_id, proposed_unique_name, proposed_title, proposed_content,
                source, notes, status, base_revision_id, created_at, updated_at
            ) VALUES (
                'mysql-stale-revision', 'mysql-entry', 'avraham', 'אברהם',
                '<p>stale overwrite</p>', 'mysql-test', NULL,
                'PENDING', 'ffffffff-ffff-ffff-ffff-ffffffffffff', NOW(), NOW()
            )",
            "INSERT INTO tanahpedia_entry_revision (
                id, entry_id, proposed_unique_name, proposed_title, proposed_content,
                source, notes, status, base_revision_id, created_at, updated_at
            ) VALUES (
                'mysql-revision', 'mysql-entry', 'avraham', 'אברהם',
                '<p>שלום עולם</p><p>בית־לחם</p>', 'mysql-test', NULL,
                'PENDING', '00000000-0000-0000-0000-000000000001', NOW(), NOW()
            )",
        ] {
            sqlx::query(statement)
                .execute(&pool)
                .await
                .expect("revision metric fixture statement");
        }

        let db = Database::from_connection(SqlxMySqlConnector::from_sqlx_mysql_pool(pool.clone()));
        let stale_err = apply_revision(
            &db,
            &skipped_revalidator(),
            "mysql-stale-revision".to_string(),
        )
        .await
        .unwrap_err();
        assert!(matches!(stale_err, ServiceError::BadRequest(_)));
        assert_eq!(
            stale_err.to_string(),
            "revision base is stale: the entry head has moved since the revision was proposed"
        );

        let outcome = apply_revision(&db, &skipped_revalidator(), "mysql-revision".to_string())
            .await
            .expect("real MySQL revision apply");
        assert_eq!(outcome.revalidation, Revalidation::Skipped);
        assert_eq!(outcome.revision.status, REVISION_STATUS_APPLIED);
        assert_eq!(
            outcome.revision.base_revision_id.as_deref(),
            Some("00000000-0000-0000-0000-000000000001"),
            "the topological tip must be stamped even when timestamp/UUID fallback favors its base"
        );

        let metric = entry_metric::Entity::find_by_id("mysql-entry".to_string())
            .one(db.get_connection())
            .await
            .expect("metric read")
            .expect("metric row");
        assert_eq!(metric.word_count, Some(3));
        assert_eq!(metric.estimated_seconds, Some(1));
        assert_eq!(metric.words_per_minute, 220);
        assert_eq!(metric.calc_version, 2);
        assert_eq!(
            metric.source_hash,
            "2a910090f2fc95fe16547df4497982a53e28f1ce7c44ded9f952f241fb7e54c4"
        );

        let blocks = entry_metric_block::Entity::find()
            .order_by_asc(entry_metric_block::Column::BlockIdx)
            .all(db.get_connection())
            .await
            .expect("block read");
        assert_eq!(blocks.len(), 2);
        assert_eq!(blocks[0].block_idx, 0);
        assert_eq!(blocks[0].word_count, 2);
        assert_eq!(blocks[0].cumulative_words, 2);
        assert_eq!(blocks[1].block_idx, 1);
        assert_eq!(blocks[1].word_count, 1);
        assert_eq!(blocks[1].cumulative_words, 3);

        for statement in [
            "DROP TABLE IF EXISTS tanahpedia_entry_metric_block",
            "DROP TABLE IF EXISTS tanahpedia_entry_metric",
            "DROP TABLE IF EXISTS tanahpedia_entry_revision",
            "DROP TABLE IF EXISTS tanahpedia_entry",
        ] {
            sqlx::query(statement)
                .execute(&pool)
                .await
                .expect("revision metric fixture cleanup");
        }
    }

    #[tokio::test]
    async fn apply_revision_revalidates_new_and_old_routes_after_a_rename() {
        let mut revision = revision_model(Some("entry-1"), "PENDING");
        revision.proposed_unique_name = Some("%D7%90%D7%91%D7%A8%D7%94%D7%9D".to_string());
        revision.proposed_content = None;
        let conn = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision,
            ]])
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![]])
            .append_exec_results([exec_result(), exec_result()])
            .into_connection();
        let db = Database::from_connection(conn.clone());
        let (base, rx) = serve_revalidation_requests(&["200 OK"]);
        let revalidator = WebsiteRevalidator::new(Some(base), Some("sekret".to_string()));

        let outcome = apply_revision(&db, &revalidator, "rev-1".to_string())
            .await
            .expect("renaming revision should apply");

        assert_eq!(outcome.revalidation, Revalidation::Applied);
        let request = rx.recv().unwrap();
        assert!(
            request.contains(r#""uniqueName":"אברהם""#),
            "revalidation must use the decoded canonical name: {request}"
        );
        assert!(
            !request.contains("%D7%90"),
            "revalidation must not use the verbatim encoded proposal: {request}"
        );
        assert!(
            request.contains(r#""oldUniqueName":"avraham""#),
            "{request}"
        );
        let statements = statement_log(conn);
        let entry_update = statements
            .iter()
            .find(|statement| statement.contains("UPDATE `tanahpedia_entry`"))
            .unwrap_or_else(|| panic!("missing entry update: {statements:#?}"));
        assert!(
            entry_update.contains("'אברהם'"),
            "the canonical decoded form must be persisted: {entry_update}"
        );
        assert!(
            statements.iter().any(|statement| statement == "COMMIT"),
            "the write must commit before the post-commit invalidation is attempted"
        );
    }

    #[tokio::test]
    async fn apply_revision_omits_old_unique_name_when_the_route_did_not_change() {
        let mut revision = revision_model(Some("entry-1"), "PENDING");
        revision.proposed_content = None;
        let conn = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision,
            ]])
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![]])
            .append_exec_results([exec_result(), exec_result()])
            .into_connection();
        let db = Database::from_connection(conn);
        let (base, rx) = serve_revalidation_requests(&["200 OK"]);
        let revalidator = WebsiteRevalidator::new(Some(base), Some("sekret".to_string()));

        let outcome = apply_revision(&db, &revalidator, "rev-1".to_string())
            .await
            .expect("non-renaming revision should apply");

        assert_eq!(outcome.revalidation, Revalidation::Applied);
        let request = rx.recv().unwrap();
        assert!(request.contains(r#""uniqueName":"avraham""#), "{request}");
        assert!(!request.contains("oldUniqueName"), "{request}");
    }

    #[tokio::test]
    async fn apply_revision_reports_failed_revalidation_without_hiding_the_commit() {
        let mut revision = revision_model(Some("entry-1"), "PENDING");
        revision.proposed_content = None;
        let conn = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![
                revision,
            ]])
            .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                "entry-1",
            )]])
            .append_query_results::<entry_revision::Model, Vec<entry_revision::Model>, _>([vec![]])
            .append_exec_results([exec_result(), exec_result()])
            .into_connection();
        let db = Database::from_connection(conn.clone());
        let (base, rx) = serve_revalidation_requests(&["503 Service Unavailable"]);
        let revalidator = WebsiteRevalidator::new(Some(base), Some("sekret".to_string()));

        let outcome = apply_revision(&db, &revalidator, "rev-1".to_string())
            .await
            .expect("revalidation delivery is post-commit and must not roll back the write");

        assert_eq!(outcome.revision.status, REVISION_STATUS_APPLIED);
        assert_eq!(outcome.revalidation, Revalidation::Failed);
        assert!(
            rx.recv().unwrap().contains(r#""uniqueName":"avraham""#),
            "the failed invalidation attempt still carries the committed entry"
        );
        assert!(
            statement_log(conn)
                .iter()
                .any(|statement| statement == "COMMIT"),
            "the revision write commits even when website revalidation fails"
        );
    }
}
