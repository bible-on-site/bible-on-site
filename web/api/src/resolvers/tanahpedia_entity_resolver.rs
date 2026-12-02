use async_graphql::{Context, ErrorExtensions, Object, Result};

use crate::dtos::tanahpedia_entity::{
    TanahpediaPersonFamily, TanahpediaPlaceGeometry, TanahpediaPlaceMarker,
};
use crate::providers::Database;
use crate::services::tanahpedia_entity_service;

#[derive(Default)]
pub struct TanahpediaEntityQuery;

/// Public read surface for entity-level Tanahpedia data — the relationship
/// and place information rendered on `/pedia` person/place entry pages.
#[Object]
impl TanahpediaEntityQuery {
    /// Parents, children, spouses and siblings of a `PERSON` entity with their
    /// source citations — powers the family section on person entries.
    /// `entityId` is the `tanahpedia_entity.id` of the person (as returned in
    /// `tanahpediaEntry.entities`). `None` when the entity is not a person or
    /// has no family data.
    async fn tanahpedia_person_family(
        &self,
        ctx: &Context<'_>,
        entity_id: String,
    ) -> Result<Option<TanahpediaPersonFamily>> {
        tanahpedia_entity_service::get_person_family(ctx.data::<Database>()?, &entity_id)
            .await
            .map_err(|e| e.extend())
    }

    /// Legacy pin-only place identifications for released app clients. Without
    /// `entryId` every pin-identified place is returned (the PLACE category
    /// map); with it, only the `PLACE` entities linked to that entry. Updated
    /// clients use `tanahpediaPlaceGeometries` so polygons and polygon-only
    /// identifications are available without weakening this query's non-null
    /// coordinate contract.
    async fn tanahpedia_place_markers(
        &self,
        ctx: &Context<'_>,
        entry_id: Option<String>,
    ) -> Result<Vec<TanahpediaPlaceMarker>> {
        tanahpedia_entity_service::get_place_markers(ctx.data::<Database>()?, entry_id.as_deref())
            .await
            .map_err(|e| e.extend())
    }

    /// Place identification pins and polygons for updated map clients, with
    /// the same category/entry scoping as the legacy pin query. Pin fields are
    /// null on polygon-only rows.
    async fn tanahpedia_place_geometries(
        &self,
        ctx: &Context<'_>,
        entry_id: Option<String>,
    ) -> Result<Vec<TanahpediaPlaceGeometry>> {
        tanahpedia_entity_service::get_place_geometries(
            ctx.data::<Database>()?,
            entry_id.as_deref(),
        )
        .await
        .map_err(|e| e.extend())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sea_orm::{DatabaseBackend, MockDatabase, Value};
    use std::collections::BTreeMap;

    fn mock_row(
        values: impl IntoIterator<Item = (&'static str, Value)>,
    ) -> BTreeMap<String, Value> {
        values
            .into_iter()
            .map(|(key, value)| (key.to_string(), value))
            .collect()
    }

    #[tokio::test]
    async fn exposes_polygon_only_place_geometries() {
        let polygon = serde_json::json!({
            "type": "Polygon",
            "coordinates": [[[35.2, 31.7], [35.3, 31.7], [35.3, 31.8], [35.2, 31.7]]],
        });
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<BTreeMap<String, Value>>, _>([
                    vec![mock_row([
                        ("place_id", "pi-polygon".into()),
                        ("place_name", "ירושלים".into()),
                        ("modern_name", Value::String(None)),
                        ("polygon", Value::Json(Some(Box::new(polygon)))),
                        ("latitude", Value::Double(None)),
                        ("longitude", Value::Double(None)),
                        ("entry_unique_name", "ירושלים".into()),
                    ])],
                ])
                .into_connection(),
        );
        let schema = async_graphql::Schema::build(
            TanahpediaEntityQuery,
            async_graphql::EmptyMutation,
            async_graphql::EmptySubscription,
        )
        .data(db)
        .finish();

        let response = schema
            .execute(
                "{ tanahpediaPlaceGeometries { placeId placeName modernName lat lng entryUniqueName polygon { type coordinates } } }",
            )
            .await;

        assert!(response.errors.is_empty(), "{:?}", response.errors);
        let geometries = response.data.into_json().unwrap()["tanahpediaPlaceGeometries"]
            .as_array()
            .unwrap()
            .clone();
        assert_eq!(geometries.len(), 1);
        assert_eq!(geometries[0]["placeId"], "pi-polygon");
        assert_eq!(geometries[0]["lat"], serde_json::Value::Null);
        assert_eq!(geometries[0]["lng"], serde_json::Value::Null);
        assert_eq!(geometries[0]["polygon"]["type"], "Polygon");
        assert_eq!(
            geometries[0]["polygon"]["coordinates"][0][0],
            serde_json::json!([35.2, 31.7])
        );
    }
}
