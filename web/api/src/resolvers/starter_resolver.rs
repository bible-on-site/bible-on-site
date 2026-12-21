use async_graphql::{Context, ErrorExtensions, Object, Result};

use crate::dtos::article::Article;
use crate::dtos::author::Author;
use crate::dtos::starter::Starter;
use crate::providers::Database;
use crate::services::{
    articles_service, authors_service, perek_illustrations_service, starter_service,
};

#[derive(Default)]
pub struct StarterQuery;

#[Object]
impl StarterQuery {
    /// Get the durable revision of every input in the starter snapshot. Native
    /// clients probe this one-row counter before deciding whether a cached
    /// starter needs the full payload. `null` means the revision migration is
    /// not deployed yet, so callers keep the legacy always-refresh behavior.
    async fn starter_revision(&self, ctx: &Context<'_>) -> Result<Option<String>> {
        let db = ctx.data::<Database>()?;
        starter_service::find_revision(db)
            .await
            .map_err(|e| e.extend())
    }

    /// Get starter data including all authors, all articles, and article counts per perek
    async fn starter(&self, ctx: &Context<'_>) -> Result<Starter> {
        let db = ctx.data::<Database>()?;
        let wants_revision = ctx.look_ahead().field("revision").exists();
        let before_revision = if wants_revision {
            starter_service::find_revision(db)
                .await
                .map_err(|e| e.extend())?
        } else {
            None
        };

        // Fetch authors and article summaries; counts derive from the rows in memory
        let authors = authors_service::find_all(db)
            .await
            .map_err(|e| e.extend())?;

        // Recurring Hebrew-date overrides (#3098) travel with the starter so
        // native clients resolve the daily article offline from cached data.
        // The lookup runs only when the selection asks for it — an older
        // client's starter must never pay for (or fail on) a field it does
        // not read; the service itself degrades a pre-migration database to
        // an empty override map.
        let hebrew_date_overrides = if ctx
            .look_ahead()
            .field("articleHebrewDateOverrides")
            .exists()
        {
            articles_service::find_all_hebrew_date_overrides(db)
                .await
                .map_err(|e| e.extend())?
                .into_iter()
                .map(|model| crate::dtos::starter::ArticleHebrewDateOverride {
                    article_id: model.article_id,
                    hebrew_month: model.hebrew_month as i32,
                    hebrew_day: model.hebrew_day as i32,
                })
                .collect()
        } else {
            Vec::new()
        };

        let perek_illustrations = if ctx.look_ahead().field("perekIllustrations").exists() {
            perek_illustrations_service::find_active(db)
                .await
                .map_err(|e| e.extend())?
        } else {
            Vec::new()
        };

        let all_articles = articles_service::find_all_summaries(db)
            .await
            .map_err(|e| e.extend())?;

        // Counts derive from the rows already fetched — no extra aggregate scans
        let author_article_counts = articles_service::count_by_author(&all_articles);
        let perek_articles_counters = articles_service::count_by_perek(&all_articles);

        // Map authors with their pre-computed article counts
        let authors_with_counts: Vec<Author> = authors
            .into_iter()
            .map(|model| {
                let count = author_article_counts.get(&model.id).copied().unwrap_or(0);
                Author::with_articles_count(model, count)
            })
            .collect();

        // Convert articles to DTOs, then batch-attach reading metrics — one
        // IN query so `readingMetric` on the starter list stays O(1) (#2607).
        // `coveringSources` gets the same treatment when selected so the
        // full-table list never becomes N+1.
        let mut articles: Vec<Article> = all_articles.into_iter().map(Article::from).collect();
        if ctx
            .look_ahead()
            .field("articles")
            .field("revision")
            .exists()
        {
            super::articles_resolver::attach_article_revisions(db, &mut articles).await?;
        }
        if ctx
            .look_ahead()
            .field("articles")
            .field("readingMetric")
            .exists()
        {
            super::articles_resolver::attach_article_reading_metrics(db, &mut articles).await?;
        }
        if ctx
            .look_ahead()
            .field("articles")
            .field("coveringSources")
            .exists()
        {
            super::articles_resolver::attach_article_covering_sources(db, &mut articles).await?;
        }

        let after_revision = if wants_revision {
            starter_service::find_revision(db)
                .await
                .map_err(|e| e.extend())?
        } else {
            None
        };
        let revision = match (before_revision, after_revision) {
            (Some(before), Some(after)) if before == after => Some(before),
            _ => None,
        };

        Ok(Starter {
            revision,
            authors: authors_with_counts,
            articles,
            perek_articles_counters,
            article_hebrew_date_overrides: hebrew_date_overrides,
            perek_illustrations,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use entities::{
        article, article_covering_source, article_hebrew_date, author, tanah_article_metric,
    };
    use sea_orm::{DatabaseBackend, MockDatabase, Value};
    use std::collections::BTreeMap;

    fn article_model(id: i32) -> article::Model {
        article::Model {
            id,
            perek_id: 1,
            author_id: 1,
            article_abstract: None,
            name: format!("Article {id}"),
            priority: 1,
            content: None,
            coverage_verified: false,
        }
    }

    fn author_model(id: i32) -> author::Model {
        author::Model {
            id,
            name: format!("Author {id}"),
            details: String::new(),
        }
    }

    /// Starter article summaries carry the small per-row revision the native
    /// app uses as its durable content-cache key. The lookup is batched in one
    /// query rather than becoming part of the heavy article projection.
    #[tokio::test]
    async fn starter_exposes_article_revisions_when_selected() {
        let revision_row: std::collections::BTreeMap<String, sea_orm::Value> = [
            ("id".to_string(), sea_orm::Value::from(7_i32)),
            ("revision".to_string(), sea_orm::Value::from(4_i32)),
        ]
        .into_iter()
        .collect();
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<author::Model, Vec<_>, _>([vec![author_model(1)]])
                .append_query_results::<article::Model, Vec<_>, _>([vec![article_model(7)]])
                .append_query_results::<std::collections::BTreeMap<String, sea_orm::Value>, Vec<_>, _>([vec![revision_row]])
                .into_connection(),
        );
        let schema = async_graphql::Schema::build(
            StarterQuery,
            async_graphql::EmptyMutation,
            async_graphql::EmptySubscription,
        )
        .data(db)
        .finish();

        let res = schema
            .execute("{ starter { articles { id revision } } }")
            .await;

        assert!(res.errors.is_empty(), "{:?}", res.errors);
        assert_eq!(
            res.data.into_json().unwrap()["starter"]["articles"][0]["revision"].as_i64(),
            Some(4)
        );
    }

    /// A database before the additive migration leaves `revision` null rather
    /// than failing the whole startup payload. This is the server half of the
    /// rollout fallback; the app additionally retries against pre-rollout API
    /// schemas that do not know the GraphQL field at all.
    #[tokio::test]
    async fn starter_revision_degrades_to_null_before_migration() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<author::Model, Vec<_>, _>([vec![author_model(1)]])
                .append_query_results::<article::Model, Vec<_>, _>([vec![article_model(7)]])
                .append_query_errors([sea_orm::DbErr::Custom(
                    "Query Error: Unknown column 'revision' in 'field list' (1054)".to_string(),
                )])
                .into_connection(),
        );
        let schema = async_graphql::Schema::build(
            StarterQuery,
            async_graphql::EmptyMutation,
            async_graphql::EmptySubscription,
        )
        .data(db)
        .finish();

        let res = schema
            .execute("{ starter { articles { id revision } } }")
            .await;

        assert!(res.errors.is_empty(), "{:?}", res.errors);
        assert!(res.data.into_json().unwrap()["starter"]["articles"][0]["revision"].is_null());
    }

    /// Selecting `articles { coveringSources }` on `starter` batch-loads the
    /// full article table's sources in one IN query — never one per article.
    #[tokio::test]
    async fn starter_batches_article_covering_sources_in_one_query() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<author::Model, Vec<_>, _>([vec![author_model(1)]])
                .append_query_results::<article_hebrew_date::Model, Vec<_>, _>([vec![
                    article_hebrew_date::Model {
                        hebrew_month: 11,
                        hebrew_day: 9,
                        article_id: 7,
                        created_at: chrono::Utc::now(),
                    },
                ]])
                .append_query_results::<article::Model, Vec<_>, _>([vec![
                    article_model(1),
                    article_model(2),
                ]])
                .append_query_results::<article_covering_source::Model, Vec<_>, _>([vec![
                    article_covering_source::Model {
                        article_id: 1,
                        perek_id: 3,
                        pasuk: 1,
                        created_at: chrono::Utc::now(),
                    },
                ]])
                .into_connection(),
        );
        let schema = async_graphql::Schema::build(
            StarterQuery,
            async_graphql::EmptyMutation,
            async_graphql::EmptySubscription,
        )
        .data(db)
        .finish();

        let res = schema
            .execute(
                "{ starter { articles { id coveringSources { perekId pasuk } } \
                 articleHebrewDateOverrides { articleId hebrewMonth hebrewDay } } }",
            )
            .await;

        assert!(res.errors.is_empty(), "{:?}", res.errors);
        let data = res.data.into_json().unwrap();
        let overrides = data["starter"]["articleHebrewDateOverrides"]
            .as_array()
            .unwrap()
            .clone();
        assert_eq!(overrides.len(), 1);
        assert_eq!(overrides[0]["articleId"].as_i64(), Some(7));
        assert_eq!(overrides[0]["hebrewMonth"].as_i64(), Some(11));
        assert_eq!(overrides[0]["hebrewDay"].as_i64(), Some(9));
        let articles = data["starter"]["articles"].as_array().unwrap().clone();
        assert_eq!(articles.len(), 2);
        let sources = articles[0]["coveringSources"].as_array().unwrap().clone();
        assert_eq!(sources.len(), 1);
        assert_eq!(sources[0]["perekId"].as_i64(), Some(3));
        assert_eq!(sources[0]["pasuk"].as_i64(), Some(1));
        assert!(
            articles[1]["coveringSources"]
                .as_array()
                .unwrap()
                .is_empty()
        );
    }

    /// The override lookup is gated on the selection (#3098): a starter
    /// query that does not ask for `articleHebrewDateOverrides` must not run
    /// the Hebrew-date query at all — the transaction log asserts no
    /// statement touched the table.
    #[tokio::test]
    async fn starter_skips_hebrew_date_lookup_when_unselected() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<author::Model, Vec<_>, _>([vec![author_model(1)]])
                .append_query_results::<article::Model, Vec<_>, _>([vec![article_model(1)]])
                .append_query_results::<tanah_article_metric::Model, Vec<_>, _>([Vec::<
                    tanah_article_metric::Model,
                >::new(
                )])
                .into_connection(),
        );
        let schema = async_graphql::Schema::build(
            StarterQuery,
            async_graphql::EmptyMutation,
            async_graphql::EmptySubscription,
        )
        .data(db.clone())
        .finish();

        let res = schema
            .execute("{ starter { authors { id } articles { id } } }")
            .await;

        assert!(res.errors.is_empty(), "{:?}", res.errors);
        let log = format!("{:?}", db.get_connection().clone().into_transaction_log());
        assert!(
            !log.contains("tanah_article_hebrew_date"),
            "unselected override field still queried the table: {log}"
        );
    }

    /// A staggered rollout deploys the API before the migration: on a
    /// database without `tanah_article_hebrew_date` the selected field
    /// degrades to an empty list instead of failing the whole starter.
    #[tokio::test]
    async fn starter_degrades_hebrew_date_overrides_before_migration() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<author::Model, Vec<_>, _>([vec![author_model(1)]])
                .append_query_errors([sea_orm::DbErr::Custom(
                    "Query Error: Table 'tanah.tanah_article_hebrew_date' doesn't exist (1146)"
                        .to_string(),
                )])
                .append_query_results::<article::Model, Vec<_>, _>([vec![article_model(1)]])
                .append_query_results::<tanah_article_metric::Model, Vec<_>, _>([Vec::<
                    tanah_article_metric::Model,
                >::new(
                )])
                .into_connection(),
        );
        let schema = async_graphql::Schema::build(
            StarterQuery,
            async_graphql::EmptyMutation,
            async_graphql::EmptySubscription,
        )
        .data(db)
        .finish();

        let res = schema
            .execute(
                "{ starter { articles { id } \
                 articleHebrewDateOverrides { articleId hebrewMonth hebrewDay } } }",
            )
            .await;

        assert!(res.errors.is_empty(), "{:?}", res.errors);
        let data = res.data.into_json().unwrap();
        assert!(
            data["starter"]["articleHebrewDateOverrides"]
                .as_array()
                .unwrap()
                .is_empty()
        );
        assert_eq!(data["starter"]["articles"].as_array().unwrap().len(), 1);
    }

    fn revision_row(revision: i64) -> BTreeMap<String, Value> {
        BTreeMap::from([("revision".to_string(), Value::BigInt(Some(revision)))])
    }

    #[tokio::test]
    async fn starter_revision_in_snapshot_is_validated_around_the_multi_query_fetch() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<_>, _>([vec![revision_row(
                    42,
                )]])
                .append_query_errors([sea_orm::DbErr::Custom(
                    "Query Error: Table 'tanah.tanah_perek_image' doesn't exist (1146)".to_string(),
                )])
                .append_query_results::<author::Model, Vec<_>, _>([vec![author_model(1)]])
                .append_query_results::<article::Model, Vec<_>, _>([vec![article_model(1)]])
                .append_query_results::<BTreeMap<String, Value>, Vec<_>, _>([vec![revision_row(
                    42,
                )]])
                .append_query_errors([sea_orm::DbErr::Custom(
                    "Query Error: Table 'tanah.tanah_perek_image' doesn't exist (1146)".to_string(),
                )])
                .into_connection(),
        );
        let schema = async_graphql::Schema::build(
            StarterQuery,
            async_graphql::EmptyMutation,
            async_graphql::EmptySubscription,
        )
        .data(db)
        .finish();

        let res = schema
            .execute("{ starter { revision authors { id } articles { id } } }")
            .await;

        assert!(res.errors.is_empty(), "{:?}", res.errors);
        let data = res.data.into_json().unwrap();
        assert_eq!(data["starter"]["revision"].as_str(), Some("42"));
    }

    #[tokio::test]
    async fn starter_revision_in_snapshot_is_null_when_a_write_races_the_fetch() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<_>, _>([vec![revision_row(
                    42,
                )]])
                .append_query_errors([sea_orm::DbErr::Custom(
                    "Query Error: Table 'tanah.tanah_perek_image' doesn't exist (1146)".to_string(),
                )])
                .append_query_results::<author::Model, Vec<_>, _>([vec![author_model(1)]])
                .append_query_results::<article::Model, Vec<_>, _>([vec![article_model(1)]])
                .append_query_results::<BTreeMap<String, Value>, Vec<_>, _>([vec![revision_row(
                    43,
                )]])
                .append_query_errors([sea_orm::DbErr::Custom(
                    "Query Error: Table 'tanah.tanah_perek_image' doesn't exist (1146)".to_string(),
                )])
                .into_connection(),
        );
        let schema = async_graphql::Schema::build(
            StarterQuery,
            async_graphql::EmptyMutation,
            async_graphql::EmptySubscription,
        )
        .data(db)
        .finish();

        let res = schema
            .execute("{ starter { revision authors { id } articles { id } } }")
            .await;

        assert!(res.errors.is_empty(), "{:?}", res.errors);
        let data = res.data.into_json().unwrap();
        assert!(data["starter"]["revision"].is_null());
    }

    fn perek_image_row(id: u32, perek_id: i32) -> BTreeMap<String, Value> {
        [
            ("id", Value::Unsigned(Some(id))),
            ("perek_id", Value::Int(Some(perek_id))),
            ("sort_order", Value::SmallUnsigned(Some(2))),
            ("alt_text", Value::String(Some("תיאור נגיש".to_string()))),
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
    async fn starter_exposes_perek_illustrations_only_when_selected() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<author::Model, Vec<_>, _>([vec![author_model(1)]])
                .append_query_results::<BTreeMap<String, Value>, Vec<_>, _>([vec![
                    perek_image_row(7, 1),
                ]])
                .append_query_results::<article::Model, Vec<_>, _>([vec![article_model(1)]])
                .into_connection(),
        );
        let schema = async_graphql::Schema::build(
            StarterQuery,
            async_graphql::EmptyMutation,
            async_graphql::EmptySubscription,
        )
        .data(db)
        .finish();

        let res = schema
            .execute(
                r#"{ starter { articles { id }
                    perekIllustrations { id perekId sortOrder altText caption captionMarkdown
                        description credit variants { role format width height s3Key bytes } } } }"#,
            )
            .await;

        assert!(res.errors.is_empty(), "{:?}", res.errors);
        let data = res.data.into_json().unwrap();
        let images = data["starter"]["perekIllustrations"].as_array().unwrap();
        assert_eq!(images.len(), 1);
        assert_eq!(images[0]["id"].as_i64(), Some(7));
        assert_eq!(images[0]["perekId"].as_i64(), Some(1));
        assert_eq!(images[0]["sortOrder"].as_i64(), Some(2));
        assert_eq!(images[0]["altText"].as_str(), Some("תיאור נגיש"));
        assert_eq!(images[0]["caption"].as_str(), Some("כיתוב"));
        assert_eq!(images[0]["captionMarkdown"].as_str(), Some("**כיתוב**"));
        assert_eq!(images[0]["description"].as_str(), Some("תיאור ארוך"));
        assert_eq!(images[0]["credit"].as_str(), Some("קרדיט"));
        let variants = images[0]["variants"].as_array().unwrap();
        assert_eq!(variants.len(), 1);
        assert_eq!(variants[0]["role"].as_str(), Some("display"));
        assert_eq!(variants[0]["format"].as_str(), Some("webp"));
        assert_eq!(variants[0]["width"].as_i64(), Some(1024));
        assert_eq!(variants[0]["height"].as_i64(), Some(576));
        assert_eq!(variants[0]["s3Key"].as_str(), Some("perakim/1/image.webp"));
        assert_eq!(variants[0]["bytes"].as_i64(), Some(1234));
    }

    #[tokio::test]
    async fn starter_surfaces_perek_illustration_database_errors() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<author::Model, Vec<_>, _>([vec![author_model(1)]])
                .append_query_errors([sea_orm::DbErr::Custom(
                    "illustrations connection reset".to_string(),
                )])
                .into_connection(),
        );
        let schema = async_graphql::Schema::build(
            StarterQuery,
            async_graphql::EmptyMutation,
            async_graphql::EmptySubscription,
        )
        .data(db)
        .finish();

        let res = schema
            .execute("{ starter { articles { id } perekIllustrations { id } } }")
            .await;

        assert!(
            !res.errors.is_empty(),
            "the image lookup failure must surface"
        );
        assert_eq!(res.errors[0].message, "Internal Server Error");
    }

    #[tokio::test]
    async fn starter_surfaces_article_summary_database_errors_after_the_image_lookup() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<author::Model, Vec<_>, _>([vec![author_model(1)]])
                .append_query_results::<BTreeMap<String, Value>, Vec<_>, _>([Vec::new()])
                .append_query_errors([sea_orm::DbErr::Custom(
                    "articles connection reset".to_string(),
                )])
                .into_connection(),
        );
        let schema = async_graphql::Schema::build(
            StarterQuery,
            async_graphql::EmptyMutation,
            async_graphql::EmptySubscription,
        )
        .data(db)
        .finish();

        let res = schema
            .execute("{ starter { articles { id } perekIllustrations { id } } }")
            .await;

        assert!(
            !res.errors.is_empty(),
            "the article lookup failure must surface"
        );
        assert_eq!(res.errors[0].message, "Internal Server Error");
    }

    #[tokio::test]
    async fn starter_does_not_query_perek_images_without_the_selection() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<author::Model, Vec<_>, _>([vec![author_model(1)]])
                .append_query_results::<article::Model, Vec<_>, _>([vec![article_model(1)]])
                .into_connection(),
        );
        let schema = async_graphql::Schema::build(
            StarterQuery,
            async_graphql::EmptyMutation,
            async_graphql::EmptySubscription,
        )
        .data(db)
        .finish();

        let res = schema.execute("{ starter { articles { id } } }").await;

        assert!(res.errors.is_empty(), "{:?}", res.errors);
        let database = schema.data::<Database>().unwrap();
        let log = format!(
            "{:?}",
            database.get_connection().clone().into_transaction_log()
        );
        assert!(!log.contains("tanah_perek_image"), "{log}");
    }

    #[tokio::test]
    async fn starter_revision_returns_the_durable_counter() {
        let row = BTreeMap::from([("revision".to_string(), Value::BigInt(Some(42)))]);
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_results::<BTreeMap<String, Value>, Vec<_>, _>([vec![row]])
                .append_query_errors([sea_orm::DbErr::Custom(
                    "Query Error: Table 'tanah.tanah_perek_image' doesn't exist (1146)".to_string(),
                )])
                .into_connection(),
        );
        let schema = async_graphql::Schema::build(
            StarterQuery,
            async_graphql::EmptyMutation,
            async_graphql::EmptySubscription,
        )
        .data(db)
        .finish();

        let res = schema.execute("{ starterRevision }").await;

        assert!(res.errors.is_empty(), "{:?}", res.errors);
        let data = res.data.into_json().unwrap();
        assert_eq!(data["starterRevision"].as_str(), Some("42"));
    }

    #[tokio::test]
    async fn starter_revision_degrades_before_migration() {
        let db = Database::from_connection(
            MockDatabase::new(DatabaseBackend::MySql)
                .append_query_errors([sea_orm::DbErr::Custom(
                    "Query Error: Table 'tanah.tanah_starter_revision' doesn't exist (1146)"
                        .to_string(),
                )])
                .into_connection(),
        );
        let schema = async_graphql::Schema::build(
            StarterQuery,
            async_graphql::EmptyMutation,
            async_graphql::EmptySubscription,
        )
        .data(db)
        .finish();

        let res = schema.execute("{ starterRevision }").await;

        assert!(res.errors.is_empty(), "{:?}", res.errors);
        let data = res.data.into_json().unwrap();
        assert!(data["starterRevision"].is_null());
    }
}
