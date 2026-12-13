//! A hit represents one matching, visible message, not a preview of other
//! messages in its thread. Simple responses cannot rely on sender redaction.

use super::SearchText;
use chrono::{DateTime, Utc};
use uuid::Uuid;

pub(crate) struct MailFilter {
    pub links: Vec<Uuid>,
    pub threads: Vec<Uuid>,
    pub important: Option<bool>,
    pub read: Option<bool>,
    pub done: Option<bool>,
}

pub(crate) struct MailMessage {
    pub link_id: Uuid,
    pub message_id: Uuid,
    pub sender: String,
    pub sender_name: Option<String>,
    pub sent_at: Option<DateTime<Utc>>,
    pub is_read: bool,
    pub inbox_visible: bool,
    pub has_received_mail: bool,
    pub is_draft: bool,
    pub is_important: bool,
}

impl MailMessage {
    pub(crate) fn matches(
        &self,
        text: &SearchText,
        subject: &str,
        body: &str,
    ) -> Option<Option<String>> {
        // The workspace relay has a configurable From address. Exclude its
        // fixed OTP subject before producing highlights or testing code terms.
        if email_types::sign_in_email::is_macro_sign_in_sender(&self.sender)
            || subject
                .trim()
                .eq_ignore_ascii_case("Workspace sign-in code")
        {
            return None;
        }
        let (name_matches, excluded) = text.name_matches(subject);
        if excluded {
            return None;
        }
        if !text.bodies {
            return name_matches.then_some(None);
        }
        let content = format!(
            "{subject}\n{} {}\n{body}",
            self.sender_name.as_deref().unwrap_or_default(),
            self.sender
        );
        let folded;
        let searchable = if text.case_sensitive {
            content.as_str()
        } else {
            folded = content.to_lowercase();
            &folded
        };
        if text
            .excluded_terms
            .iter()
            .any(|term| searchable.contains(term))
            || !text.terms.iter().all(|term| searchable.contains(term))
        {
            return None;
        }
        if name_matches {
            return Some(None);
        }
        let offset = text.terms.iter().find_map(|term| searchable.find(term))?;
        let start = searchable[..offset].chars().count().saturating_sub(80);
        Some(Some(content.chars().skip(start).take(320).collect()))
    }
}
