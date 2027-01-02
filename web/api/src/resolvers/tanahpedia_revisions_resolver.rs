use async_graphql::{Context, ErrorExtensions, Object, Result};

use crate::common::auth::ApiAuth;
use crate::common::website_revalidate::WebsiteRevalidator;
use crate::dtos::tanahpedia_entry_revision::{EntryRevision, SubmitEntryRevisionInput};
use crate::providers::Database;
use crate::services::tanahpedia_revisions_service;

const MAX_REVISIONS_LIMIT: i32 = 200;

#[derive(Default)]
pub struct TanahpediaRevisionsQuery;

#[Object]
impl TanahpediaRevisionsQuery {
    /// List Tanahpedia entry revisions (newest first) for human triage,
    /// optionally filtered by `status` (PENDING / APPLIED / REJECTED) and/or the
    /// targeted `entryId`. `limit` defaults to 50 and clamps to 200, `offset`
    /// paginates.
    ///
    /// Requires an `Authorization: Bearer <TANAHPEDIA_REVISION_API_KEY>` header.
    async fn tanahpedia_entry_revisions(
        &self,
        ctx: &Context<'_>,
        status: Option<String>,
        entry_id: Option<String>,
        limit: Option<i32>,
        offset: Option<i32>,
    ) -> Result<Vec<EntryRevision>> {
        ctx.data::<ApiAuth>()?
            .authorize_revision_manager()
            .map_err(|e| e.extend())?;

        let limit = limit.unwrap_or(50).clamp(1, MAX_REVISIONS_LIMIT) as u64;
        let offset = offset.unwrap_or(0).max(0) as u64;
        Ok(tanahpedia_revisions_service::find_revisions(
            ctx.data::<Database>()?,
            status,
            entry_id,
            limit,
            offset,
        )
        .await
        .map_err(|e| e.extend())?
        .into_iter()
        .map(Into::into)
        .collect())
    }
}

#[derive(Default)]
pub struct TanahpediaRevisionsMutation;

#[Object]
impl TanahpediaRevisionsMutation {
    /// Submit a revision to a Tanahpedia entry from an external AI client.
    ///
    /// Requires an `Authorization: Bearer <TANAHPEDIA_REVISION_API_KEY>` header.
    /// The revision is stored with status `PENDING` for human triage and is never
    /// auto-applied to the live entry.
    async fn submit_entry_revision(
        &self,
        ctx: &Context<'_>,
        input: SubmitEntryRevisionInput,
    ) -> Result<EntryRevision> {
        ctx.data::<ApiAuth>()?
            .authorize_revision_manager()
            .map_err(|e| e.extend())?;

        Ok(
            tanahpedia_revisions_service::create_revision(ctx.data::<Database>()?, input)
                .await
                .map_err(|e| e.extend())?
                .into(),
        )
    }

    /// Apply a stored revision to the live entry (authorized clients only).
    ///
    /// Requires the same `Authorization: Bearer <TANAHPEDIA_REVISION_API_KEY>`
    /// header as submission. The revision row is retained as the change's audit
    /// record and marked `APPLIED`. When the revision has no `entryId` a new
    /// entry is created and linked back to the revision. When the revision
    /// declares `baseRevisionId`, applying while the entry's APPLIED head has
    /// moved elsewhere is rejected as a stale base.
    ///
    /// A content-overwriting apply recomputes that entry's reading metric and
    /// ordered progress blocks in the same transaction; a metadata-only apply
    /// leaves the untouched body's metric alone. After commit the public entry
    /// route (plus the pre-rename route on a unique-name change) is invalidated
    /// and `revalidation` reports that best-effort delivery outcome.
    async fn apply_entry_revision(&self, ctx: &Context<'_>, id: String) -> Result<EntryRevision> {
        ctx.data::<ApiAuth>()?
            .authorize_revision_manager()
            .map_err(|e| e.extend())?;

        let outcome = tanahpedia_revisions_service::apply_revision(
            ctx.data::<Database>()?,
            &WebsiteRevalidator::from_env(),
            id,
        )
        .await
        .map_err(|e| e.extend())?;
        let mut dto = EntryRevision::from(outcome.revision);
        dto.revalidation = Some(outcome.revalidation.as_str().to_string());
        Ok(dto)
    }
}
