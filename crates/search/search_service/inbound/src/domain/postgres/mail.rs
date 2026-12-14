//! A hit represents one matching, visible message, not a preview of other
//! messages in its thread. Simple responses cannot rely on sender redaction.

use super::SearchText;
use chrono::{DateTime, Utc};
use item_filters::EmailFilters;
use uuid::Uuid;

pub(crate) struct MailFilter {
    pub links: Vec<Uuid>,
    pub threads: Vec<Uuid>,
    pub important: Option<bool>,
    pub read: Option<bool>,
    pub done: Option<bool>,
    pub fields: EmailFilters,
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
    pub(crate) fn is_sign_in(&self, subject: &str) -> bool {
        email_types::sign_in_email::is_macro_sign_in_sender(&self.sender)
            || subject
                .trim()
                .eq_ignore_ascii_case("Workspace sign-in code")
    }
}

impl SearchText {
    /// Use a selective literal for discovery. Short words have no usable
    /// trigram; they still participate in the final, literal message check.
    pub(crate) fn mail_pattern(&self) -> Option<String> {
        let term = self
            .terms
            .iter()
            .filter(|s| {
                s.split(|c: char| !c.is_alphanumeric())
                    .any(|w| w.chars().count() >= 3)
            })
            .max_by_key(|s| s.len())?;
        let literal = term
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        Some(format!("%{literal}%"))
    }
}
