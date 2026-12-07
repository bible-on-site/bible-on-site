//! Public read queries over the published Tanahpedia content — the same data
//! the website serves under `/pedia`. Drafts and review states live in
//! `tanahpedia_entry_revision`, a separate admin workflow; everything here
//! reads the live tables only and requires no authentication.

use std::{
    collections::HashMap,
    sync::{Arc, LazyLock, Mutex},
    time::{Duration, Instant},
};

use crate::{
    common::error_handling::{INTERNAL_SERVER_ERROR, ServiceError},
    dtos::tanahpedia_entries::{
        TanahpediaCategoryCount, TanahpediaCategoryHomepage, TanahpediaEntityWithEntries,
        TanahpediaEntry, TanahpediaEntryDetail, TanahpediaEntryOccurrence, TanahpediaEntryStub,
        TanahpediaLinkedEntity, TanahpediaSynonymTarget,
    },
    providers::Database,
    services::reading_metrics_service,
};
use entities::tanahpedia::{category_homepage, entry};
use sea_orm::{
    ColumnTrait, DatabaseBackend, EntityTrait, FromQueryResult, QueryFilter, QueryOrder,
    QuerySelect, Statement,
};

fn db_error(db_err: sea_orm::DbErr) -> ServiceError {
    ServiceError::internal_server_error(INTERNAL_SERVER_ERROR, Some(db_err))
}

/// TRUE when the error means an additive Tanahpedia table is absent — the
/// data deploy lands independently of the API rollout, so a schema that
/// predates e.g. `tanahpedia_person_role_commentator` degrades to an empty
/// listing instead of a 500. Same idiom as
/// `articles_service::is_missing_hebrew_date_schema`.
pub(crate) fn is_missing_mysql_schema(err: &sea_orm::DbErr) -> bool {
    let message = err.to_string();
    message.contains("1146")
        || message.contains("1054")
        || message.contains("doesn't exist")
        || message.contains("Unknown table")
        || message.contains("Unknown column")
}

fn to_entry(model: entry::Model) -> TanahpediaEntry {
    TanahpediaEntry {
        id: model.id,
        unique_name: model.unique_name,
        title: model.title,
        content: model.content,
        updated_at: model.updated_at.to_string(),
    }
}

/// Published entries ordered by title — the browse list.
pub async fn get_entries(
    db: &Database,
    limit: u64,
    offset: u64,
) -> Result<Vec<TanahpediaEntry>, ServiceError> {
    tracing::info_span!("tanahpedia_entries_service::get_entries");
    entry::Entity::find()
        .order_by_asc(entry::Column::Title)
        .limit(limit)
        .offset(offset)
        .all(db.get_connection())
        .await
        .map(|rows| rows.into_iter().map(to_entry).collect())
        .map_err(db_error)
}

/// Entries most recently updated — the landing "עודכנו לאחרונה" section.
pub async fn get_recent_entries(
    db: &Database,
    limit: u64,
) -> Result<Vec<TanahpediaEntry>, ServiceError> {
    tracing::info_span!("tanahpedia_entries_service::get_recent_entries");
    entry::Entity::find()
        .order_by_desc(entry::Column::UpdatedAt)
        .limit(limit)
        .all(db.get_connection())
        .await
        .map(|rows| rows.into_iter().map(to_entry).collect())
        .map_err(db_error)
}

#[derive(FromQueryResult)]
struct LinkedEntityRow {
    id: String,
    entity_id: String,
    entity_type: String,
    entity_name: String,
}

#[derive(FromQueryResult)]
struct OccurrenceRow {
    perek_id: i32,
    pasuk_number: i32,
    segment_start: Option<i32>,
    segment_end: Option<i32>,
}

/// Entry by its canonical `unique_name`, with linked entities and the Tanah
/// occurrences of those entities — a single round trip for the reader page.
pub async fn get_entry_detail(
    db: &Database,
    unique_name: &str,
) -> Result<Option<TanahpediaEntryDetail>, ServiceError> {
    tracing::info_span!("tanahpedia_entries_service::get_entry_detail", %unique_name);
    let model = entry::Entity::find()
        .filter(entry::Column::UniqueName.eq(unique_name))
        .one(db.get_connection())
        .await
        .map_err(db_error)?;
    let Some(model) = model else {
        return Ok(None);
    };

    let entities_query = LinkedEntityRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::MySql,
        r#"SELECT ee.id, ee.entity_id, e.entity_type, e.name AS entity_name
           FROM tanahpedia_entry_entity ee
           JOIN tanahpedia_entity e ON e.id = ee.entity_id
           WHERE ee.entry_id = ?"#,
        [model.id.clone().into()],
    ))
    .all(db.get_connection());
    let occurrences_query = OccurrenceRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::MySql,
        r#"SELECT DISTINCT
              ets.perek_id, ets.pasuk_number, ets.segment_start, ets.segment_end
           FROM tanahpedia_entity_tanah_source ets
           JOIN tanahpedia_entry_entity ee ON ee.entity_id = ets.entity_id
           WHERE ee.entry_id = ?
           ORDER BY ets.perek_id, ets.pasuk_number, ets.segment_start, ets.segment_end"#,
        [model.id.clone().into()],
    ))
    .all(db.get_connection());
    let (entities, occurrences, reading_metric) = tokio::join!(
        entities_query,
        occurrences_query,
        reading_metrics_service::metric_by_entry_id(db, &model.id),
    );
    let entities = entities.map_err(db_error)?;
    let occurrences = occurrences.map_err(db_error)?;

    Ok(Some(TanahpediaEntryDetail {
        id: model.id.clone(),
        unique_name: model.unique_name.clone(),
        title: model.title.clone(),
        content: model.content.clone(),
        updated_at: model.updated_at.to_string(),
        entities: entities
            .into_iter()
            .map(|row| TanahpediaLinkedEntity {
                id: row.id,
                entity_id: row.entity_id,
                entity_type: row.entity_type,
                entity_name: row.entity_name,
            })
            .collect(),
        occurrences: occurrences
            .into_iter()
            .map(|row| TanahpediaEntryOccurrence {
                perek_id: row.perek_id,
                pasuk_number: row.pasuk_number,
                segment_start: row.segment_start,
                segment_end: row.segment_end,
            })
            .collect(),
        reading_metric: reading_metric?.map(Into::into),
    }))
}

#[derive(FromQueryResult)]
struct SynonymTargetRow {
    entry_id: String,
    unique_name: String,
    title: String,
    label: Option<String>,
}

/// Entries a synonym can lead to. One result means a plain alias; several mean
/// the name is ambiguous and the reader has to choose. A labelled row wins so
/// a disambiguation label is never lost to the plain one (same rule as the
/// website).
pub async fn get_synonym_targets(
    db: &Database,
    name: &str,
) -> Result<Vec<TanahpediaSynonymTarget>, ServiceError> {
    tracing::info_span!("tanahpedia_entries_service::get_synonym_targets", %name);
    let rows = SynonymTargetRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::MySql,
        r#"SELECT e.id AS entry_id, e.unique_name, e.title, NULL AS label
           FROM tanahpedia_entry_synonym s
           JOIN tanahpedia_entry e ON e.id = s.entry_id
           WHERE s.name = ?
           UNION
           SELECT e.id AS entry_id, e.unique_name, e.title,
                  d.disambiguation_label AS label
           FROM tanahpedia_entry_synonym s
           JOIN tanahpedia_entry_synonym_disambiguation d ON d.synonym_id = s.id
           JOIN tanahpedia_entry e ON e.id = d.entry_id
           WHERE s.name = ?
           ORDER BY title"#,
        [name.into(), name.into()],
    ))
    .all(db.get_connection())
    .await
    .map_err(db_error)?;

    let mut by_entry: HashMap<String, TanahpediaSynonymTarget> = HashMap::new();
    for row in rows {
        let labelled = row.label.is_some();
        match by_entry.get(&row.entry_id) {
            Some(current) if current.label.is_some() || !labelled => {}
            _ => {
                by_entry.insert(
                    row.entry_id.clone(),
                    TanahpediaSynonymTarget {
                        entry_id: row.entry_id,
                        unique_name: row.unique_name,
                        title: row.title,
                        label: row.label,
                    },
                );
            }
        }
    }
    let mut targets: Vec<TanahpediaSynonymTarget> = by_entry.into_values().collect();
    targets.sort_by(|a, b| a.title.cmp(&b.title));
    Ok(targets)
}

#[derive(FromQueryResult)]
struct CategoryCountRow {
    category: String,
    cnt: i64,
}

#[derive(FromQueryResult)]
struct PlaceCountRow {
    c: i64,
}

/// Base entity types mirrored from the website taxonomy (`TANAH_SEFER` is a
/// website-level grouping that shares `SEFER` rows in the database today).
pub(crate) const ENTITY_TYPES: &[&str] = &[
    "PERSON",
    "PLACE",
    "EVENT",
    "WAR",
    "ANIMAL",
    "OBJECT",
    "TEMPLE_TOOL",
    "PLANT",
    "ASTRONOMICAL_OBJECT",
    "SAYING",
    "SEFER",
    "TANAH_SEFER",
    "PROPHECY",
    "NATION",
];
pub(crate) const PERSON_ROLE_CATEGORIES: &[&str] = &["PROPHET", "KING", "TANAH_COMMENTATOR"];

/// Person role category key → its backing `tanahpedia_person_role_*` table.
/// Only called with keys from PERSON_ROLE_CATEGORIES.
pub(crate) fn person_role_table(role: &str) -> &'static str {
    match role {
        "PROPHET" => "tanahpedia_person_role_prophet",
        "KING" => "tanahpedia_person_role_king",
        _ => {
            debug_assert_eq!(
                role, "TANAH_COMMENTATOR",
                "role keys are validated by the caller"
            );
            "tanahpedia_person_role_commentator"
        }
    }
}
pub(crate) const ANIMAL_KIND_CATEGORIES: &[&str] = &["BEHEMA", "CHAYA", "OF", "SHERETZ"];
pub(crate) const ANIMAL_PURITY_CATEGORIES: &[&str] = &["TAHOR", "TAMEH"];

/// Every taxonomy category key a client may scope by — base entity types,
/// person roles and animal classifications.
pub(crate) fn is_category_key(key: &str) -> bool {
    ENTITY_TYPES.contains(&key)
        || PERSON_ROLE_CATEGORIES.contains(&key)
        || is_animal_kind_category(key)
        || is_animal_purity_category(key)
}

pub(crate) fn is_animal_kind_category(key: &str) -> bool {
    ANIMAL_KIND_CATEGORIES.contains(&key)
}

pub(crate) fn is_animal_purity_category(key: &str) -> bool {
    ANIMAL_PURITY_CATEGORIES.contains(&key)
}

/// Number of published entries linked to every category key, zero-filled so
/// clients can render the full taxonomy (same counts as the website landing).
pub async fn get_category_counts(
    db: &Database,
) -> Result<Vec<TanahpediaCategoryCount>, ServiceError> {
    tracing::info_span!("tanahpedia_entries_service::get_category_counts");

    let mut counts: HashMap<String, i64> = ENTITY_TYPES
        .iter()
        .chain(PERSON_ROLE_CATEGORIES.iter())
        .chain(ANIMAL_KIND_CATEGORIES.iter())
        .chain(ANIMAL_PURITY_CATEGORIES.iter())
        .map(|key| ((*key).to_string(), 0))
        .collect();

    // The four aggregates are independent; run them concurrently so the
    // request waits for the slowest scan instead of the sum of all four.
    let (entity_rows, role_rows, animal_rows, place_rows) = tokio::join!(
        CategoryCountRow::find_by_statement(Statement::from_sql_and_values(
            DatabaseBackend::MySql,
            r#"SELECT e.entity_type AS category, COUNT(DISTINCT ee.entry_id) AS cnt
               FROM tanahpedia_entry_entity ee
               JOIN tanahpedia_entity e ON e.id = ee.entity_id
               GROUP BY e.entity_type"#,
            [],
        ))
        .all(db.get_connection()),
        CategoryCountRow::find_by_statement(Statement::from_sql_and_values(
            DatabaseBackend::MySql,
            r#"SELECT 'PROPHET' AS category, COUNT(DISTINCT ee.entry_id) AS cnt
               FROM tanahpedia_person_role_prophet pr
               JOIN tanahpedia_person p ON p.id = pr.person_id
               JOIN tanahpedia_entry_entity ee ON ee.entity_id = p.entity_id
               UNION ALL
               SELECT 'KING' AS category, COUNT(DISTINCT ee.entry_id) AS cnt
               FROM tanahpedia_person_role_king pk
               JOIN tanahpedia_person p ON p.id = pk.person_id
               JOIN tanahpedia_entry_entity ee ON ee.entity_id = p.entity_id
               UNION ALL
               SELECT 'TANAH_COMMENTATOR' AS category, COUNT(DISTINCT ee.entry_id) AS cnt
               FROM tanahpedia_person_role_commentator pc
               JOIN tanahpedia_person p ON p.id = pc.person_id
               JOIN tanahpedia_entry_entity ee ON ee.entity_id = p.entity_id"#,
            [],
        ))
        .all(db.get_connection()),
        CategoryCountRow::find_by_statement(Statement::from_sql_and_values(
            DatabaseBackend::MySql,
            r#"SELECT ak.kind AS category, COUNT(DISTINCT ee.entry_id) AS cnt
               FROM tanahpedia_animal_kind ak
               JOIN tanahpedia_animal a ON a.id = ak.animal_id
               JOIN tanahpedia_entry_entity ee ON ee.entity_id = a.entity_id
               GROUP BY ak.kind
               UNION ALL
               SELECT ap.purity AS category, COUNT(DISTINCT ee.entry_id) AS cnt
               FROM tanahpedia_animal_purity ap
               JOIN tanahpedia_animal a ON a.id = ap.animal_id
               JOIN tanahpedia_entry_entity ee ON ee.entity_id = a.entity_id
               GROUP BY ap.purity"#,
            [],
        ))
        .all(db.get_connection()),
        // Places without a linked entry still count as content on the website
        // (demo / partially populated state).
        PlaceCountRow::find_by_statement(Statement::from_sql_and_values(
            DatabaseBackend::MySql,
            "SELECT COUNT(*) AS c FROM tanahpedia_place",
            [],
        ))
        .all(db.get_connection()),
    );

    let entity_rows = entity_rows.map_err(db_error)?;
    // A role table added by a later data deploy reads as zero rows until
    // the schema lands — the other aggregates stay fatal.
    let role_rows = match role_rows {
        Ok(rows) => rows,
        Err(err) if is_missing_mysql_schema(&err) => Vec::new(),
        Err(err) => return Err(db_error(err)),
    };
    let animal_rows = animal_rows.map_err(db_error)?;
    let place_rows = place_rows.map_err(db_error)?;

    for row in entity_rows.into_iter().chain(role_rows).chain(animal_rows) {
        counts.insert(row.category, row.cnt);
    }

    let place_total = place_rows.first().map(|row| row.c).unwrap_or(0);
    if counts.get("PLACE").copied().unwrap_or(0) == 0 && place_total > 0 {
        counts.insert("PLACE".to_string(), place_total);
    }

    Ok(ENTITY_TYPES
        .iter()
        .chain(PERSON_ROLE_CATEGORIES.iter())
        .chain(ANIMAL_KIND_CATEGORIES.iter())
        .chain(ANIMAL_PURITY_CATEGORIES.iter())
        .map(|key| TanahpediaCategoryCount {
            category: (*key).to_string(),
            count: counts.get(*key).copied().unwrap_or(0) as i32,
        })
        .collect())
}

#[derive(FromQueryResult)]
struct EntityWithEntriesRow {
    entity_id: String,
    entity_name: String,
    entry_id: Option<String>,
    entry_unique_name: Option<String>,
    entry_title: Option<String>,
}

/// Category pages are bounded like every other listing. The first page keeps
/// current small categories intact; clients continue with `offset` while a
/// page comes back full.
pub const TANAHPEDIA_CATEGORY_DEFAULT_LIMIT: i32 = 200;
pub const TANAHPEDIA_CATEGORY_MAX_LIMIT: i32 = 500;

fn category_page(limit: Option<i32>, offset: Option<i32>) -> Result<(i32, i32), ServiceError> {
    let limit = limit.unwrap_or(TANAHPEDIA_CATEGORY_DEFAULT_LIMIT);
    let offset = offset.unwrap_or(0);
    if !(1..=TANAHPEDIA_CATEGORY_MAX_LIMIT).contains(&limit) {
        return Err(ServiceError::bad_request(&format!(
            "limit must be between 1 and {TANAHPEDIA_CATEGORY_MAX_LIMIT}"
        )));
    }
    if offset < 0 {
        return Err(ServiceError::bad_request("offset must be non-negative"));
    }
    Ok((limit, offset))
}

fn group_entities(
    rows: Vec<EntityWithEntriesRow>,
    entity_type: &str,
) -> Vec<TanahpediaEntityWithEntries> {
    let mut order: Vec<String> = Vec::new();
    let mut grouped: HashMap<String, (String, Vec<TanahpediaEntryStub>)> = HashMap::new();
    for row in rows {
        let group = grouped.entry(row.entity_id.clone()).or_insert_with(|| {
            order.push(row.entity_id.clone());
            (row.entity_name.clone(), Vec::new())
        });
        if let (Some(id), Some(unique_name), Some(title)) =
            (row.entry_id, row.entry_unique_name, row.entry_title)
        {
            group.1.push(TanahpediaEntryStub {
                id,
                unique_name,
                title,
            });
        }
    }
    order
        .into_iter()
        .map(|entity_id| {
            let (entity_name, linked_entries) = grouped.remove(&entity_id).unwrap_or_default();
            TanahpediaEntityWithEntries {
                entity_id,
                entity_type: entity_type.to_string(),
                entity_name,
                linked_entries,
            }
        })
        .collect()
}

/// One page of entities of a base entity type with their linked entries. The
/// entity page is materialized in a derived table before the entry fan-out so
/// LIMIT/OFFSET counts entities, not joined entry rows.
async fn entities_with_entries(
    db: &Database,
    entity_type: &str,
    limit: i32,
    offset: i32,
) -> Result<Vec<TanahpediaEntityWithEntries>, ServiceError> {
    let rows = EntityWithEntriesRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::MySql,
        r#"SELECT e.id AS entity_id, e.name AS entity_name,
               ent.id AS entry_id, ent.unique_name AS entry_unique_name, ent.title AS entry_title
           FROM (SELECT id FROM tanahpedia_entity
                 WHERE entity_type = ? ORDER BY name, id LIMIT ? OFFSET ?) page
           JOIN tanahpedia_entity e ON e.id = page.id
           LEFT JOIN tanahpedia_entry_entity ee ON ee.entity_id = e.id
           LEFT JOIN tanahpedia_entry ent ON ent.id = ee.entry_id
           ORDER BY e.name, e.id"#,
        [entity_type.into(), limit.into(), offset.into()],
    ))
    .all(db.get_connection())
    .await
    .map_err(db_error)?;
    Ok(group_entities(rows, entity_type))
}

/// Person entities carrying a person-role table row (`PROPHET`, `KING`,
/// `TANAH_COMMENTATOR`).
async fn entities_with_entries_by_role(
    db: &Database,
    role: &str,
    limit: i32,
    offset: i32,
) -> Result<Vec<TanahpediaEntityWithEntries>, ServiceError> {
    // The caller validates `sub` is a person role before dispatching here.
    let role_table = person_role_table(role);
    let sql = format!(
        r#"SELECT e.id AS entity_id, e.name AS entity_name,
               ent.id AS entry_id, ent.unique_name AS entry_unique_name, ent.title AS entry_title
        FROM (SELECT e2.id
              FROM {role_table} r
              JOIN tanahpedia_person p ON p.id = r.person_id
              JOIN tanahpedia_entity e2 ON e2.id = p.entity_id
              ORDER BY e2.name, e2.id LIMIT ? OFFSET ?) page
        JOIN tanahpedia_entity e ON e.id = page.id
        LEFT JOIN tanahpedia_entry_entity ee ON ee.entity_id = e.id
        LEFT JOIN tanahpedia_entry ent ON ent.id = ee.entry_id
        ORDER BY e.name, e.id"#
    );
    let rows = match EntityWithEntriesRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::MySql,
        &sql,
        [limit.into(), offset.into()],
    ))
    .all(db.get_connection())
    .await
    {
        Ok(rows) => rows,
        // A role table added by a later data deploy reads as an empty
        // listing until the schema lands.
        Err(err) if is_missing_mysql_schema(&err) => return Ok(Vec::new()),
        Err(err) => return Err(db_error(err)),
    };
    Ok(group_entities(rows, "PERSON"))
}

/// Animal entities filtered by kind (`BEHEMA`/`CHAYA`/`OF`/`SHERETZ`) or
/// purity (`TAHOR`/`TAMEH`).
async fn entities_with_entries_by_animal_classification(
    db: &Database,
    dimension: &str,
    value: &str,
    limit: i32,
    offset: i32,
) -> Result<Vec<TanahpediaEntityWithEntries>, ServiceError> {
    // The caller validates the subcategory dimension before dispatching here.
    let (table, column) = if dimension == "kind" {
        ("tanahpedia_animal_kind", "kind")
    } else {
        debug_assert_eq!(
            dimension, "purity",
            "classification dimension is validated by the caller"
        );
        ("tanahpedia_animal_purity", "purity")
    };
    let sql = format!(
        r#"SELECT e.id AS entity_id, e.name AS entity_name,
               ent.id AS entry_id, ent.unique_name AS entry_unique_name, ent.title AS entry_title
        FROM (SELECT e2.id
              FROM {table} ac
              JOIN tanahpedia_animal a ON a.id = ac.animal_id
              JOIN tanahpedia_entity e2 ON e2.id = a.entity_id
              WHERE ac.{column} = ?
              ORDER BY e2.name, e2.id LIMIT ? OFFSET ?) page
        JOIN tanahpedia_entity e ON e.id = page.id
        LEFT JOIN tanahpedia_entry_entity ee ON ee.entity_id = e.id
        LEFT JOIN tanahpedia_entry ent ON ent.id = ee.entry_id
        ORDER BY e.name, e.id"#
    );
    let rows = EntityWithEntriesRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::MySql,
        &sql,
        [value.into(), limit.into(), offset.into()],
    ))
    .all(db.get_connection())
    .await
    .map_err(db_error)?;
    Ok(group_entities(rows, "ANIMAL"))
}

async fn entities_with_entries_page(
    db: &Database,
    entity_type: &str,
    sub: Option<&str>,
    limit: Option<i32>,
    offset: Option<i32>,
) -> Result<Vec<TanahpediaEntityWithEntries>, ServiceError> {
    let (limit, offset) = category_page(limit, offset)?;
    match sub {
        Some(key) if entity_type == "PERSON" && PERSON_ROLE_CATEGORIES.contains(&key) => {
            entities_with_entries_by_role(db, key, limit, offset).await
        }
        Some(key) if entity_type == "ANIMAL" && is_animal_kind_category(key) => {
            entities_with_entries_by_animal_classification(db, "kind", key, limit, offset).await
        }
        Some(key) if entity_type == "ANIMAL" && is_animal_purity_category(key) => {
            entities_with_entries_by_animal_classification(db, "purity", key, limit, offset).await
        }
        Some(_) => Ok(Vec::new()),
        None => entities_with_entries(db, entity_type, limit, offset).await,
    }
}

/// Entities with linked entries for a category listing: either a base entity
/// type (`entity_type`, `sub = None`) or a subcategory (`PROPHET`, `KING`,
/// `TANAH_COMMENTATOR`, animal kinds and purities — `entity_type` then
/// carries the parent type, same as the website's resolution). Supplying
/// pagination arguments returns one bounded page. Omitting both preserves the
/// released native client's complete-list contract by assembling bounded
/// database pages before responding.
pub async fn get_entities_with_entries(
    db: &Database,
    entity_type: &str,
    sub: Option<&str>,
    limit: Option<i32>,
    offset: Option<i32>,
) -> Result<Vec<TanahpediaEntityWithEntries>, ServiceError> {
    tracing::info_span!("tanahpedia_entries_service::get_entities_with_entries", %entity_type, ?sub);
    if limit.is_none() && offset.is_none() {
        let mut entities = Vec::new();
        let mut next_offset = 0;
        loop {
            let page = entities_with_entries_page(
                db,
                entity_type,
                sub,
                Some(TANAHPEDIA_CATEGORY_MAX_LIMIT),
                Some(next_offset),
            )
            .await?;
            let complete = page.len() < TANAHPEDIA_CATEGORY_MAX_LIMIT as usize;
            entities.extend(page);
            if complete {
                return Ok(entities);
            }
            next_offset += TANAHPEDIA_CATEGORY_MAX_LIMIT;
        }
    }
    entities_with_entries_page(db, entity_type, sub, limit, offset).await
}

/// Entities whose Hebrew-date anniversary falls today — the landing
/// "היום בתנ"ך" section. `month_day` is `legacy_month * 100 + day`
/// (legacy month: 1=Tishrei..5=Shevat, 6/13/14=Adar variants, 7=Nisan..12=Elul)
/// matching the `% 10000` suffix of the stored Hebrew date numbers — the same
/// anniversary rule as the website.
pub async fn get_today_entities(
    db: &Database,
    month_day: i32,
) -> Result<Arc<Vec<TanahpediaEntityWithEntries>>, ServiceError> {
    tracing::info_span!("tanahpedia_entries_service::get_today_entities", %month_day);
    let now = Instant::now();
    {
        let cache = today_entities_cache_entry();
        if let Some((key, loaded_at, entities)) = cache.as_ref()
            && *key == month_day
            && now.duration_since(*loaded_at) < TODAY_ENTITIES_TTL
        {
            return Ok(Arc::clone(entities));
        }
    }
    let entities = Arc::new(fetch_today_entities(db, month_day).await?);
    *today_entities_cache_entry() = Some((month_day, Instant::now(), Arc::clone(&entities)));
    Ok(entities)
}

/// One cached "today" result: the whole query is the same for every request
/// of the same calendar day, so repeat calls in the app share one DB round
/// trip for a short TTL instead of re-running it per request.
type TodayEntitiesCache = Option<(i32, Instant, Arc<Vec<TanahpediaEntityWithEntries>>)>;

static TODAY_ENTITIES_CACHE: LazyLock<Mutex<TodayEntitiesCache>> =
    LazyLock::new(|| Mutex::new(None));

fn today_entities_cache_entry() -> std::sync::MutexGuard<'static, TodayEntitiesCache> {
    TODAY_ENTITIES_CACHE
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

const TODAY_ENTITIES_TTL: Duration = Duration::from_secs(300);

async fn fetch_today_entities(
    db: &Database,
    month_day: i32,
) -> Result<Vec<TanahpediaEntityWithEntries>, ServiceError> {
    let rows = TodayEntityRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::MySql,
        r#"SELECT DISTINCT
             e.id AS entity_id, e.name AS entity_name, e.entity_type AS entity_type,
             ent.id AS entry_id, ent.unique_name AS entry_unique_name, ent.title AS entry_title
           FROM tanahpedia_entity e
           LEFT JOIN tanahpedia_entry_entity ee ON ee.entity_id = e.id
           LEFT JOIN tanahpedia_entry ent ON ent.id = ee.entry_id
           WHERE EXISTS (
             SELECT 1 FROM tanahpedia_event ev
             JOIN tanahpedia_event_date_range d ON d.event_id = ev.id
             WHERE ev.entity_id = e.id AND (d.start_month_day = ? OR d.end_month_day = ?)
           ) OR EXISTS (
             SELECT 1 FROM tanahpedia_saying s
             WHERE s.entity_id = e.id AND s.month_day = ?
           ) OR EXISTS (
             SELECT 1 FROM tanahpedia_person p
             WHERE p.entity_id = e.id AND (
               EXISTS (
                 SELECT 1 FROM tanahpedia_person_birth_date d WHERE d.person_id = p.id
                 AND d.month_day = ?
               ) OR EXISTS (
                 SELECT 1 FROM tanahpedia_person_death_date d WHERE d.person_id = p.id
                 AND d.month_day = ?
               ) OR EXISTS (
                 SELECT 1 FROM tanahpedia_person_union u
                 WHERE (u.person1_id = p.id OR u.person2_id = p.id) AND (u.start_month_day = ? OR u.end_month_day = ?)
               )
             )
           )
           ORDER BY e.name, e.id, ent.title, ent.id"#,
        [
            month_day.into(),
            month_day.into(),
            month_day.into(),
            month_day.into(),
            month_day.into(),
            month_day.into(),
            month_day.into(),
        ],
    ))
    .all(db.get_connection())
    .await
    .map_err(db_error)?;
    Ok(group_today_entities(rows))
}

#[derive(FromQueryResult)]
struct TodayEntityRow {
    entity_id: String,
    entity_name: String,
    entity_type: String,
    entry_id: Option<String>,
    entry_unique_name: Option<String>,
    entry_title: Option<String>,
}

fn group_today_entities(rows: Vec<TodayEntityRow>) -> Vec<TanahpediaEntityWithEntries> {
    let mut order: Vec<String> = Vec::new();
    let mut grouped: HashMap<String, (String, String, Vec<TanahpediaEntryStub>)> = HashMap::new();
    for row in rows {
        let group = grouped.entry(row.entity_id.clone()).or_insert_with(|| {
            order.push(row.entity_id.clone());
            (row.entity_name.clone(), row.entity_type.clone(), Vec::new())
        });
        if let (Some(id), Some(unique_name), Some(title)) =
            (row.entry_id, row.entry_unique_name, row.entry_title)
        {
            group.2.push(TanahpediaEntryStub {
                id,
                unique_name,
                title,
            });
        }
    }
    order
        .into_iter()
        .map(|entity_id| {
            let (entity_name, entity_type, linked_entries) =
                grouped.remove(&entity_id).unwrap_or_default();
            TanahpediaEntityWithEntries {
                entity_id,
                entity_type,
                entity_name,
                linked_entries,
            }
        })
        .collect()
}

/// Homepage configuration for a category, when one is configured.
pub async fn get_category_homepage(
    db: &Database,
    entity_type: &str,
) -> Result<Option<TanahpediaCategoryHomepage>, ServiceError> {
    tracing::info_span!("tanahpedia_entries_service::get_category_homepage", %entity_type);
    category_homepage::Entity::find()
        .filter(category_homepage::Column::EntityType.eq(entity_type))
        .one(db.get_connection())
        .await
        .map(|model| {
            model.map(|model| TanahpediaCategoryHomepage {
                entity_type: model.entity_type,
                layout_type: model.layout_type,
                content: model.content,
            })
        })
        .map_err(db_error)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sea_orm::{DatabaseBackend, DbErr, MockDatabase, Value};
    use std::collections::BTreeMap;

    fn now() -> chrono::NaiveDateTime {
        chrono::NaiveDate::from_ymd_opt(2026, 7, 19)
            .unwrap()
            .and_hms_opt(12, 0, 0)
            .unwrap()
    }

    fn entry_model(id: &str, unique_name: &str, title: &str) -> entry::Model {
        entry::Model {
            id: id.to_string(),
            unique_name: unique_name.to_string(),
            title: title.to_string(),
            content: Some(format!("<p>{title}</p>")),
            created_at: now(),
            updated_at: now(),
        }
    }

    fn mock_row(
        values: impl IntoIterator<Item = (&'static str, Value)>,
    ) -> BTreeMap<String, Value> {
        values
            .into_iter()
            .map(|(key, value)| (key.to_string(), value))
            .collect()
    }

    fn mock_db_with_error(message: &str) -> Database {
        Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_errors([DbErr::Custom(message.to_string())])
                .into_connection(),
        )
    }

    /// `get_today_entities` caches in one process-wide slot, so tests calling
    /// it must run one at a time — parallel calls evict each other's entry.
    static TODAY_ENTITIES_TEST_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    #[tokio::test]
    async fn get_entries_returns_mapped_entries() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![
                    entry_model("e1", "משה-רבנו", "משה רבנו"),
                    entry_model("e2", "אברהם-אבינו", "אברהם אבינו"),
                ]])
                .into_connection(),
        );

        let entries = get_entries(&db, 50, 0).await.unwrap();

        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].unique_name, "משה-רבנו");
        assert_eq!(entries[0].content.as_deref(), Some("<p>משה רבנו</p>"));
        assert_eq!(entries[1].title, "אברהם אבינו");
    }

    #[tokio::test]
    async fn get_entries_propagates_db_errors() {
        let db = mock_db_with_error("Connection lost");

        let result = get_entries(&db, 50, 0).await;

        assert!(matches!(result, Err(ServiceError::InternalServerError(_))));
    }

    #[tokio::test]
    async fn get_recent_entries_returns_entries() {
        let db =
            Database::from_connection(
                MockDatabase::new(DatabaseBackend::MySql)
                    .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![
                        entry_model("e1", "שמשון", "שמשון"),
                    ]])
                    .into_connection(),
            );

        let entries = get_recent_entries(&db, 10).await.unwrap();

        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].title, "שמשון");
    }

    #[tokio::test]
    async fn get_entry_detail_returns_none_for_unknown_name() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![]])
                .into_connection(),
        );

        let detail = get_entry_detail(&db, "no-such-entry").await.unwrap();

        assert!(detail.is_none());
    }

    #[tokio::test]
    async fn get_entry_detail_joins_entities_and_occurrences() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                    "entry-1",
                    "שמשון",
                    "שמשון",
                )]])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![mock_row([
                        ("id", "ee-1".into()),
                        ("entity_id", "entity-1".into()),
                        ("entity_type", "PERSON".into()),
                        ("entity_name", "שמשון".into()),
                    ])],
                ])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![mock_row([
                        ("perek_id", 250_i32.into()),
                        ("pasuk_number", 3_i32.into()),
                        ("segment_start", Value::Int(None)),
                        ("segment_end", Value::Int(None)),
                    ])],
                ])
                // Persisted entry metric attached after the joins (#2607).
                .append_query_results::<
                    entities::tanahpedia::entry_metric::Model,
                    Vec<entities::tanahpedia::entry_metric::Model>,
                    _,
                >([vec![entities::tanahpedia::entry_metric::Model {
                    entry_id: "entry-1".to_string(),
                    word_count: Some(210),
                    estimated_seconds: Some(58),
                    words_per_minute: 220,
                    calc_version: 1,
                    source_hash: "e".repeat(64),
                    computed_at: chrono::DateTime::from_naive_utc_and_offset(
                        chrono::NaiveDate::from_ymd_opt(2026, 7, 19)
                            .unwrap()
                            .and_hms_opt(0, 0, 0)
                            .unwrap(),
                        chrono::Utc,
                    ),
                }]])
                .into_connection(),
        );

        let detail = get_entry_detail(&db, "שמשון").await.unwrap().unwrap();

        assert_eq!(detail.id, "entry-1");
        assert_eq!(detail.entities.len(), 1);
        assert_eq!(detail.entities[0].entity_type, "PERSON");
        assert_eq!(detail.entities[0].entity_name, "שמשון");
        assert_eq!(detail.occurrences.len(), 1);
        assert_eq!(detail.occurrences[0].perek_id, 250);
        assert_eq!(detail.occurrences[0].pasuk_number, 3);
        assert_eq!(detail.occurrences[0].segment_start, None);
        let metric = detail.reading_metric.unwrap();
        assert_eq!(metric.word_count, Some(210));
        assert_eq!(metric.estimated_seconds, Some(58));
    }

    #[tokio::test]
    async fn get_entry_detail_tolerates_missing_metrics_schema() {
        // Databases that predate the metrics migration still serve the entry —
        // readingMetric degrades to None rather than failing the detail query.
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<entry::Model, Vec<entry::Model>, _>([vec![entry_model(
                    "entry-1",
                    "שמשון",
                    "שמשון",
                )]])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![],
                ])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![],
                ])
                .append_query_errors([sea_orm::DbErr::Custom(
                    "Query Error: Table 'tanah.tanahpedia_entry_metric' doesn't exist".to_string(),
                )])
                .into_connection(),
        );

        let detail = get_entry_detail(&db, "שמשון").await.unwrap().unwrap();

        assert_eq!(detail.id, "entry-1");
        assert!(detail.reading_metric.is_none());
    }

    #[tokio::test]
    async fn get_synonym_targets_prefers_labelled_rows() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![
                        mock_row([
                            ("entry_id", "entry-plain".into()),
                            ("unique_name", "דתן".into()),
                            ("title", "דתן".into()),
                            ("label", Value::String(None)),
                        ]),
                        mock_row([
                            ("entry_id", "entry-plain".into()),
                            ("unique_name", "דתן".into()),
                            ("title", "דתן".into()),
                            ("label", "דתן ואבירם".into()),
                        ]),
                    ],
                ])
                .into_connection(),
        );

        let targets = get_synonym_targets(&db, "דתן").await.unwrap();

        assert_eq!(targets.len(), 1);
        assert_eq!(targets[0].label.as_deref(), Some("דתן ואבירם"));
    }

    #[tokio::test]
    async fn get_synonym_targets_returns_all_ambiguous_targets() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![
                        mock_row([
                            ("entry_id", "e1".into()),
                            ("unique_name", "דתן".into()),
                            ("title", "דתן".into()),
                            ("label", Value::String(None)),
                        ]),
                        mock_row([
                            ("entry_id", "e2".into()),
                            ("unique_name", "דתן-ואבירם".into()),
                            ("title", "דתן ואבירם".into()),
                            ("label", Value::String(None)),
                        ]),
                    ],
                ])
                .into_connection(),
        );

        let targets = get_synonym_targets(&db, "דתן").await.unwrap();

        assert_eq!(targets.len(), 2);
    }

    #[tokio::test]
    async fn get_category_counts_merges_sources_and_zero_fills() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![mock_row([
                        ("category", "PERSON".into()),
                        ("cnt", 7_i64.into()),
                    ])],
                ])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![mock_row([
                        ("category", "KING".into()),
                        ("cnt", 3_i64.into()),
                    ])],
                ])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![],
                ])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![mock_row([("c", 0_i64.into())])],
                ])
                .into_connection(),
        );

        let counts = get_category_counts(&db).await.unwrap();

        let get = |key: &str| {
            counts
                .iter()
                .find(|row| row.category == key)
                .map(|row| row.count)
        };
        assert_eq!(get("PERSON"), Some(7));
        assert_eq!(get("KING"), Some(3));
        assert_eq!(get("PLACE"), Some(0));
        assert_eq!(get("TAMEH"), Some(0));
        assert_eq!(
            counts.len(),
            ENTITY_TYPES.len()
                + PERSON_ROLE_CATEGORIES.len()
                + ANIMAL_KIND_CATEGORIES.len()
                + ANIMAL_PURITY_CATEGORIES.len()
        );
    }

    #[tokio::test]
    async fn get_category_counts_falls_back_to_place_rows() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![],
                ])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![],
                ])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![],
                ])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![mock_row([("c", 4_i64.into())])],
                ])
                .into_connection(),
        );

        let counts = get_category_counts(&db).await.unwrap();

        let place = counts
            .iter()
            .find(|row| row.category == "PLACE")
            .map(|row| row.count);
        assert_eq!(place, Some(4));
    }

    #[tokio::test]
    async fn get_category_counts_ignores_place_fallback_when_entries_exist() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![mock_row([
                        ("category", "PLACE".into()),
                        ("cnt", 2_i64.into()),
                    ])],
                ])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![],
                ])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![],
                ])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![mock_row([("c", 4_i64.into())])],
                ])
                .into_connection(),
        );

        let counts = get_category_counts(&db).await.unwrap();

        let place = counts
            .iter()
            .find(|row| row.category == "PLACE")
            .map(|row| row.count);
        assert_eq!(place, Some(2));
    }

    #[tokio::test]
    async fn get_entities_with_entries_groups_linked_entries() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![
                        mock_row([
                            ("entity_id", "entity-1".into()),
                            ("entity_name", "דתן".into()),
                            ("entry_id", "e1".into()),
                            ("entry_unique_name", "דתן".into()),
                            ("entry_title", "דתן".into()),
                        ]),
                        mock_row([
                            ("entity_id", "entity-1".into()),
                            ("entity_name", "דתן".into()),
                            ("entry_id", "e2".into()),
                            ("entry_unique_name", "דתן-ואבירם".into()),
                            ("entry_title", "דתן ואבירם".into()),
                        ]),
                        mock_row([
                            ("entity_id", "entity-2".into()),
                            ("entity_name", "אבירם".into()),
                            ("entry_id", Value::String(None)),
                            ("entry_unique_name", Value::String(None)),
                            ("entry_title", Value::String(None)),
                        ]),
                    ],
                ])
                .into_connection(),
        );

        let entities = get_entities_with_entries(&db, "PERSON", None, None, None)
            .await
            .unwrap();

        assert_eq!(entities.len(), 2);
        assert_eq!(entities[0].entity_name, "דתן");
        assert_eq!(entities[0].linked_entries.len(), 2);
        assert_eq!(entities[0].linked_entries[1].unique_name, "דתן-ואבירם");
        assert_eq!(entities[1].entity_name, "אבירם");
        assert!(entities[1].linked_entries.is_empty());
    }

    #[tokio::test]
    async fn unpaginated_category_listing_assembles_bounded_pages_for_legacy_clients() {
        let null_entry = [
            ("entry_id", Value::String(None)),
            ("entry_unique_name", Value::String(None)),
            ("entry_title", Value::String(None)),
        ];
        let row = |index: usize| {
            let mut row = mock_row([
                ("entity_id", format!("entity-{index}").into()),
                ("entity_name", format!("שם {index}").into()),
            ]);
            row.extend(
                null_entry
                    .clone()
                    .map(|(key, value)| (key.to_string(), value)),
            );
            row
        };
        let first_page = (0..TANAHPEDIA_CATEGORY_MAX_LIMIT as usize)
            .map(row)
            .collect::<Vec<_>>();
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    first_page,
                ])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![row(TANAHPEDIA_CATEGORY_MAX_LIMIT as usize)],
                ])
                .into_connection(),
        );

        let entities = get_entities_with_entries(&db, "PERSON", None, None, None)
            .await
            .unwrap();

        assert_eq!(entities.len(), TANAHPEDIA_CATEGORY_MAX_LIMIT as usize + 1);
    }

    #[tokio::test]
    async fn get_entities_with_entries_routes_role_sub_to_person_table() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![mock_row([
                        ("entity_id", "entity-1".into()),
                        ("entity_name", "יְהוֹשֻׁעַ".into()),
                        ("entry_id", "e1".into()),
                        ("entry_unique_name", "יהושע-בן-נון".into()),
                        ("entry_title", "יהושע בן נון".into()),
                    ])],
                ])
                .into_connection(),
        );

        let entities = get_entities_with_entries(&db, "PERSON", Some("PROPHET"), None, None)
            .await
            .unwrap();

        assert_eq!(entities.len(), 1);
        assert_eq!(entities[0].entity_type, "PERSON");
        assert_eq!(entities[0].linked_entries.len(), 1);
    }

    #[tokio::test]
    async fn get_entities_with_entries_routes_animal_sub_to_classification() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![mock_row([
                        ("entity_id", "entity-1".into()),
                        ("entity_name", "ארי".into()),
                        ("entry_id", Value::String(None)),
                        ("entry_unique_name", Value::String(None)),
                        ("entry_title", Value::String(None)),
                    ])],
                ])
                .into_connection(),
        );

        let entities = get_entities_with_entries(&db, "ANIMAL", Some("CHAYA"), None, None)
            .await
            .unwrap();

        assert_eq!(entities.len(), 1);
        assert_eq!(entities[0].entity_type, "ANIMAL");
        assert!(entities[0].linked_entries.is_empty());
    }

    #[tokio::test]
    async fn get_entities_with_entries_routes_king_sub_to_role_table() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![mock_row([
                        ("entity_id", "entity-1".into()),
                        ("entity_name", "דָּוִד".into()),
                        ("entry_id", "e1".into()),
                        ("entry_unique_name", "דוד".into()),
                        ("entry_title", "דוד המלך".into()),
                    ])],
                ])
                .into_connection(),
        );

        let entities = get_entities_with_entries(&db, "PERSON", Some("KING"), None, None)
            .await
            .unwrap();

        assert_eq!(entities.len(), 1);
        assert_eq!(entities[0].entity_type, "PERSON");
        assert_eq!(entities[0].entity_name, "דָּוִד");
        assert_eq!(entities[0].linked_entries.len(), 1);
    }

    #[tokio::test]
    async fn get_entities_with_entries_routes_purity_sub_to_classification() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![mock_row([
                        ("entity_id", "entity-1".into()),
                        ("entity_name", "שׁוֹר".into()),
                        ("entry_id", Value::String(None)),
                        ("entry_unique_name", Value::String(None)),
                        ("entry_title", Value::String(None)),
                    ])],
                ])
                .into_connection(),
        );

        let entities = get_entities_with_entries(&db, "ANIMAL", Some("TAHOR"), None, None)
            .await
            .unwrap();

        assert_eq!(entities.len(), 1);
        assert_eq!(entities[0].entity_type, "ANIMAL");
        assert_eq!(entities[0].entity_name, "שׁוֹר");
        assert!(entities[0].linked_entries.is_empty());
    }

    #[tokio::test]
    async fn get_entities_with_entries_returns_empty_for_unknown_sub() {
        let db =
            Database::from_connection(MockDatabase::new(DatabaseBackend::MySql).into_connection());

        let entities = get_entities_with_entries(&db, "PERSON", Some("BOGUS"), None, None)
            .await
            .unwrap();

        assert!(entities.is_empty());
    }

    #[tokio::test]
    async fn category_listing_rejects_invalid_page_arguments_before_database_access() {
        let db =
            Database::from_connection(MockDatabase::new(DatabaseBackend::MySql).into_connection());
        for (limit, offset) in [
            (Some(0), None),
            (Some(TANAHPEDIA_CATEGORY_MAX_LIMIT + 1), None),
            (None, Some(-1)),
        ] {
            assert!(matches!(
                get_entities_with_entries(&db, "PERSON", None, limit, offset).await,
                Err(ServiceError::BadRequest(_))
            ));
        }
        assert!(
            db.get_connection()
                .clone()
                .into_transaction_log()
                .is_empty()
        );
    }

    #[tokio::test]
    async fn get_today_entities_groups_entries_per_entity() {
        let _cache_guard = TODAY_ENTITIES_TEST_LOCK.lock().await;
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![
                        mock_row([
                            ("entity_id", "entity-1".into()),
                            ("entity_name", "מתתיהו".into()),
                            ("entity_type", "PERSON".into()),
                            ("entry_id", "e1".into()),
                            ("entry_unique_name", "מתתיהו-החשמונאי".into()),
                            ("entry_title", "מתתיהו החשמונאי".into()),
                        ]),
                        mock_row([
                            ("entity_id", "entity-2".into()),
                            ("entity_name", "חנוכה".into()),
                            ("entity_type", "EVENT".into()),
                            ("entry_id", Value::String(None)),
                            ("entry_unique_name", Value::String(None)),
                            ("entry_title", Value::String(None)),
                        ]),
                    ],
                ])
                .into_connection(),
        );

        let entities = get_today_entities(&db, 9999).await.unwrap();

        assert_eq!(entities.len(), 2);
        assert_eq!(entities[0].entity_type, "PERSON");
        assert_eq!(entities[0].linked_entries.len(), 1);
        assert_eq!(entities[0].linked_entries[0].unique_name, "מתתיהו-החשמונאי");
        assert_eq!(entities[1].entity_type, "EVENT");
        assert!(entities[1].linked_entries.is_empty());
    }

    #[tokio::test]
    async fn get_today_entities_caches_results_per_day() {
        let _cache_guard = TODAY_ENTITIES_TEST_LOCK.lock().await;
        // Unique month_day values so the shared cache cannot leak between tests.
        let today = 9801;
        let tomorrow = 9802;
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![mock_row([
                        ("entity_id", "entity-today".into()),
                        ("entity_name", "מתתיהו".into()),
                        ("entity_type", "PERSON".into()),
                        ("entry_id", Value::String(None)),
                        ("entry_unique_name", Value::String(None)),
                        ("entry_title", Value::String(None)),
                    ])] as Vec<BTreeMap<String, Value>>,
                ])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![mock_row([
                        ("entity_id", "entity-tomorrow".into()),
                        ("entity_name", "יהודה".into()),
                        ("entity_type", "PERSON".into()),
                        ("entry_id", Value::String(None)),
                        ("entry_unique_name", Value::String(None)),
                        ("entry_title", Value::String(None)),
                    ])] as Vec<BTreeMap<String, Value>>,
                ])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    Vec::<BTreeMap<String, Value>>::new(),
                ])
                .into_connection(),
        );

        let first = get_today_entities(&db, today).await.unwrap();
        let second = get_today_entities(&db, today).await.unwrap();
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].entity_name, "מתתיהו");
        assert!(Arc::ptr_eq(&first, &second));

        // A different day is a cache miss and queries the database.
        let other_day = get_today_entities(&db, tomorrow).await.unwrap();
        assert_eq!(other_day.len(), 1);
        assert_eq!(other_day[0].entity_name, "יהודה");

        // `tomorrow` replaced the cached `today` entry, so going back to
        // `today` queries again — the third (empty) result set answers it.
        let back = get_today_entities(&db, today).await.unwrap();
        assert!(back.is_empty());
        assert!(!Arc::ptr_eq(&first, &back));
    }

    #[tokio::test]
    async fn get_category_homepage_returns_none_when_unconfigured() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<category_homepage::Model, Vec<category_homepage::Model>, _>(
                    [vec![]],
                )
                .into_connection(),
        );

        let homepage = get_category_homepage(&db, "PLACE").await.unwrap();

        assert!(homepage.is_none());
    }

    #[tokio::test]
    async fn get_category_homepage_returns_configured_page() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<category_homepage::Model, Vec<category_homepage::Model>, _>(
                    [vec![category_homepage::Model {
                        id: "hp-1".to_string(),
                        entity_type: "PLACE".to_string(),
                        layout_type: "MAP".to_string(),
                        config: None,
                        content: Some("<p>מפת המקומות</p>".to_string()),
                        updated_at: now(),
                    }]],
                )
                .into_connection(),
        );

        let homepage = get_category_homepage(&db, "PLACE").await.unwrap().unwrap();

        assert_eq!(homepage.layout_type, "MAP");
        assert_eq!(homepage.content.as_deref(), Some("<p>מפת המקומות</p>"));
    }

    /// Every person-role key maps to its own role table — including the
    /// commentator table added with #3769.
    #[test]
    fn person_role_table_covers_every_role_key() {
        assert_eq!(
            person_role_table("PROPHET"),
            "tanahpedia_person_role_prophet"
        );
        assert_eq!(person_role_table("KING"), "tanahpedia_person_role_king");
        assert_eq!(
            person_role_table("TANAH_COMMENTATOR"),
            "tanahpedia_person_role_commentator"
        );
    }

    /// Pending-deploy schema gaps read as empty in every dialect phrasing
    /// MySQL uses for a missing table/column.
    #[test]
    fn missing_schema_detection_covers_mysql_error_phrasings() {
        for message in [
            "Table 'tanah.x' doesn't exist",
            "Unknown table 'tanah.x'",
            "Unknown column 'x' in 'field list'",
            "Error 1146",
            "Error 1054",
        ] {
            assert!(
                is_missing_mysql_schema(&DbErr::Custom(message.to_string())),
                "{message}"
            );
        }
        assert!(!is_missing_mysql_schema(&DbErr::Custom(
            "Connection lost".to_string()
        )));
    }

    /// A real failure on the role aggregate is fatal — only its
    /// pending-deploy schema gap reads as zero rows.
    #[tokio::test]
    async fn get_category_counts_fails_on_a_non_schema_role_error() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![],
                ])
                .append_query_errors([DbErr::Custom("Connection lost".to_string())])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![],
                ])
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![],
                ])
                .into_connection(),
        );

        let result = get_category_counts(&db).await;

        assert!(matches!(result, Err(ServiceError::InternalServerError(_))));
    }

    /// The commentator-role listing degrades to empty while its table is
    /// pending deploy, and stays fatal on a real failure.
    #[tokio::test]
    async fn role_listing_degrades_on_missing_schema_and_fails_otherwise() {
        let missing = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_errors([DbErr::Custom(
                    "Table 'tanah.tanahpedia_person_role_commentator' doesn't exist".to_string(),
                )])
                .into_connection(),
        );
        let entities =
            get_entities_with_entries(&missing, "PERSON", Some("TANAH_COMMENTATOR"), None, None)
                .await
                .unwrap();
        assert!(entities.is_empty());

        let failing = mock_db_with_error("Connection lost");
        let result =
            get_entities_with_entries(&failing, "PERSON", Some("TANAH_COMMENTATOR"), None, None)
                .await;
        assert!(matches!(result, Err(ServiceError::InternalServerError(_))));
    }
}
