use crate::{
    common::error_handling::{INTERNAL_SERVER_ERROR, ServiceError},
    dtos::tanahpedia_entry_revision::SubmitEntryRevisionInput,
    providers::Database,
};
use entities::tanahpedia::{entry, entry_revision};
use sea_orm::sea_query::Expr;
use sea_orm::{
    ColumnTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder,
    QuerySelect, TransactionTrait,
};

const REVISION_STATUS_PENDING: &str = "PENDING";
const REVISION_STATUS_APPLIED: &str = "APPLIED";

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

/// Finds the APPLIED head revision of an entry — the row that produced the
/// entry's current content. `None` when the entry has no revision history yet
/// (e.g. seeded or legacy content).
async fn latest_applied_revision(
    conn: &impl ConnectionTrait,
    entry_id: &str,
) -> Result<Option<entry_revision::Model>, ServiceError> {
    entry_revision::Entity::find()
        .filter(entry_revision::Column::EntryId.eq(entry_id))
        .filter(entry_revision::Column::Status.eq(REVISION_STATUS_APPLIED))
        .order_by_desc(entry_revision::Column::CreatedAt)
        .order_by_desc(entry_revision::Column::Id)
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
/// Re-applying an already-`APPLIED` revision is rejected.
pub async fn apply_revision(
    db: &Database,
    revision_id: String,
) -> Result<entry_revision::Model, ServiceError> {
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

    let now = chrono::Utc::now().naive_utc();
    let mut head_revision_id: Option<String> = None;

    let target_entry_id = match revision.entry_id.clone() {
        Some(entry_id) => {
            entry::Entity::find_by_id(entry_id.clone())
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

            let head = latest_applied_revision(conn, &entry_id).await?;
            if let Some(declared_base) = revision.base_revision_id.as_deref()
                && head.as_ref().map(|h| h.id.as_str()) != Some(declared_base)
            {
                return Err(ServiceError::bad_request(
                    "revision base is stale: the entry head has moved since the revision was proposed",
                ));
            }
            head_revision_id = head.map(|h| h.id);

            let mut update =
                entry::Entity::update_many().filter(entry::Column::Id.eq(entry_id.clone()));
            if let Some(unique_name) = revision.proposed_unique_name.clone() {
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

            entry_id
        }
        None => {
            let unique_name = revision.proposed_unique_name.clone().ok_or_else(|| {
                ServiceError::bad_request(
                    "applying a new-entry revision requires proposedUniqueName",
                )
            })?;
            let title = revision.proposed_title.clone().ok_or_else(|| {
                ServiceError::bad_request("applying a new-entry revision requires proposedTitle")
            })?;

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

            new_id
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

    tracing::info!(revision_id = %applied.id, "Applied entry revision");
    Ok(applied)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sea_orm::{DatabaseBackend, MockDatabase, MockExecResult};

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

        let err = apply_revision(&db, "missing".to_string())
            .await
            .unwrap_err();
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

        let err = apply_revision(&db, "rev-1".to_string()).await.unwrap_err();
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

        let err = apply_revision(&db, "rev-1".to_string()).await.unwrap_err();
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
                MockExecResult {
                    last_insert_id: 0,
                    rows_affected: 1,
                },
                MockExecResult {
                    last_insert_id: 0,
                    rows_affected: 1,
                },
            ])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let applied = apply_revision(&db, "rev-1".to_string())
            .await
            .expect("revision should apply");

        assert_eq!(applied.status, "APPLIED");
        assert!(applied.entry_id.is_some());
        assert!(!applied.entry_id.unwrap().is_empty());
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
                MockExecResult {
                    last_insert_id: 0,
                    rows_affected: 1,
                },
                MockExecResult {
                    last_insert_id: 0,
                    rows_affected: 1,
                },
            ])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let applied = apply_revision(&db, "rev-1".to_string())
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
                MockExecResult {
                    last_insert_id: 0,
                    rows_affected: 1,
                },
                MockExecResult {
                    last_insert_id: 0,
                    rows_affected: 1,
                },
            ])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let applied = apply_revision(&db, "rev-1".to_string())
            .await
            .expect("revision should apply");

        assert_eq!(applied.base_revision_id.as_deref(), Some("rev-head"));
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
                MockExecResult {
                    last_insert_id: 0,
                    rows_affected: 1,
                },
                MockExecResult {
                    last_insert_id: 0,
                    rows_affected: 1,
                },
            ])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let applied = apply_revision(&db, "rev-1".to_string())
            .await
            .expect("revision should apply");

        assert_eq!(applied.base_revision_id.as_deref(), Some("rev-head"));
    }

    #[tokio::test]
    async fn apply_revision_rejects_stale_declared_base() {
        let mut head = revision_model(Some("entry-1"), "APPLIED");
        head.id = "rev-head".to_string();
        let mut proposal = revision_model(Some("entry-1"), "PENDING");
        proposal.base_revision_id = Some("rev-old".to_string());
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

        let err = apply_revision(&db, "rev-1".to_string()).await.unwrap_err();
        assert!(matches!(err, ServiceError::BadRequest(_)));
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

        let err = apply_revision(&db, "rev-1".to_string()).await.unwrap_err();
        assert!(matches!(err, ServiceError::NotFound(_)));
    }

    #[tokio::test]
    async fn apply_revision_surfaces_db_errors() {
        let mock_db = MockDatabase::new(DatabaseBackend::MySql)
            .append_query_errors([sea_orm::DbErr::Custom("boom".to_string())])
            .into_connection();
        let db = Database::from_connection(mock_db);

        let err = apply_revision(&db, "rev-1".to_string()).await.unwrap_err();
        assert!(matches!(err, ServiceError::InternalServerError(_)));
    }
}
