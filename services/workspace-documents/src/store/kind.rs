//! Native room formats selected by DSS's Document metadata, never by the client.
use loro::{Container, LoroDoc, LoroValue, ValueOrContainer};
use shared_types::document::FileType;

#[cfg(test)]
pub(crate) mod test;

const SPREADSHEET_SEED: &[u8] =
    include_bytes!("../../../../static_assets/spreadsheet-golden.1.bin");
const CANVAS_SEED: &[u8] = include_bytes!("../../../../static_assets/canvas-golden.1.bin");

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum RoomKind {
    Markdown,
    Spreadsheet,
    Canvas,
}

impl RoomKind {
    pub(super) fn from_file_type(file_type: Option<&str>) -> Option<Self> {
        match file_type?.parse::<FileType>().ok()? {
            FileType::Md => Some(Self::Markdown),
            FileType::Spreadsheet => Some(Self::Spreadsheet),
            FileType::Canvas => Some(Self::Canvas),
            _ => None,
        }
    }

    pub(crate) fn creation_seed(self) -> Option<&'static [u8]> {
        match self {
            Self::Markdown => None,
            Self::Spreadsheet => Some(SPREADSHEET_SEED),
            Self::Canvas => Some(CANVAS_SEED),
        }
    }

    /// Protect the editor's root format without interpreting cell values or
    /// scene nodes. Their product validators run in the respective editors.
    pub(super) fn is_valid(self, doc: &LoroDoc) -> bool {
        // The typed get_map accessor also opens missing roots. Inspect the
        // snapshot's actual shallow roots before looking up containers.
        let LoroValue::Map(roots) = doc.get_value() else {
            return false;
        };
        let container = |name: &str| match roots.get(name) {
            Some(LoroValue::Container(id)) => doc.get_container(id.clone()),
            _ => None,
        };
        let md = roots.contains_key("root");
        let sheet = roots.contains_key("spreadsheetMeta");
        let canvas = roots.contains_key("canvasMeta");
        match (self, md, sheet, canvas) {
            (Self::Markdown, true, false, false) => {
                matches!(container("root"), Some(Container::Map(_)))
            }
            (Self::Spreadsheet, false, true, false) => {
                matches!(container("spreadsheetMeta"), Some(Container::Map(meta)) if version_one(meta.get("formatVersion")))
                    && roots.keys().all(|name| {
                        name.starts_with("spreadsheet")
                            && matches!(container(name), Some(Container::Map(_)))
                    })
            }
            (Self::Canvas, false, false, true) => {
                let Some(Container::Map(meta)) = container("canvasMeta") else {
                    return false;
                };
                let Some(ValueOrContainer::Value(LoroValue::String(file))) = meta.get("file")
                else {
                    return false;
                };
                version_one(meta.get("format"))
                    && matches!(container("scene"), Some(Container::Tree(_)))
                    && matches!(meta.get("rootId"), Some(ValueOrContainer::Value(LoroValue::String(id))) if !id.is_empty())
                    && serde_json::from_str::<serde_json::Value>(&file)
                        .is_ok_and(|file| file["version"] == 2)
            }
            _ => false,
        }
    }
}

fn version_one(value: Option<ValueOrContainer>) -> bool {
    match value {
        Some(ValueOrContainer::Value(LoroValue::I64(1))) => true,
        Some(ValueOrContainer::Value(LoroValue::Double(version))) => version == 1.0,
        _ => false,
    }
}
