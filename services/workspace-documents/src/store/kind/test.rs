use super::*;
use loro::{ExportMode, TreeParentId};

pub(crate) fn add_rectangle(canvas: &LoroDoc) -> anyhow::Result<()> {
    let root_id = canvas
        .get_map("canvasMeta")
        .get("rootId")
        .and_then(|value| match value {
            ValueOrContainer::Value(LoroValue::String(id)) => Some(id),
            _ => None,
        })
        .ok_or_else(|| anyhow::anyhow!("missing Canvas root id"))?;
    let scene = canvas.get_tree("scene");
    let rectangle = scene.create(TreeParentId::Root)?;
    let node = scene.get_meta(rectangle)?;
    node.insert("id", "rectangle-1")?;
    node.insert("kind", "rectangle")?;
    node.insert("fill", "#ffff00")?;
    node.insert("stroke", "#000000")?;
    node.insert(
        "pose",
        serde_json::from_value::<LoroValue>(serde_json::json!({
            "parentId": root_id.as_str(),
            "transform": [1, 0, 0, 1, 3, 4],
            "world": [1, 0, 0, 1, 3, 4],
            "geometry": {"width": 50, "height": 25}
        }))?,
    )?;
    Ok(())
}

#[test]
fn canonical_rooms_accept_native_edits_and_reject_foreign_formats() -> anyhow::Result<()> {
    let markdown = LoroDoc::from_snapshot(crate::store::SEED)?;
    let sheet = LoroDoc::from_snapshot(SPREADSHEET_SEED)?;
    let canvas = LoroDoc::from_snapshot(CANVAS_SEED)?;
    assert!(RoomKind::Markdown.is_valid(&markdown));
    assert!(RoomKind::Spreadsheet.is_valid(&sheet));
    assert!(RoomKind::Canvas.is_valid(&canvas));
    assert!(!RoomKind::Spreadsheet.is_valid(&markdown));
    assert!(!RoomKind::Canvas.is_valid(&sheet));
    assert!(!RoomKind::Markdown.is_valid(&canvas));

    sheet
        .get_map("spreadsheetValues")
        .insert("A1", "=SUM(B1:B3)")?;
    add_rectangle(&canvas)?;
    for (kind, doc) in [(RoomKind::Spreadsheet, sheet), (RoomKind::Canvas, canvas)] {
        let reload = LoroDoc::from_snapshot(&doc.export(ExportMode::Snapshot)?)?;
        assert!(kind.is_valid(&reload));
        reload.get_map("root").insert("wrong", "Markdown root")?;
        assert!(!kind.is_valid(&reload));
    }
    Ok(())
}
