//! `CALDAV_ITIP_QUEUE=true`: received scheduling messages (iMIP) for the
//! self-hosted CalDAV calendar (interface I5 of
//! `docs/design/selfhost-caldav-calendar.md`).
//!
//! The mailbox projection hands every received message's calendar parts to
//! [`ItipQueue::publish`]; a part whose `METHOD` is `REQUEST`, `REPLY`,
//! `CANCEL` or `COUNTER` on an IMAP inbox goes to the `pg_queue` queue
//! `calendar_caldav_itip` as `{link_id, message_id, sender, ics_base64}`,
//! deduplicated by `message_id:part`. The calendar consumer decides whether
//! the link has a CalDAV account and whether the sender may change anything.

use std::time::Duration;

use base64::{Engine, engine::general_purpose::STANDARD};
use email_api_client::domain::models::CalendarPart;
use models_email::service::link::{Link, UserProvider};
use pg_queue::{OutgoingMessage, PgQueue, QueueSettings};
use uuid::Uuid;

/// The calendar consumer's queue and settings (visibility 60 s, five receives).
pub const ITIP_QUEUE: &str = "calendar_caldav_itip";
const ITIP_SETTINGS: QueueSettings = QueueSettings {
    visibility_timeout: Duration::from_secs(60),
    max_receives: 5,
};
/// A scheduling body larger than this is not a plausible invitation.
const MAX_ICS_BYTES: usize = 1024 * 1024;

/// One queued scheduling message.
#[derive(Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct ItipMessage {
    pub link_id: Uuid,
    pub message_id: Uuid,
    pub sender: Option<String>,
    pub ics_base64: String,
}

/// Publishes received scheduling messages to the calendar.
#[derive(Clone)]
pub struct ItipQueue(PgQueue);

impl ItipQueue {
    pub fn new(db: sqlx::PgPool) -> Self {
        Self(PgQueue::new(db, ITIP_QUEUE, ITIP_SETTINGS))
    }

    /// Queue the scheduling parts of one received message. Parts the
    /// provider did not include inline are skipped.
    pub async fn publish(
        &self,
        link: &Link,
        message_id: Uuid,
        sender: Option<&str>,
        parts: &[CalendarPart],
    ) -> Result<(), pg_queue::QueueError> {
        let messages = scheduling_messages(link.id, link.provider, message_id, sender, parts);
        if messages.is_empty() {
            return Ok(());
        }
        self.0.send(&messages).await.map(|_| ())
    }
}

/// The queue messages for `parts`, in part order.
fn scheduling_messages(
    link_id: Uuid,
    provider: UserProvider,
    message_id: Uuid,
    sender: Option<&str>,
    parts: &[CalendarPart],
) -> Vec<OutgoingMessage> {
    if provider != UserProvider::Imap {
        return Vec::new();
    }
    parts
        .iter()
        .enumerate()
        .filter_map(|(index, part)| {
            let ics = part.inline_data.as_deref()?;
            if ics.len() > MAX_ICS_BYTES || !is_scheduling(ics) {
                return None;
            }
            let body = serde_json::to_string(&ItipMessage {
                link_id,
                message_id,
                sender: sender.map(str::to_owned),
                ics_base64: STANDARD.encode(ics),
            })
            .ok()?;
            // A part without a MIME id is keyed by position, apart from ids.
            let part_key = part.part_id.clone().unwrap_or_else(|| format!("#{index}"));
            Some(OutgoingMessage {
                deduplication_key: Some(format!("{message_id}:{part_key}")),
                ..OutgoingMessage::new(body)
            })
        })
        .collect()
}

/// Whether the calendar object's `METHOD` is one the calendar acts on.
fn is_scheduling(ics: &[u8]) -> bool {
    let Ok(text) = std::str::from_utf8(ics) else {
        return false;
    };
    text.lines().any(|line| {
        let line = line.trim_end_matches('\r');
        line.get(..7)
            .is_some_and(|name| name.eq_ignore_ascii_case("METHOD:"))
            && matches!(
                line[7..].trim().to_ascii_uppercase().as_str(),
                "REQUEST" | "REPLY" | "CANCEL" | "COUNTER"
            )
    })
}

#[cfg(test)]
mod test {
    use super::*;

    fn part(ics: &str, id: Option<&str>) -> CalendarPart {
        CalendarPart {
            part_id: id.map(str::to_owned),
            filename: None,
            mime_type: "text/calendar".into(),
            inline_data: Some(ics.as_bytes().to_vec()),
            provider_attachment_id: None,
        }
    }

    #[test]
    fn only_scheduling_methods_are_queued() {
        assert!(is_scheduling(
            b"BEGIN:VCALENDAR\r\nmethod:reply\r\nEND:VCALENDAR"
        ));
        assert!(is_scheduling(
            b"BEGIN:VCALENDAR\nMETHOD:CANCEL\nEND:VCALENDAR"
        ));
        assert!(!is_scheduling(
            b"BEGIN:VCALENDAR\r\nMETHOD:PUBLISH\r\nEND:VCALENDAR"
        ));
        assert!(!is_scheduling(b"BEGIN:VCALENDAR\r\nEND:VCALENDAR"));
    }

    #[test]
    fn each_part_has_its_own_deduplication_key() {
        let message = Uuid::now_v7();
        let request = "BEGIN:VCALENDAR
METHOD:REQUEST
END:VCALENDAR";
        let parts = [
            part(request, Some("2")),
            part("METHOD:PUBLISH", None),
            part(request, None),
        ];
        let queued = scheduling_messages(
            Uuid::nil(),
            UserProvider::Imap,
            message,
            Some("b@example.com"),
            &parts,
        );
        let keys: Vec<_> = queued
            .iter()
            .map(|message| message.deduplication_key.clone().unwrap())
            .collect();
        assert_eq!(keys, [format!("{message}:2"), format!("{message}:#2")]);
        let body: ItipMessage = serde_json::from_str(&queued[0].body).unwrap();
        assert_eq!(body.sender.as_deref(), Some("b@example.com"));
        assert_eq!(
            STANDARD.decode(body.ics_base64).unwrap(),
            request.as_bytes()
        );
        assert!(
            scheduling_messages(Uuid::nil(), UserProvider::Gmail, message, None, &parts).is_empty()
        );
    }
}
