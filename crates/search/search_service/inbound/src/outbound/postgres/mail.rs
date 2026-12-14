//! Read synced mail through mailbox-scoped indexes, without a queue consumer.

use macro_user_id::{lowercased::Lowercase, user_id::MacroUserId};
use sqlx::PgConnection;
use uuid::Uuid;

use super::database_error;
use crate::domain::postgres::{
    Item, ItemDetails, MailFilter, MailMessage, MessageKey, MessageStart, PostgresSearchError,
    ScannedItem, SearchText, Window,
};

#[tracing::instrument(name = "search.postgres.mail", skip_all, err)]
pub(super) async fn read_mail(
    tx: &mut PgConnection,
    viewer: &MacroUserId<Lowercase<'_>>,
    filter: &MailFilter,
    text: &SearchText,
    start: MessageStart,
    end: Option<MessageKey>,
    window: &mut Window,
) -> Result<(), PostgresSearchError> {
    let before = match start {
        MessageStart::First => None,
        MessageStart::Before(key) => Some(key),
        MessageStart::Done => return Ok(()),
    };
    let pattern = text.mail_pattern();
    let fields = serde_json::json!(&filter.fields);
    let hidden_senders = email_types::sign_in_email::SIGN_IN_SENDERS.map(str::to_owned);
    let rows = sqlx::query_file!(
        "src/outbound/postgres/mail.sql",
        viewer.as_ref(),
        &filter.links,
        before.map(|key| key.created_at),
        before.map_or_else(Uuid::max, |key| key.id),
        end.map(|key| key.created_at),
        end.map_or_else(Uuid::nil, |key| key.id),
        &filter.threads,
        filter.important,
        filter.read,
        text.bodies,
        filter.done,
        pattern,
        &text.terms,
        &text.excluded_terms,
        text.case_sensitive,
        fields,
        &hidden_senders[..],
    )
    .fetch_all(tx)
    .await
    .map_err(database_error)?;
    if let Some(row) = rows.first() {
        if row.overflow {
            return Err(PostgresSearchError::ScopeTooLarge);
        }
        window.bounds.more_mail = row.more;
        window.bounds.mail_end = row
            .bound_id
            .zip(row.bound_time)
            .map(|(id, created_at)| MessageKey { id, created_at });
    }
    for row in rows {
        let (
            Some(id),
            Some(message_id),
            Some(link_id),
            Some(owner),
            Some(created_at),
            Some(updated_at),
        ) = (
            row.thread_id,
            row.message_id,
            row.link_id,
            row.owner,
            row.created_at,
            row.stamp,
        )
        else {
            continue;
        };
        let message = MailMessage {
            message_id,
            link_id,
            sender: row.sender.unwrap_or_default(),
            sender_name: row.sender_name,
            sent_at: row.sent_at,
            is_read: row.is_read.unwrap_or_default(),
            inbox_visible: row.inbox_visible.unwrap_or_default(),
            has_received_mail: row.has_received_mail.unwrap_or_default(),
            is_draft: row.is_draft.unwrap_or_default(),
            is_important: row.is_signal.unwrap_or_default(),
        };
        let name = row.subject.unwrap_or_default();
        if message.is_sign_in(&name) {
            continue;
        }
        let body_excerpt = row.body.filter(|_| !text.name_matches(&name).0);
        window.items.push(ScannedItem {
            item: Item {
                id,
                name,
                owner,
                project_id: None,
                created_at,
                updated_at,
                details: ItemDetails::Email(Box::new(message)),
            },
            body_excerpt,
            body_excluded: false,
            properties: Vec::new(),
        });
    }
    Ok(())
}
