//! Primary PostgreSQL adapter for the self-hosted search sources.

mod mail;
mod messages;
mod properties;

use std::collections::HashMap;

use document_sub_type::DocumentSubType;
use item_filters::NotificationState;
use macro_user_id::{lowercased::Lowercase, user_id::MacroUserId};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use crate::domain::postgres::{
    Bounds, Item, ItemDetails, Kind, MessageStart, PostgresSearchError, ScannedItem, SearchQuery,
    SearchSource, Starts, Window,
};

const WINDOW: i64 = 256;
const MAX_SOURCES: i64 = 128;
const CHANNEL_NOTIFICATION_WINDOW: i64 = 128;
const MAX_BODY_CHARS: i32 = 65_536;

/// Configured storage identity of the private Drive search projection.
#[derive(Clone)]
pub struct PrivateDriveSearchStore {
    /// Normalized HTTPS origin used by the publisher.
    pub origin: String,
    /// Canonical document bucket.
    pub bucket: String,
}

pub(crate) struct PgSearchSource {
    pub pool: PgPool,
    pub drive: Option<PrivateDriveSearchStore>,
}

impl SearchSource for PgSearchSource {
    #[tracing::instrument(name = "search.postgres.window", skip_all, err)]
    async fn window(
        &self,
        viewer: &MacroUserId<Lowercase<'_>>,
        query: &SearchQuery,
        starts: Starts,
        within: Option<Bounds>,
    ) -> Result<Window, PostgresSearchError> {
        let mut tx = self
            .pool
            .begin_with("BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            .await
            .map_err(database_error)?;
        sqlx::query!("SET LOCAL statement_timeout = '2s'")
            .execute(&mut *tx)
            .await
            .map_err(database_error)?;
        let mut window = Window::default();
        let item_end = within.and_then(|bounds| bounds.item_end);
        if let Some(after) = starts.items
            && (within.is_none() || item_end.is_some())
            && !query.filters.is_empty()
        {
            window =
                read_items(&mut tx, viewer, query, after, item_end, self.drive.as_ref()).await?;
        }
        let message_end = within.and_then(|bounds| bounds.message_end);
        if let Some(threads) = query.threads.as_ref()
            && !matches!(starts.messages, MessageStart::Done)
            && (within.is_none() || message_end.is_some())
        {
            messages::read_messages(
                &mut tx,
                viewer,
                threads,
                &query.text,
                starts.messages,
                message_end,
                &mut window,
            )
            .await?;
        }
        let mail_end = within.and_then(|bounds| bounds.mail_end);
        if let Some(mail) = &query.mail
            && !matches!(starts.mail, MessageStart::Done)
            && (within.is_none() || mail_end.is_some())
        {
            mail::read_mail(
                &mut tx,
                viewer,
                mail,
                &query.text,
                starts.mail,
                mail_end,
                &mut window,
            )
            .await?;
        }
        tx.commit().await.map_err(database_error)?;
        Ok(window)
    }
}

#[tracing::instrument(name = "search.postgres.items", skip_all, err)]
async fn read_items(
    tx: &mut PgConnection,
    viewer: &MacroUserId<Lowercase<'_>>,
    query: &SearchQuery,
    after: Uuid,
    through: Option<Uuid>,
    drive: Option<&PrivateDriveSearchStore>,
) -> Result<Window, PostgresSearchError> {
    let (kinds, state_masks): (Vec<_>, Vec<_>) = query
        .filters
        .iter()
        .map(|(kind, filter)| (kind.as_str().to_owned(), state_mask(&filter.states)))
        .unzip();
    let is_email_attachment = query
        .filters
        .iter()
        .find(|(kind, _)| *kind == Kind::Document)
        .and_then(|(_, filter)| filter.is_email_attachment);
    let rows = sqlx::query_file!(
        "src/outbound/postgres/items.sql",
        viewer.as_ref(),
        after,
        through.unwrap_or_else(Uuid::max),
        &kinds,
        &state_masks,
        WINDOW + 1,
        MAX_SOURCES,
        is_email_attachment,
        CHANNEL_NOTIFICATION_WINDOW + 1,
    )
    .fetch_all(&mut *tx)
    .await
    .map_err(database_error)?;

    let mut window = Window::default();
    if let Some(first) = rows.first() {
        if first.too_many_sources {
            return Err(PostgresSearchError::ScopeTooLarge);
        }
        window.bounds.item_end = first.through;
        window.bounds.more_items = first.more;
    }

    let mut document_ids = Vec::new();
    let mut private_drive_ids = Vec::new();
    for row in rows {
        let (Some(id), Some(kind), Some(name), Some(owner), Some(created_at), Some(updated_at)) = (
            row.id,
            row.kind,
            row.name,
            row.owner,
            row.created_at,
            row.updated_at,
        ) else {
            continue;
        };
        let Some(kind) = Kind::parse(&kind) else {
            continue;
        };
        let details = match kind {
            Kind::Document => ItemDetails::Document {
                file_type: row.file_type,
                sub_type: row.sub_type,
            },
            Kind::Chat => ItemDetails::Chat,
            Kind::Project => ItemDetails::Project,
            Kind::Channel => {
                let Some(channel_type) = row.channel_type else {
                    continue;
                };
                ItemDetails::Channel { channel_type }
            }
            Kind::AgentSession => {
                let Some(bot_id) = row.bot_id else { continue };
                ItemDetails::AgentSession { bot_id }
            }
            Kind::ChannelMessage | Kind::Email => continue,
        };
        let item = Item {
            id,
            name,
            owner,
            project_id: row.project_id,
            created_at,
            updated_at,
            details,
        };
        if !query
            .filters
            .iter()
            .any(|(wanted, filter)| *wanted == kind && filter.matches(&item))
        {
            continue;
        }
        if row.notification_scope_exhausted {
            let (matches, excluded) = query.text.name_matches(&item.name);
            if matches && !excluded {
                return Err(PostgresSearchError::ScopeTooLarge);
            }
            continue;
        }
        if query.text.bodies
            && let ItemDetails::Document {
                file_type: Some(file_type),
                ..
            } = &item.details
        {
            match file_type.as_str() {
                "md" | "spreadsheet" | "canvas" => document_ids.push(id.to_string()),
                "pdf" | "docx" | "pptx" if drive.is_some() => {
                    private_drive_ids.push(id.to_string())
                }
                _ => {}
            }
        }
        window.items.push(ScannedItem {
            item,
            body_excerpt: None,
            body_excluded: false,
            properties: Vec::new(),
        });
    }

    // Only keys admitted in this primary snapshot reach the projection.
    let mut bodies = HashMap::new();
    if !document_ids.is_empty() {
        let rows = sqlx::query_file!(
            "src/outbound/postgres/document_bodies.sql",
            &document_ids,
            &query.text.terms,
            &query.text.excluded_terms,
            query.text.case_sensitive,
            MAX_BODY_CHARS,
        )
        .fetch_all(&mut *tx)
        .await
        .map_err(database_error)?;
        bodies.extend(
            rows.into_iter()
                .map(|row| (row.id, (row.excerpt, row.excluded))),
        );
    }
    if let Some(drive) = drive
        && !private_drive_ids.is_empty()
    {
        let rows = sqlx::query_file!(
            "src/outbound/postgres/private_drive_bodies.sql",
            &private_drive_ids,
            &query.text.terms,
            &query.text.excluded_terms,
            query.text.case_sensitive,
            drive.origin,
            drive.bucket,
            viewer.as_ref(),
        )
        .fetch_all(&mut *tx)
        .await
        .map_err(database_error)?;
        bodies.extend(
            rows.into_iter()
                .map(|row| (row.id, (row.excerpt, row.excluded))),
        );
    }
    for row in &mut window.items {
        if row.item.details.kind() == Kind::Document
            && let Some((excerpt, excluded)) = bodies.remove(&row.item.id)
        {
            row.body_excerpt = excerpt;
            row.body_excluded = excluded;
        }
    }
    properties::read_properties(tx, viewer, query, &mut window.items).await?;
    Ok(window)
}

fn state_mask(states: &[NotificationState]) -> i16 {
    states.iter().fold(0, |mask, state| {
        mask | match state {
            NotificationState::Unseen => 1,
            NotificationState::Seen => 2,
            NotificationState::Done => 4,
        }
    })
}

fn database_error(error: sqlx::Error) -> PostgresSearchError {
    PostgresSearchError::Database(rootcause::Report::new(error).into_dynamic())
}
