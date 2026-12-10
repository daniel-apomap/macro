//! `CALDAV_ITIP_QUEUE=true`: send a calendar scheduling message (iMIP,
//! RFC 6047) from an employee's IMAP inbox for the self-hosted CalDAV
//! calendar (interface I4 of `docs/design/selfhost-caldav-calendar.md`).
//! Providers such as mailbox.org do not send invitations for events written
//! over CalDAV, so the calendar sends them through the user's own mailbox.
//!
//! `POST /internal/links/{link_id}/scheduling-messages` (internal API key)
//! takes `{idempotencyKey, userId, to, subject, textBody, method, ics}` and
//! answers `202 {messageId}`. The message carries the calendar object as its
//! `text/calendar; method=…` body part and as an `invite.ics` attachment, as
//! the event forward does, and goes through the usual send: undo delay, the
//! IMAP engine's exactly-once submission and the Sent copy. The idempotency
//! key binds the message row, so a retry answers the first send's message.

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use email_core::{
    models::{ContactInfo, CreateDraftInput, EmailErr, SendingInboxRequest, SourcedAttachment},
    ports::{EmailFileSendService, SendingInboxResolver},
};
use macro_authorization_inbound::{InternalOnly, MacroAuthorizationExtractor};
use macro_user_id::{email::EmailStr, user_id::MacroUserIdStr};
use uuid::Uuid;

use crate::api::context::{ApiContext, AuthorizationService};

/// Namespace of the message bindings derived from idempotency keys.
const BINDING_NAMESPACE: Uuid = Uuid::from_u128(0x6974_6970_2d73_656e_642d_6d61_696c_0001);
const MAX_RECIPIENTS: usize = 50;
const MAX_ICS_BYTES: usize = 256 * 1024;
const MAX_TEXT_BYTES: usize = 64 * 1024;
const INVITATION_FILE_NAME: &str = "invite.ics";
const INVITATION_FILE_CONTENT_TYPE: &str = "application/ics";

/// The scheduling methods the calendar sends (RFC 5546).
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub(crate) enum Method {
    Request,
    Cancel,
    Reply,
}

impl Method {
    fn as_str(self) -> &'static str {
        match self {
            Self::Request => "REQUEST",
            Self::Cancel => "CANCEL",
            Self::Reply => "REPLY",
        }
    }
}

/// One recipient: an address, or an address with a display name.
#[derive(serde::Deserialize)]
#[serde(untagged)]
pub(crate) enum Recipient {
    Address(String),
    Named { email: String, name: Option<String> },
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SchedulingMessage {
    idempotency_key: Uuid,
    user_id: String,
    to: Vec<Recipient>,
    subject: String,
    text_body: String,
    method: Method,
    ics: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Accepted {
    message_id: Uuid,
}

#[derive(Debug, thiserror::Error)]
pub(crate) enum SchedulingError {
    #[error("scheduling mail is not enabled")]
    Disabled,
    #[error("{0}")]
    Invalid(&'static str),
    #[error("the inbox is not the user's active IMAP inbox")]
    InboxUnavailable,
    #[error("the message could not be queued; retry")]
    Unavailable,
}

impl IntoResponse for SchedulingError {
    fn into_response(self) -> Response {
        let (status, code) = match &self {
            Self::Disabled => (StatusCode::NOT_FOUND, "disabled"),
            Self::Invalid(_) => (StatusCode::BAD_REQUEST, "invalid"),
            Self::InboxUnavailable => (StatusCode::NOT_FOUND, "inbox_unavailable"),
            Self::Unavailable => (StatusCode::SERVICE_UNAVAILABLE, "unavailable"),
        };
        (
            status,
            Json(serde_json::json!({ "code": code, "message": self.to_string() })),
        )
            .into_response()
    }
}

/// The recipients as valid, distinct addresses in the order given.
fn recipients(requested: Vec<Recipient>) -> Result<Vec<ContactInfo>, SchedulingError> {
    let mut seen = std::collections::HashSet::new();
    let mut to = Vec::new();
    for recipient in requested {
        let (email, name) = match recipient {
            Recipient::Address(email) => (email, None),
            Recipient::Named { email, name } => (email, name),
        };
        let email = email.trim().to_owned();
        EmailStr::parse_from_str(&email)
            .map_err(|_| SchedulingError::Invalid("a recipient is not an email address"))?;
        if seen.insert(email.to_ascii_lowercase()) {
            to.push(ContactInfo {
                email,
                name: name.filter(|name| !name.trim().is_empty()),
                photo_url: None,
            });
        }
    }
    if to.is_empty() || to.len() > MAX_RECIPIENTS {
        return Err(SchedulingError::Invalid("between 1 and 50 recipients"));
    }
    Ok(to)
}

/// The calendar object must declare the method the message is sent with.
fn declares(ics: &str, method: Method) -> bool {
    ics.starts_with("BEGIN:VCALENDAR")
        && ics.lines().any(|line| {
            line.trim_end_matches('\r')
                .eq_ignore_ascii_case(&format!("METHOD:{}", method.as_str()))
        })
}

/// The plain body as HTML: escaped, one line per line.
fn text_html(text: &str) -> String {
    let mut html = String::with_capacity(text.len() + 16);
    html.push_str("<div>");
    for character in text.chars() {
        match character {
            '&' => html.push_str("&amp;"),
            '<' => html.push_str("&lt;"),
            '>' => html.push_str("&gt;"),
            '"' => html.push_str("&quot;"),
            '\n' => html.push_str("<br>"),
            '\r' => {}
            other => html.push(other),
        }
    }
    html.push_str("</div>");
    html
}

struct OwnedInbox {
    email_address: String,
}

/// `POST /internal/links/{link_id}/scheduling-messages`
#[tracing::instrument(name = "email.selfhost.scheduling_message", skip_all, fields(%link_id), err(Debug))]
pub(crate) async fn send(
    State(ctx): State<ApiContext>,
    _: MacroAuthorizationExtractor<AuthorizationService, InternalOnly>,
    Path(link_id): Path<Uuid>,
    Json(input): Json<SchedulingMessage>,
) -> Result<(StatusCode, Json<Accepted>), SchedulingError> {
    if !ctx.config.caldav_itip_queue {
        return Err(SchedulingError::Disabled);
    }
    if input.ics.len() > MAX_ICS_BYTES || !declares(&input.ics, input.method) {
        return Err(SchedulingError::Invalid(
            "the calendar object must declare the message's METHOD",
        ));
    }
    if input.text_body.len() > MAX_TEXT_BYTES || input.subject.chars().count() > 998 {
        return Err(SchedulingError::Invalid("the subject or body is too long"));
    }
    let to = recipients(input.to)?;
    let actor = MacroUserIdStr::try_from(input.user_id.clone())
        .map_err(|_| SchedulingError::Invalid("invalid user"))?;
    let inbox = sqlx::query_as!(
        OwnedInbox,
        r#"
        SELECT email_address
        FROM email_links
        WHERE id = $1 AND macro_id = $2 AND provider = 'IMAP'
            AND disconnect_requested_at IS NULL AND deleting_at IS NULL
        "#,
        link_id,
        actor.as_ref(),
    )
    .fetch_optional(&ctx.selfhost.db)
    .await
    .map_err(|_| SchedulingError::Unavailable)?
    .ok_or(SchedulingError::InboxUnavailable)?;
    let email = ctx.email_service.service();
    let sending = email
        .resolve_sending_inbox(
            actor.clone(),
            SendingInboxRequest {
                requested_address: Some(&inbox.email_address),
                replying_to_id: None,
            },
        )
        .await
        .map_err(|error| match error {
            EmailErr::InboxNotFound
            | EmailErr::UnknownSendingInbox { .. }
            | EmailErr::UnverifiedSendingAlias { .. } => SchedulingError::InboxUnavailable,
            _ => SchedulingError::Unavailable,
        })?;
    if sending.link.id != link_id {
        return Err(SchedulingError::InboxUnavailable);
    }
    let mut binding = link_id.as_bytes().to_vec();
    binding.extend_from_slice(input.idempotency_key.as_bytes());
    let document = input.ics.into_bytes();
    let files = vec![
        SourcedAttachment {
            file_name: INVITATION_FILE_NAME.to_owned(),
            content_type: format!("text/calendar; method={}", input.method.as_str()),
            bytes: document.clone(),
            is_inline: true,
        },
        SourcedAttachment {
            file_name: INVITATION_FILE_NAME.to_owned(),
            content_type: INVITATION_FILE_CONTENT_TYPE.to_owned(),
            bytes: document,
            is_inline: false,
        },
    ];
    let draft = CreateDraftInput {
        frozen_signature_html: None,
        draft_generation: 0,
        sender_email: sending.sender_address.clone(),
        db_id: None,
        provider_id: None,
        replying_to_id: None,
        provider_thread_id: None,
        thread_db_id: None,
        subject: input.subject,
        to,
        cc: Vec::new(),
        bcc: Vec::new(),
        body_html: Some(URL_SAFE_NO_PAD.encode(text_html(&input.text_body))),
        body_text: Some(input.text_body),
        body_macro: None,
        body_markdown: None,
        headers_json: None,
        send_time: None,
        // A scheduling message is the calendar's, not a personal email.
        include_signature: Some(false),
        actor: Some(actor),
        // Server-derived, never from a request body: binds the message row
        // to the key, so a retry converges on the first send.
        draft_client_binding: Some(Uuid::new_v5(&BINDING_NAMESPACE, &binding)),
        thread_client_binding: None,
    };
    let message_id = match ctx
        .event_forward_sender
        .send_message_with_files(&sending.link, &sending.accessible_inboxes, draft, files)
        .await
    {
        Ok(sent) => sent.db_id,
        // The key already produced this message: answer it again.
        Err(EmailErr::MessageAlreadySent(id) | EmailErr::MessageDeliveryConflict(id)) => id,
        Err(error) => {
            tracing::warn!(error = ?error, "scheduling message was not queued");
            return Err(SchedulingError::Unavailable);
        }
    };
    Ok((StatusCode::ACCEPTED, Json(Accepted { message_id })))
}

#[cfg(test)]
mod test {
    use super::*;

    #[test]
    fn the_calendar_object_must_declare_the_method() {
        let ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nMETHOD:REQUEST\r\nEND:VCALENDAR\r\n";
        assert!(declares(ics, Method::Request));
        assert!(!declares(ics, Method::Cancel));
        assert!(!declares("METHOD:REQUEST", Method::Request));
    }

    #[test]
    fn recipients_are_valid_and_distinct() {
        let to = recipients(vec![
            Recipient::Address("a@example.com".into()),
            Recipient::Named {
                email: "A@example.com".into(),
                name: Some("A".into()),
            },
            Recipient::Named {
                email: "b@example.com".into(),
                name: Some(" ".into()),
            },
        ])
        .unwrap();
        assert_eq!(to.len(), 2);
        assert_eq!(to[1].name, None);
        assert!(recipients(vec![Recipient::Address("not an address".into())]).is_err());
        assert!(recipients(Vec::new()).is_err());
    }
}
