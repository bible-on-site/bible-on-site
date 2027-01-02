//! Readers for the shared reading-metrics contract (issue #2607): persisted
//! whole-content metrics plus ordered per-unit word counts. The tables are
//! introduced by `data/mysql/tanah_reading_metrics_upgrade.sql`; databases
//! that predate it (older dev snapshots, packaged fixtures) surface
//! ER_NO_SUCH_TABLE / ER_BAD_FIELD_ERROR, which this module degrades to
//! "unknown" (empty) rather than failing the whole GraphQL operation. Any
//! other database error is propagated — a real outage must not be hidden.

use std::collections::HashMap;

use sea_orm::{ColumnTrait, DbErr, EntityTrait, QueryFilter, QueryOrder, RuntimeErr};

use crate::{
    common::error_handling::{INTERNAL_SERVER_ERROR, ServiceError},
    providers::Database,
};
use entities::{
    tanah_article_metric, tanah_article_metric_block, tanah_perek_metric, tanah_perek_pasuk_metric,
    tanahpedia::{entry_metric, entry_metric_block},
};

/// TRUE when the error means the metrics schema is absent — missing table or
/// column — as opposed to a genuine failure. Real driver errors use sqlx's
/// structured MySQL error number; the message fallback exists for mock-backed
/// tests and non-driver plumbing. Bare numeric-looking user values must never
/// classify a constraint or write failure as a missing schema.
/// Metric readers degrade to unknown; metric writers skip the whole metric
/// write only for this pre-upgrade shape.
pub(crate) fn is_missing_metrics_schema(err: &DbErr) -> bool {
    if let DbErr::Exec(RuntimeErr::SqlxError(sqlx_error))
    | DbErr::Query(RuntimeErr::SqlxError(sqlx_error)) = err
        && let sea_orm::sqlx::Error::Database(database_error) = sqlx_error.as_ref()
        && let Some(mysql_error) =
            database_error.try_downcast_ref::<sea_orm::sqlx::mysql::MySqlDatabaseError>()
    {
        return matches!(mysql_error.number(), 1054 | 1146);
    }

    let message = err.to_string();
    message.contains("doesn't exist")
        || message.contains("Unknown table")
        || message.contains("Unknown column")
}

fn to_service_error(err: DbErr) -> ServiceError {
    ServiceError::internal_server_error(INTERNAL_SERVER_ERROR, Some(err))
}

/// Whole-perek metrics keyed by canonical perek id, for the requested ids.
/// Empty/absent ids yield an empty map; missing schema degrades to empty.
pub async fn metrics_by_perek_ids(
    db: &Database,
    perek_ids: &[i32],
) -> Result<HashMap<i32, tanah_perek_metric::Model>, ServiceError> {
    if perek_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = match tanah_perek_metric::Entity::find()
        .filter(tanah_perek_metric::Column::PerekId.is_in(perek_ids.iter().copied()))
        .all(db.get_connection())
        .await
    {
        Ok(rows) => rows,
        Err(err) if is_missing_metrics_schema(&err) => return Ok(HashMap::new()),
        Err(err) => return Err(to_service_error(err)),
    };
    Ok(rows.into_iter().map(|row| (row.perek_id, row)).collect())
}

/// Whole-article metrics keyed by article id, for the requested ids — one
/// IN query so list resolvers (starter, articlesByPerekId) stay O(1) in
/// round-trips. Missing schema degrades to empty.
pub async fn metrics_by_article_ids(
    db: &Database,
    article_ids: &[i32],
) -> Result<HashMap<i32, tanah_article_metric::Model>, ServiceError> {
    if article_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = match tanah_article_metric::Entity::find()
        .filter(tanah_article_metric::Column::ArticleId.is_in(article_ids.iter().copied()))
        .all(db.get_connection())
        .await
    {
        Ok(rows) => rows,
        Err(err) if is_missing_metrics_schema(&err) => return Ok(HashMap::new()),
        Err(err) => return Err(to_service_error(err)),
    };
    Ok(rows.into_iter().map(|row| (row.article_id, row)).collect())
}

/// Whole-entry metric for a single Tanahpedia entry; `None` when uncomputed
/// or when the metrics schema is absent.
pub async fn metric_by_entry_id(
    db: &Database,
    entry_id: &str,
) -> Result<Option<entry_metric::Model>, ServiceError> {
    match entry_metric::Entity::find_by_id(entry_id.to_string())
        .one(db.get_connection())
        .await
    {
        Ok(row) => Ok(row),
        Err(err) if is_missing_metrics_schema(&err) => Ok(None),
        Err(err) => Err(to_service_error(err)),
    }
}

/// Ordered pasuk-level units for a perek — the word-weighted progress
/// mapping. Empty when uncomputed or when the metrics schema is absent.
pub async fn pasuk_units_by_perek_id(
    db: &Database,
    perek_id: i32,
) -> Result<Vec<tanah_perek_pasuk_metric::Model>, ServiceError> {
    match tanah_perek_pasuk_metric::Entity::find()
        .filter(tanah_perek_pasuk_metric::Column::PerekId.eq(perek_id))
        .order_by_asc(tanah_perek_pasuk_metric::Column::Pasuk)
        .all(db.get_connection())
        .await
    {
        Ok(rows) => Ok(rows),
        Err(err) if is_missing_metrics_schema(&err) => Ok(vec![]),
        Err(err) => Err(to_service_error(err)),
    }
}

/// Ordered readable-block units for an article body.
pub async fn block_units_by_article_id(
    db: &Database,
    article_id: i32,
) -> Result<Vec<tanah_article_metric_block::Model>, ServiceError> {
    match tanah_article_metric_block::Entity::find()
        .filter(tanah_article_metric_block::Column::ArticleId.eq(article_id))
        .order_by_asc(tanah_article_metric_block::Column::BlockIdx)
        .all(db.get_connection())
        .await
    {
        Ok(rows) => Ok(rows),
        Err(err) if is_missing_metrics_schema(&err) => Ok(vec![]),
        Err(err) => Err(to_service_error(err)),
    }
}

/// Ordered readable-block units for a Tanahpedia entry body.
pub async fn block_units_by_entry_id(
    db: &Database,
    entry_id: &str,
) -> Result<Vec<entry_metric_block::Model>, ServiceError> {
    match entry_metric_block::Entity::find()
        .filter(entry_metric_block::Column::EntryId.eq(entry_id.to_string()))
        .order_by_asc(entry_metric_block::Column::BlockIdx)
        .all(db.get_connection())
        .await
    {
        Ok(rows) => Ok(rows),
        Err(err) if is_missing_metrics_schema(&err) => Ok(vec![]),
        Err(err) => Err(to_service_error(err)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sea_orm::{DatabaseBackend, MockDatabase};

    fn mock_db() -> MockDatabase {
        MockDatabase::new(DatabaseBackend::MySql)
    }

    #[test]
    fn missing_schema_classifier_does_not_match_bare_numeric_user_values() {
        assert!(is_missing_metrics_schema(&DbErr::Custom(
            "Query Error: Table 'tanah.tanah_article_metric' doesn't exist".to_string(),
        )));
        assert!(is_missing_metrics_schema(&DbErr::Custom(
            "Query Error: Unknown column 'word_count' in 'field list'".to_string(),
        )));
        assert!(!is_missing_metrics_schema(&DbErr::Custom(
            "Query Error: Duplicate entry '1146' for key 'PRIMARY'".to_string(),
        )));
        assert!(!is_missing_metrics_schema(&DbErr::Custom(
            "Query Error: Error 1054 while writing constrained value".to_string(),
        )));
    }

    fn article_metric(article_id: i32, word_count: Option<u32>) -> tanah_article_metric::Model {
        tanah_article_metric::Model {
            article_id,
            word_count,
            estimated_seconds: word_count.map(|wc| wc * 60 / 220 + 1),
            words_per_minute: 220,
            calc_version: 1,
            source_hash: "b".repeat(64),
            computed_at: chrono::DateTime::from_naive_utc_and_offset(
                chrono::NaiveDate::from_ymd_opt(2026, 7, 19)
                    .unwrap()
                    .and_hms_opt(0, 0, 0)
                    .unwrap(),
                chrono::Utc,
            ),
        }
    }

    #[tokio::test]
    async fn metrics_by_article_ids_maps_rows_by_id() {
        let db = Database::from_connection(
            mock_db()
                .append_query_results::<tanah_article_metric::Model, Vec<_>, _>([vec![
                    article_metric(1, Some(100)),
                    article_metric(3, None),
                ]])
                .into_connection(),
        );

        let map = metrics_by_article_ids(&db, &[1, 2, 3]).await.unwrap();

        assert_eq!(map.len(), 2);
        assert_eq!(map.get(&1).unwrap().word_count, Some(100));
        assert_eq!(map.get(&3).unwrap().word_count, None);
        assert!(!map.contains_key(&2));
    }

    #[tokio::test]
    async fn metrics_by_article_ids_short_circuits_empty_ids_without_querying() {
        let db = Database::from_connection(mock_db().into_connection());

        let map = metrics_by_article_ids(&db, &[]).await.unwrap();

        assert!(map.is_empty());
        assert!(db.get_connection().ping().await.is_ok());
    }

    #[tokio::test]
    async fn metrics_by_article_ids_degrades_on_missing_table() {
        let db = Database::from_connection(
            mock_db()
                .append_query_errors([DbErr::Custom(
                    "Query Error: Table 'tanah.tanah_article_metric' doesn't exist (1146)"
                        .to_string(),
                )])
                .into_connection(),
        );

        let map = metrics_by_article_ids(&db, &[1]).await.unwrap();

        assert!(map.is_empty());
    }

    #[tokio::test]
    async fn metrics_by_article_ids_propagates_genuine_errors() {
        let db = Database::from_connection(
            mock_db()
                .append_query_errors([DbErr::Custom("Connection lost".to_string())])
                .into_connection(),
        );

        let result = metrics_by_article_ids(&db, &[1]).await;

        assert!(matches!(result, Err(ServiceError::InternalServerError(_))));
    }

    #[tokio::test]
    async fn metrics_by_perek_ids_degrades_on_unknown_column() {
        let db = Database::from_connection(
            mock_db()
                .append_query_errors([DbErr::Custom(
                    "Query Error: Unknown column 'word_count' in 'field list' (1054)".to_string(),
                )])
                .into_connection(),
        );

        let map = metrics_by_perek_ids(&db, &[1]).await.unwrap();

        assert!(map.is_empty());
    }

    #[tokio::test]
    async fn metric_by_entry_id_returns_none_when_schema_missing() {
        let db = Database::from_connection(
            mock_db()
                .append_query_errors([DbErr::Custom(
                    "Query Error: Table 'tanah.tanahpedia_entry_metric' doesn't exist".to_string(),
                )])
                .into_connection(),
        );

        let metric = metric_by_entry_id(&db, "some-entry").await.unwrap();

        assert!(metric.is_none());
    }

    #[tokio::test]
    async fn pasuk_units_return_ordered_rows() {
        let unit = |pasuk, cumulative| tanah_perek_pasuk_metric::Model {
            perek_id: 1,
            pasuk,
            word_count: 10,
            cumulative_words: cumulative,
            calc_version: 1,
        };
        let db = Database::from_connection(
            mock_db()
                .append_query_results::<tanah_perek_pasuk_metric::Model, Vec<_>, _>([vec![
                    unit(1, 10),
                    unit(2, 20),
                    unit(3, 30),
                ]])
                .into_connection(),
        );

        let units = pasuk_units_by_perek_id(&db, 1).await.unwrap();

        assert_eq!(units.len(), 3);
        assert_eq!(units[2].cumulative_words, 30);
    }

    #[tokio::test]
    async fn block_units_by_entry_id_degrades_to_empty() {
        let db = Database::from_connection(
            mock_db()
                .append_query_errors([DbErr::Custom(
                    "Query Error: Table 'tanah.tanahpedia_entry_metric_block' doesn't exist"
                        .to_string(),
                )])
                .into_connection(),
        );

        let units = block_units_by_entry_id(&db, "entry-x").await.unwrap();

        assert!(units.is_empty());
    }

    #[tokio::test]
    async fn metrics_by_perek_ids_propagates_genuine_errors() {
        let db = Database::from_connection(
            mock_db()
                .append_query_errors([DbErr::Custom("Connection lost".to_string())])
                .into_connection(),
        );

        let result = metrics_by_perek_ids(&db, &[1]).await;

        assert!(matches!(result, Err(ServiceError::InternalServerError(_))));
    }

    #[tokio::test]
    async fn metric_by_entry_id_propagates_genuine_errors() {
        let db = Database::from_connection(
            mock_db()
                .append_query_errors([DbErr::Custom("Connection lost".to_string())])
                .into_connection(),
        );

        let result = metric_by_entry_id(&db, "entry-x").await;

        assert!(matches!(result, Err(ServiceError::InternalServerError(_))));
    }

    #[tokio::test]
    async fn pasuk_units_by_perek_id_degrades_on_missing_table() {
        let db = Database::from_connection(
            mock_db()
                .append_query_errors([DbErr::Custom(
                    "Query Error: Table 'tanah.tanah_perek_pasuk_metric' doesn't exist (1146)"
                        .to_string(),
                )])
                .into_connection(),
        );

        let units = pasuk_units_by_perek_id(&db, 1).await.unwrap();

        assert!(units.is_empty());
    }

    #[tokio::test]
    async fn pasuk_units_by_perek_id_propagates_genuine_errors() {
        let db = Database::from_connection(
            mock_db()
                .append_query_errors([DbErr::Custom("Connection lost".to_string())])
                .into_connection(),
        );

        let result = pasuk_units_by_perek_id(&db, 1).await;

        assert!(matches!(result, Err(ServiceError::InternalServerError(_))));
    }

    #[tokio::test]
    async fn block_units_by_article_id_degrades_on_missing_table() {
        let db = Database::from_connection(
            mock_db()
                .append_query_errors([DbErr::Custom(
                    "Query Error: Table 'tanah.tanah_article_metric_block' doesn't exist (1146)"
                        .to_string(),
                )])
                .into_connection(),
        );

        let units = block_units_by_article_id(&db, 1).await.unwrap();

        assert!(units.is_empty());
    }

    #[tokio::test]
    async fn block_units_by_article_id_propagates_genuine_errors() {
        let db = Database::from_connection(
            mock_db()
                .append_query_errors([DbErr::Custom("Connection lost".to_string())])
                .into_connection(),
        );

        let result = block_units_by_article_id(&db, 1).await;

        assert!(matches!(result, Err(ServiceError::InternalServerError(_))));
    }

    #[tokio::test]
    async fn block_units_by_entry_id_returns_ordered_rows() {
        let unit = |block_idx, cumulative| entry_metric_block::Model {
            entry_id: "entry-x".to_string(),
            block_idx,
            word_count: 10,
            cumulative_words: cumulative,
            calc_version: 1,
        };
        let db = Database::from_connection(
            mock_db()
                .append_query_results::<entry_metric_block::Model, Vec<_>, _>([vec![
                    unit(0, 10),
                    unit(1, 20),
                ]])
                .into_connection(),
        );

        let units = block_units_by_entry_id(&db, "entry-x").await.unwrap();

        assert_eq!(units.len(), 2);
        assert_eq!(units[1].cumulative_words, 20);
    }

    #[tokio::test]
    async fn block_units_by_entry_id_propagates_genuine_errors() {
        let db = Database::from_connection(
            mock_db()
                .append_query_errors([DbErr::Custom("Connection lost".to_string())])
                .into_connection(),
        );

        let result = block_units_by_entry_id(&db, "entry-x").await;

        assert!(matches!(result, Err(ServiceError::InternalServerError(_))));
    }

    /// Real-driver regression for the production failure behind #3935: the
    /// reading-metrics DDL declares UNSIGNED integer columns, and sqlx rejects
    /// signed Rust decodes for any returned row. MockDatabase cannot reproduce
    /// that wire-level type check.
    #[tokio::test]
    #[ignore = "requires isolated MySQL and ARTICLE_SEARCH_LOCK_TEST_DB_URL; API coverage CI runs it"]
    async fn mysql_unsigned_metric_columns_decode() {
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
            "CREATE TEMPORARY TABLE tanah_article_metric (
                article_id mediumint NOT NULL,
                word_count mediumint unsigned DEFAULT NULL,
                estimated_seconds mediumint unsigned DEFAULT NULL,
                words_per_minute smallint unsigned NOT NULL,
                calc_version smallint unsigned NOT NULL,
                source_hash char(64) NOT NULL,
                computed_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (article_id)
            )",
            "INSERT INTO tanah_article_metric VALUES (
                3355, 16777215, 16777215, 65535, 65535,
                'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
                '2026-01-02 03:04:05'
            )",
            "CREATE TEMPORARY TABLE tanah_article_metric_block (
                article_id mediumint NOT NULL,
                block_idx smallint unsigned NOT NULL,
                word_count smallint unsigned NOT NULL,
                cumulative_words mediumint unsigned NOT NULL,
                calc_version smallint unsigned NOT NULL,
                PRIMARY KEY (article_id, block_idx)
            )",
            "INSERT INTO tanah_article_metric_block VALUES (3355, 1, 65535, 16777215, 65535)",
            "CREATE TEMPORARY TABLE tanah_perek_metric (
                perek_id int NOT NULL,
                word_count mediumint unsigned DEFAULT NULL,
                estimated_seconds mediumint unsigned DEFAULT NULL,
                words_per_minute smallint unsigned NOT NULL,
                calc_version smallint unsigned NOT NULL,
                source_hash char(64) NOT NULL,
                computed_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (perek_id)
            )",
            "INSERT INTO tanah_perek_metric VALUES (
                657, 16777215, 16777215, 65535, 65535,
                'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
                '2026-01-02 03:04:05'
            )",
            "CREATE TEMPORARY TABLE tanah_perek_pasuk_metric (
                perek_id int NOT NULL,
                pasuk smallint unsigned NOT NULL,
                word_count smallint unsigned NOT NULL,
                cumulative_words mediumint unsigned NOT NULL,
                calc_version smallint unsigned NOT NULL,
                PRIMARY KEY (perek_id, pasuk)
            )",
            "INSERT INTO tanah_perek_pasuk_metric VALUES (657, 1, 65535, 16777215, 65535)",
            "CREATE TEMPORARY TABLE tanahpedia_entry_metric (
                entry_id char(36) NOT NULL,
                word_count mediumint unsigned DEFAULT NULL,
                estimated_seconds mediumint unsigned DEFAULT NULL,
                words_per_minute smallint unsigned NOT NULL,
                calc_version smallint unsigned NOT NULL,
                source_hash char(64) NOT NULL,
                computed_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (entry_id)
            )",
            "INSERT INTO tanahpedia_entry_metric VALUES (
                'fixture-entry', 16777215, 16777215, 65535, 65535,
                'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
                '2026-01-02 03:04:05'
            )",
            "CREATE TEMPORARY TABLE tanahpedia_entry_metric_block (
                entry_id char(36) NOT NULL,
                block_idx smallint unsigned NOT NULL,
                word_count smallint unsigned NOT NULL,
                cumulative_words mediumint unsigned NOT NULL,
                calc_version smallint unsigned NOT NULL,
                PRIMARY KEY (entry_id, block_idx)
            )",
            "INSERT INTO tanahpedia_entry_metric_block VALUES ('fixture-entry', 1, 65535, 16777215, 65535)",
        ] {
            sqlx::query(statement)
                .execute(&pool)
                .await
                .expect("metric fixture statement");
        }

        let db = Database::from_connection(SqlxMySqlConnector::from_sqlx_mysql_pool(pool.clone()));

        tanah_article_metric::Entity::find()
            .all(db.get_connection())
            .await
            .unwrap_or_else(|err| panic!("direct article metric decode failed: {err:?}"));

        let article_metrics = metrics_by_article_ids(&db, &[3355])
            .await
            .expect("article metric unsigned decoding");
        let article_metric = article_metrics.get(&3355).expect("article metric row");
        assert_eq!(article_metric.word_count, Some(16_777_215));
        assert_eq!(article_metric.words_per_minute, 65_535);

        let article_blocks = block_units_by_article_id(&db, 3355)
            .await
            .expect("article block unsigned decoding");
        assert_eq!(article_blocks[0].block_idx, 1);
        assert_eq!(article_blocks[0].cumulative_words, 16_777_215);

        let perek_metrics = metrics_by_perek_ids(&db, &[657])
            .await
            .expect("perek metric unsigned decoding");
        assert_eq!(
            perek_metrics
                .get(&657)
                .expect("perek metric row")
                .calc_version,
            65_535
        );

        let pasuk_units = pasuk_units_by_perek_id(&db, 657)
            .await
            .expect("pasuk metric unsigned decoding");
        assert_eq!(pasuk_units[0].pasuk, 1);
        assert_eq!(pasuk_units[0].word_count, 65_535);

        let entry_metric = metric_by_entry_id(&db, "fixture-entry")
            .await
            .expect("entry metric unsigned decoding")
            .expect("entry metric row");
        assert_eq!(entry_metric.estimated_seconds, Some(16_777_215));

        let entry_blocks = block_units_by_entry_id(&db, "fixture-entry")
            .await
            .expect("entry block unsigned decoding");
        assert_eq!(entry_blocks[0].calc_version, 65_535);

        // The pre-upgrade degradation is structural, not a message substring:
        // prove the real MySQL 1146 wire error classifies through the sqlx
        // error chain on both the metric and block readers.
        sqlx::query("DROP TEMPORARY TABLE tanah_article_metric")
            .execute(&pool)
            .await
            .expect("drop temporary metric fixture");
        assert!(
            metrics_by_article_ids(&db, &[3355])
                .await
                .expect("missing article metric table degrades")
                .is_empty()
        );

        sqlx::query("DROP TEMPORARY TABLE tanah_article_metric_block")
            .execute(&pool)
            .await
            .expect("drop temporary block fixture");
        assert!(
            block_units_by_article_id(&db, 3355)
                .await
                .expect("missing article block table degrades")
                .is_empty()
        );

        pool.close().await;
    }
}
