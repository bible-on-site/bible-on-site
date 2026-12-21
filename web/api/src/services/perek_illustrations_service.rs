//! Editorial perek illustrations (#4211).
//!
//! Rows are durable editorial content in additive tables. Until those tables
//! reach a database, public readers degrade to an empty image set instead of
//! failing the scripture-reading starter payload.

use crate::{
    common::error_handling::{INTERNAL_SERVER_ERROR, ServiceError},
    dtos::perek_illustrations::{PerekIllustration, PerekIllustrationVariant},
    providers::Database,
    services::tanahpedia_entries_service::is_missing_mysql_schema,
};
use sea_orm::{DatabaseBackend, FromQueryResult, Statement};
use sha2::{Digest, Sha256};
use std::collections::HashMap;

#[derive(Clone, Debug, FromQueryResult)]
pub(crate) struct PerekIllustrationRow {
    id: u32,
    perek_id: i32,
    sort_order: u16,
    alt_text: String,
    caption: String,
    caption_markdown: Option<String>,
    description: Option<String>,
    credit: Option<String>,
    role: Option<String>,
    format: Option<String>,
    width: Option<u16>,
    height: Option<u16>,
    s3_key: Option<String>,
    bytes: Option<u32>,
}

const IMAGE_SELECT: &str = r#"SELECT i.id AS id, i.perek_id AS perek_id,
       i.sort_order AS sort_order, i.alt_text AS alt_text, i.caption AS caption,
       i.caption_markdown AS caption_markdown, i.description AS description,
       i.credit AS credit, v.role AS role, v.format AS format, v.width AS width,
       v.height AS height, v.s3_key AS s3_key, v.bytes AS bytes
FROM tanah_perek_image i
LEFT JOIN tanah_perek_image_variant v ON v.image_id = i.id
WHERE i.is_active = 1
ORDER BY i.perek_id, i.sort_order, i.id, v.id"#;

fn db_error(err: sea_orm::DbErr) -> ServiceError {
    ServiceError::internal_server_error(INTERNAL_SERVER_ERROR, Some(err))
}

async fn query_rows(db: &Database) -> Result<Vec<PerekIllustrationRow>, sea_orm::DbErr> {
    PerekIllustrationRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::MySql,
        IMAGE_SELECT,
        [],
    ))
    .all(db.get_connection())
    .await
}

async fn rows(db: &Database) -> Result<Vec<PerekIllustrationRow>, ServiceError> {
    match query_rows(db).await {
        Ok(rows) => Ok(rows),
        Err(err) if is_missing_mysql_schema(&err) => Ok(Vec::new()),
        Err(err) => Err(db_error(err)),
    }
}

pub(crate) fn group_rows(rows: Vec<PerekIllustrationRow>) -> Vec<PerekIllustration> {
    let mut indexes = HashMap::new();
    let mut images: Vec<PerekIllustration> = Vec::new();
    for row in rows {
        let index = *indexes.entry(row.id).or_insert_with(|| {
            images.push(PerekIllustration {
                id: row.id as i32,
                perek_id: row.perek_id,
                sort_order: i32::from(row.sort_order),
                alt_text: row.alt_text.clone(),
                caption: row.caption.clone(),
                caption_markdown: row.caption_markdown.clone(),
                description: row.description.clone(),
                credit: row.credit.clone(),
                variants: Vec::new(),
            });
            images.len() - 1
        });
        if let (Some(role), Some(format), Some(width), Some(height), Some(s3_key)) =
            (row.role, row.format, row.width, row.height, row.s3_key)
        {
            images[index].variants.push(PerekIllustrationVariant {
                role,
                format,
                width: i32::from(width),
                height: i32::from(height),
                s3_key,
                bytes: row.bytes.map(|bytes| bytes as i32),
            });
        }
    }
    images
}

/// Active editorial images in editorial order, with every stored variant.
pub async fn find_active(db: &Database) -> Result<Vec<PerekIllustration>, ServiceError> {
    tracing::info_span!("perek_illustrations_service::find_active");
    Ok(group_rows(rows(db).await?))
}

fn hash_str(hasher: &mut Sha256, value: &str) {
    hasher.update((value.len() as u64).to_be_bytes());
    hasher.update(value.as_bytes());
}

fn hash_optional_str(hasher: &mut Sha256, value: Option<&str>) {
    match value {
        Some(value) => {
            hasher.update([1]);
            hash_str(hasher, value);
        }
        None => hasher.update([0]),
    }
}

pub(crate) fn fingerprint_rows(rows: &[PerekIllustrationRow]) -> String {
    let mut hasher = Sha256::new();
    for row in rows {
        hasher.update(row.id.to_be_bytes());
        hasher.update(row.perek_id.to_be_bytes());
        hasher.update(row.sort_order.to_be_bytes());
        hash_str(&mut hasher, &row.alt_text);
        hash_str(&mut hasher, &row.caption);
        hash_optional_str(&mut hasher, row.caption_markdown.as_deref());
        hash_optional_str(&mut hasher, row.description.as_deref());
        hash_optional_str(&mut hasher, row.credit.as_deref());
        hash_optional_str(&mut hasher, row.role.as_deref());
        hash_optional_str(&mut hasher, row.format.as_deref());
        hasher.update([u8::from(row.width.is_some())]);
        hasher.update(row.width.unwrap_or_default().to_be_bytes());
        hasher.update([u8::from(row.height.is_some())]);
        hasher.update(row.height.unwrap_or_default().to_be_bytes());
        hash_optional_str(&mut hasher, row.s3_key.as_deref());
        hasher.update([u8::from(row.bytes.is_some())]);
        hasher.update(row.bytes.unwrap_or_default().to_be_bytes());
    }
    hex::encode(hasher.finalize())
}

/// A stable fingerprint of every active editorial image and variant. `None`
/// means the additive image schema has not reached this database. Even an
/// empty deployed table yields a fingerprint so inserting the first image
/// changes the starter revision.
pub async fn schema_revision_fingerprint(db: &Database) -> Result<Option<String>, ServiceError> {
    tracing::info_span!("perek_illustrations_service::schema_revision_fingerprint");
    match query_rows(db).await {
        Ok(image_rows) => Ok(Some(fingerprint_rows(&image_rows))),
        Err(err) if is_missing_mysql_schema(&err) => Ok(None),
        Err(err) => Err(db_error(err)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sea_orm::{DbErr, MockDatabase, Value};
    use std::collections::BTreeMap;

    fn row(
        id: u32,
        perek_id: i32,
        role: Option<&str>,
        format: Option<&str>,
        width: Option<u16>,
    ) -> PerekIllustrationRow {
        PerekIllustrationRow {
            id,
            perek_id,
            sort_order: 2,
            alt_text: "תיאור".to_string(),
            caption: "כיתוב".to_string(),
            caption_markdown: Some("**כיתוב**".to_string()),
            description: Some("תיאור ארוך".to_string()),
            credit: Some("קרדיט".to_string()),
            role: role.map(str::to_string),
            format: format.map(str::to_string),
            width,
            height: width.map(|width| width * 9 / 16),
            s3_key: Some(format!("perakim/{perek_id}/image-{id}.webp")),
            bytes: Some(1234),
        }
    }

    #[test]
    fn group_rows_preserves_editorial_order_and_collects_variants() {
        let rows = vec![
            row(7, 1, Some("display"), Some("webp"), Some(1024)),
            row(7, 1, Some("display"), Some("avif"), Some(640)),
            row(8, 1, None, None, None),
        ];

        let images = group_rows(rows);

        assert_eq!(images.len(), 2);
        assert_eq!(images[0].id, 7);
        assert_eq!(images[0].variants.len(), 2);
        assert_eq!(images[0].variants[0].role, "display");
        assert_eq!(images[0].variants[0].format, "webp");
        assert_eq!(images[0].variants[0].width, 1024);
        assert_eq!(images[0].variants[0].bytes, Some(1234));
        assert_eq!(images[1].id, 8);
        assert!(images[1].variants.is_empty());
    }

    #[test]
    fn fingerprint_changes_when_any_editorial_or_variant_field_changes() {
        let rows = vec![row(7, 1, Some("display"), Some("webp"), Some(1024))];
        let original = fingerprint_rows(&rows);
        let mut changed = rows.clone();
        changed[0].caption.push('!');
        assert_ne!(fingerprint_rows(&changed), original);
        let mut changed = rows;
        changed[0].bytes = Some(1235);
        assert_ne!(fingerprint_rows(&changed), original);
    }

    #[test]
    fn fingerprint_distinguishes_absent_optional_metadata_from_empty_values() {
        let mut sparse = row(7, 1, None, None, None);
        sparse.caption_markdown = None;
        sparse.description = None;
        sparse.credit = None;
        sparse.s3_key = None;
        sparse.bytes = None;

        let fingerprint = fingerprint_rows(&[sparse.clone()]);
        assert_ne!(
            fingerprint,
            fingerprint_rows(&[row(7, 1, None, None, None)])
        );
        let mut empty = sparse;
        empty.description = Some(String::new());
        assert_ne!(fingerprint_rows(&[empty]), fingerprint);
    }

    fn query_row(id: u32, perek_id: i32) -> BTreeMap<String, Value> {
        [
            ("id", Value::Unsigned(Some(id))),
            ("perek_id", Value::Int(Some(perek_id))),
            ("sort_order", Value::SmallUnsigned(Some(2))),
            ("alt_text", Value::String(Some("תיאור".to_string()))),
            ("caption", Value::String(Some("כיתוב".to_string()))),
            (
                "caption_markdown",
                Value::String(Some("**כיתוב**".to_string())),
            ),
            ("description", Value::String(Some("תיאור ארוך".to_string()))),
            ("credit", Value::String(Some("קרדיט".to_string()))),
            ("role", Value::String(Some("display".to_string()))),
            ("format", Value::String(Some("webp".to_string()))),
            ("width", Value::SmallUnsigned(Some(1024))),
            ("height", Value::SmallUnsigned(Some(576))),
            (
                "s3_key",
                Value::String(Some("perakim/1/image.webp".to_string())),
            ),
            ("bytes", Value::Unsigned(Some(1234))),
        ]
        .into_iter()
        .map(|(key, value)| (key.to_string(), value))
        .collect()
    }

    #[tokio::test]
    async fn find_active_reads_editorial_rows_in_one_query() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<_>, _>([vec![query_row(7, 1)]])
                .into_connection(),
        );

        let images = find_active(&db).await.unwrap();

        assert_eq!(images.len(), 1);
        assert_eq!(images[0].id, 7);
        assert_eq!(images[0].variants.len(), 1);
        let log = format!("{:?}", db.get_connection().clone().into_transaction_log());
        assert!(log.contains("tanah_perek_image"), "{log}");
        assert!(
            log.contains("ORDER BY i.perek_id, i.sort_order, i.id"),
            "{log}"
        );
    }

    #[tokio::test]
    async fn find_active_degrades_before_the_additive_schema_deploys() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_errors([
                    DbErr::Custom(
                        "Query Error: Table 'tanah.tanah_perek_image' doesn't exist (1146)"
                            .to_string(),
                    ),
                    DbErr::Custom(
                        "Query Error: Table 'tanah.tanah_perek_image' doesn't exist (1146)"
                            .to_string(),
                    ),
                ])
                .into_connection(),
        );

        assert!(find_active(&db).await.unwrap().is_empty());
        assert_eq!(schema_revision_fingerprint(&db).await.unwrap(), None);
    }

    #[tokio::test]
    async fn find_active_surfaces_real_database_errors() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_errors([DbErr::Custom("connection reset".to_string())])
                .into_connection(),
        );

        assert!(matches!(
            find_active(&db).await,
            Err(ServiceError::InternalServerError(_))
        ));
    }

    #[tokio::test]
    async fn schema_revision_fingerprint_surfaces_real_database_errors() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_errors([DbErr::Custom("connection reset".to_string())])
                .into_connection(),
        );

        assert!(matches!(
            schema_revision_fingerprint(&db).await,
            Err(ServiceError::InternalServerError(_))
        ));
    }
}
