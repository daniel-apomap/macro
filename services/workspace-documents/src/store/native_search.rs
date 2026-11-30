//! Explicit, local search projections of the private v1 editor formats.
//!
//! Read current registers, not CRDT history, deep JSON, embedded documents or
//! arbitrary strings. An unsupported or over-budget room has no body hit.

mod canvas;
mod spreadsheet;
#[cfg(test)]
mod test;

use loro::{LoroDoc, LoroStringValue, LoroValue, ValueOrContainer};

use super::RoomKind;

pub(super) const MAX_SNAPSHOT_BYTES: i64 = 8 * 1024 * 1024;
const MAX_OPS: usize = 250_000;
const MAX_TEXT_BYTES: usize = 64 * 1024;

pub(super) fn project(kind: RoomKind, doc: &LoroDoc) -> String {
    if doc.len_ops() > MAX_OPS {
        return String::new();
    }
    match kind {
        RoomKind::Markdown => None,
        RoomKind::Spreadsheet => spreadsheet::project(doc),
        RoomKind::Canvas => canvas::project(doc),
    }
    .unwrap_or_default()
}

fn stored_string(value: Option<ValueOrContainer>) -> Option<LoroStringValue> {
    match value {
        Some(ValueOrContainer::Value(LoroValue::String(text))) => Some(text),
        _ => None,
    }
}

fn append(out: &mut String, text: &str) {
    if text.contains('\0') {
        return;
    }
    let bytes = text.len().min(MAX_TEXT_BYTES - out.len());
    out.push_str(&text[..text.floor_char_boundary(bytes)]);
}

fn append_field(out: &mut String, text: &str) {
    let text = text.trim();
    if text.is_empty() || text.contains('\0') {
        return;
    }
    if !out.is_empty() {
        append(out, "\n");
    }
    append(out, text);
}
