use std::collections::{BTreeMap, HashSet};

use loro::{LoroDoc, LoroMap, LoroStringValue, LoroValue, ValueOrContainer};
use serde::Deserialize;

use super::{append_field, stored_string};

const FIRST_SHEET: &str = "sheet1";
const MAX_SHEETS: usize = 128;
const MAX_CELLS: usize = 32_768;
const MAX_TABLE_ENTRIES: usize = MAX_SHEETS * 100; // `sheet-tables.ts`
const MAX_SHEET_METADATA_BYTES: usize = 128 * 1024;

/// Filter with the visibility fields in `workbook-metadata.ts`. Never publish
/// their JSON. Merged and filtered sheets keep their names, but their cell
/// visibility needs the product renderer, so omit those cells.
#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Visibility {
    hidden: bool,
    hidden_rows: HashSet<usize>,
    hidden_columns: HashSet<usize>,
    merges: Vec<serde::de::IgnoredAny>,
    auto_filter: Option<serde::de::IgnoredAny>,
    // Inline tables are not the current editor format. Do not assume their
    // cells are visible if an older or otherwise ambiguous layout has them.
    tables: Vec<serde::de::IgnoredAny>,
    #[serde(skip)]
    has_current_table: bool,
}

impl Visibility {
    fn load(metadata: Option<&LoroMap>, id: &str) -> Option<Self> {
        let Some(value) = metadata.and_then(|map| map.get(id)) else {
            return Some(Self::default());
        };
        let encoded = stored_string(Some(value))?;
        if encoded.len() > MAX_SHEET_METADATA_BYTES {
            return None;
        }
        serde_json::from_str(&encoded).ok()
    }

    fn visible_cell(&self, row: usize, column: usize) -> bool {
        self.merges.is_empty()
            && self.auto_filter.is_none()
            && self.tables.is_empty()
            && !self.has_current_table
            && !self.hidden_rows.contains(&row)
            && !self.hidden_columns.contains(&column)
    }
}

pub(super) fn project(doc: &LoroDoc) -> Option<String> {
    let names = doc.try_get_map("spreadsheetSheetNames");
    let values = doc.try_get_map("spreadsheetValues");
    let deleted = doc.try_get_map("spreadsheetDeletedSheets");
    let metadata = doc.try_get_map("spreadsheetSheetMetadata");
    let custom_format = doc.try_get_map("spreadsheetNumberFormats");
    if names.as_ref().is_some_and(|map| map.len() >= MAX_SHEETS)
        || values.as_ref().is_some_and(|map| map.len() > MAX_CELLS)
    {
        return None;
    }

    // Mirror the current named-sheet registry, but omit retained-only and
    // deleted/fallback identities whose visibility depends on undo/revival.
    let mut sheets = BTreeMap::new();
    let mut include_sheet = |id: &str, name: &str| {
        if !valid_name(name)
            || !valid_sheet_id(id)
            || !matches!(
                deleted.as_ref().and_then(|map| map.get(id)),
                None | Some(ValueOrContainer::Value(LoroValue::Bool(false)))
            )
        {
            return;
        }
        if let Some(visibility) = Visibility::load(metadata.as_ref(), id)
            && !visibility.hidden
        {
            sheets.insert(id.to_owned(), (name.to_owned(), visibility));
        }
    };
    if names
        .as_ref()
        .and_then(|map| map.get(FIRST_SHEET))
        .is_none()
    {
        include_sheet(FIRST_SHEET, "Sheet1");
    }
    if let Some(names) = names {
        names.for_each(|id, value| {
            if let Some(name) = stored_string(Some(value)) {
                include_sheet(id, &name);
            }
        });
    }

    let mut body = String::new();
    for (name, _) in sheets.values() {
        append_field(&mut body, name);
    }

    // `table-storage.ts` writes tables to their own map. The editor scopes
    // live keys by splitting once at `!`; unqualified keys belong to sheet1.
    // Presence alone blocks cell text on that sheet: do not parse table
    // values or guess whether overlapping or malformed tables hide rows.
    if let Some(tables) = doc.try_get_map("spreadsheetTables") {
        if tables.len() > MAX_TABLE_ENTRIES {
            return Some(body);
        }
        let mut scoped = true;
        tables.for_each(|key, _| {
            let sheet = key.split_once('!').map_or(FIRST_SHEET, |(sheet, _)| sheet);
            if let Some((_, layout)) = sheets.get_mut(sheet) {
                layout.has_current_table = true;
            } else if !valid_sheet_id(sheet) {
                scoped = false;
            }
        });
        // An unscoped table key is ambiguous. Keep the names, not cells.
        if !scoped {
            return Some(body);
        }
    }

    let mut cells = BTreeMap::<_, LoroStringValue>::new();
    if let Some(values) = values {
        values.for_each(|key, value| {
            let (sheet, address) = match key.split_once('!') {
                // The default sheet's stored fields never have a prefix.
                Some((FIRST_SHEET, _)) => return,
                Some(qualified) => qualified,
                None => (FIRST_SHEET, key),
            };
            let Some((row, column)) = cell_position(address) else {
                return;
            };
            if !sheets
                .get(sheet)
                .is_some_and(|(_, layout)| layout.visible_cell(row, column))
                || custom_format
                    .as_ref()
                    .is_some_and(|map| map.get(key).is_some())
            {
                return;
            }
            if let Some(text) = stored_string(Some(value))
                && !text.starts_with('=')
                && text.len() <= 40_000
                && text.encode_utf16().count() <= 10_000
                && !text.contains('\0')
                // The editor decodes this marker in `cell-mentions.ts`. Do
                // not index the encoded payload or guess at its visible label.
                && !text.contains("<m-")
            {
                cells.insert((sheet.to_owned(), row, column), text);
            }
        });
    }

    for value in cells.values() {
        append_field(&mut body, value.strip_prefix('\'').unwrap_or(value));
        if body.len() >= super::MAX_TEXT_BYTES - 3 {
            break;
        }
    }
    Some(body)
}

fn valid_sheet_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 124
        && name.encode_utf16().count() <= 31
        && name.trim() == name
        && !name.starts_with('\'')
        && !name.ends_with('\'')
        && !name.contains(['[', ']', ':', '*', '?', '/', '\\'])
        && !name.chars().any(|c| c < ' ')
}

fn cell_position(address: &str) -> Option<(usize, usize)> {
    if address.len() > 9 {
        return None;
    }
    let letters = address.bytes().take_while(u8::is_ascii_uppercase).count();
    let (column, row) = address.split_at(letters);
    if !(1..=3).contains(&column.len())
        || !(1..=6).contains(&row.len())
        || row.starts_with('0')
        || !row.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let column = column
        .bytes()
        .fold(0usize, |n, b| n * 26 + usize::from(b - b'A' + 1));
    let row = row.parse::<usize>().ok()?;
    (row <= 100_000 && column <= 16_384).then(|| (row - 1, column - 1))
}
