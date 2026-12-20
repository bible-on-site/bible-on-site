use crate::{
    common::error_handling::{INTERNAL_SERVER_ERROR, ServiceError},
    providers::Database,
};
use sea_orm::{DatabaseBackend, FromQueryResult, Statement};

use super::tanahpedia_entries_service::is_missing_mysql_schema;

/// Reads the durable starter-input revision without touching author, article,
/// metric, coverage, or Hebrew-date rows. Database triggers maintain the
/// counter for every write to those inputs; `None` means the migration has not
/// reached this database yet.
pub async fn find_revision(db: &Database) -> Result<Option<String>, ServiceError> {
    tracing::info_span!("starter_service::find_revision");

    #[derive(FromQueryResult)]
    struct RevisionRow {
        revision: i64,
    }

    let row = match RevisionRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::MySql,
        "SELECT revision FROM tanah_starter_revision WHERE id = 1",
        [],
    ))
    .one(db.get_connection())
    .await
    {
        Ok(row) => row,
        Err(err) if is_missing_mysql_schema(&err) => {
            tracing::warn!("Starter-revision schema is not deployed yet; reporting no revision");
            None
        }
        Err(err) => {
            return Err(ServiceError::internal_server_error(
                INTERNAL_SERVER_ERROR,
                Some(err),
            ));
        }
    };
    Ok(row.map(|row| row.revision.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use sea_orm::{DbErr, MockDatabase, Value};
    use std::collections::BTreeMap;

    #[tokio::test]
    async fn find_revision_reads_only_the_durable_counter() {
        let row = BTreeMap::from([("revision".to_string(), Value::BigInt(Some(42)))]);
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<_>, _>([vec![row]])
                .into_connection(),
        );

        let revision = find_revision(&db).await.unwrap();

        assert_eq!(revision.as_deref(), Some("42"));
        let log = format!("{:?}", db.get_connection().clone().into_transaction_log());
        assert!(log.contains("tanah_starter_revision"), "{log}");
        assert!(!log.contains("tanah_article"), "{log}");
        assert!(!log.contains("tanah_author"), "{log}");
    }

    #[tokio::test]
    async fn find_revision_degrades_before_migration() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_errors([DbErr::Custom(
                    "Query Error: Table 'tanah.tanah_starter_revision' doesn't exist (1146)"
                        .to_string(),
                )])
                .into_connection(),
        );

        assert_eq!(find_revision(&db).await.unwrap(), None);
    }

    #[tokio::test]
    async fn find_revision_surfaces_real_database_errors() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_errors([DbErr::Custom("connection reset".to_string())])
                .into_connection(),
        );

        assert!(matches!(
            find_revision(&db).await,
            Err(ServiceError::InternalServerError(_))
        ));
    }
}
