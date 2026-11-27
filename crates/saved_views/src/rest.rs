//! Shared REST contract for versioned saved-view definitions.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    View,
    domain::{Cursor, Error, Page},
};

const DEFAULT_PAGE_SIZE: u32 = 25;
const MAX_PAGE_SIZE: u32 = 50;

/// A saved filter definition, not a snapshot of matching entities.
#[derive(Serialize, Deserialize, Debug, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct SavedViewDefinition {
    /// Stable identity of this definition.
    id: Uuid,
    /// User who owns and can edit this definition.
    owner_id: String,
    /// Display name chosen by the owner.
    name: String,
    /// Versioned configuration interpreted by the consuming feature, with its
    /// `kind` (such as `email` or `task`) and `version`.
    #[schema(value_type = Object)]
    config: serde_json::Value,
    /// Icon and color metadata, separate from configuration.
    appearance: Option<model_entity::EntityAppearance>,
    /// Team with access, or absent when the definition is private.
    shared_team_id: Option<Uuid>,
    /// Current revision, required by updates and deletion.
    revision: i64,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

impl From<View> for SavedViewDefinition {
    fn from(view: View) -> Self {
        Self {
            id: view.id,
            owner_id: view.user_id,
            name: view.name,
            config: view.config,
            appearance: view.appearance,
            shared_team_id: view.shared_team_id,
            revision: view.revision,
            created_at: view.created_at,
            updated_at: view.updated_at,
        }
    }
}

/// A page in the viewer's own order, then by creation time and ID.
#[derive(Serialize, Deserialize, Debug, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct SavedViewDefinitionPage {
    /// Definitions the viewer can currently access.
    views: Vec<SavedViewDefinition>,
    /// Opaque cursor for the next page, absent when the listing is complete.
    next_cursor: Option<String>,
}

impl TryFrom<Page> for SavedViewDefinitionPage {
    type Error = Error;

    fn try_from(page: Page) -> Result<Self, Error> {
        let next_cursor = page
            .next
            .map(|cursor| serde_json::to_string(&(cursor.position, cursor.created_at, cursor.id)))
            .transpose()
            .map_err(|error| Error::Internal(rootcause::Report::new(error).into_dynamic()))?;
        Ok(Self {
            views: page.views.into_iter().map(Into::into).collect(),
            next_cursor,
        })
    }
}

#[derive(Deserialize, Debug, IntoParams)]
#[into_params(parameter_in = Query)]
#[serde(rename_all = "camelCase")]
pub struct ListSavedViewDefinitionsParams {
    /// Only definitions of this consumer kind, such as `email`.
    pub kind: Option<String>,
    /// Page size, 1 to 50; defaults to 25.
    first: Option<u32>,
    /// `nextCursor` from the previous page.
    after: Option<String>,
}

impl ListSavedViewDefinitionsParams {
    /// Validate the limit and decode the cursor shared by REST and GraphQL.
    pub fn paging(&self) -> Result<(u32, Option<Cursor>), Error> {
        let first = self.first.unwrap_or(DEFAULT_PAGE_SIZE);
        if !(1..=MAX_PAGE_SIZE).contains(&first) {
            return Err(Error::Invalid);
        }
        let after = self
            .after
            .as_deref()
            .map(|raw| {
                serde_json::from_str::<(Option<i32>, DateTime<Utc>, Uuid)>(raw)
                    .map(|(position, created_at, id)| Cursor {
                        position,
                        created_at,
                        id,
                    })
                    .map_err(|_| Error::Invalid)
            })
            .transpose()?;
        Ok((first, after))
    }
}

#[derive(Deserialize, Debug, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreateSavedViewDefinitionRequest {
    /// Client-chosen ID, reused to retry the same creation; generated when absent.
    pub id: Option<Uuid>,
    /// Nonempty display name, at most 120 characters.
    pub name: String,
    /// Consumer configuration with its `kind` and `version`, at most 32 KiB.
    #[schema(value_type = Object)]
    pub config: serde_json::Value,
    /// Team to share with, which the creator must belong to.
    pub shared_team_id: Option<Uuid>,
    /// Optional initial icon and color metadata; retries retain the original value.
    pub appearance: Option<model_entity::EntityAppearance>,
}

/// An explicit sharing change: a team, or `null` to make the definition private.
#[derive(Deserialize, Debug, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct SavedViewSharingRequest {
    pub team_id: Option<Uuid>,
}

#[derive(Deserialize, Debug, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSavedViewDefinitionRequest {
    /// Revision that must still be current when the update commits.
    pub expected_revision: i64,
    /// Replacement name; absent keeps the current one.
    pub name: Option<String>,
    /// Complete replacement configuration; absent keeps the current one.
    #[schema(value_type = Option<Object>)]
    pub config: Option<serde_json::Value>,
    /// Sharing change; absent keeps the current share.
    pub sharing: Option<SavedViewSharingRequest>,
}

#[derive(Deserialize, Debug, IntoParams)]
#[into_params(parameter_in = Query)]
#[serde(rename_all = "camelCase")]
pub struct DeleteSavedViewDefinitionParams {
    /// Revision that must still be current when the deletion commits.
    pub expected_revision: i64,
}

#[derive(Deserialize, Debug, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ReorderSavedViewDefinitionsRequest {
    /// Consumer kind whose order is replaced, such as `email`.
    pub kind: String,
    /// Visible definitions of that kind in their new order, at most 200;
    /// definitions left out follow them by creation time.
    pub ids: Vec<Uuid>,
}
