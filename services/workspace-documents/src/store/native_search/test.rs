use super::*;
use loro::{ExportMode, LoroText, TreeParentId};

#[test]
fn spreadsheet_indexes_live_named_sheets_and_literal_cells_only() -> anyhow::Result<()> {
    let kind = RoomKind::Spreadsheet;
    let doc = LoroDoc::from_snapshot(kind.creation_seed().expect("workbook seed"))?;
    let names = doc.get_map("spreadsheetSheetNames");
    names.insert("sheet1", "Current plan")?;
    names.insert("another", "Supply list")?;
    names.insert("hidden", "Invisible sheet name")?;
    names.insert("deleted", "Deleted sheet name")?;
    names.insert("merged", "Merged sheet")?;
    doc.get_map("spreadsheetSheetMetadata").insert(
        "sheet1",
        r#"{"notes":{"A1":"Unindexed cell note"},"hiddenRows":[1],"hiddenColumns":[1]}"#,
    )?;
    doc.get_map("spreadsheetSheetMetadata")
        .insert("hidden", r#"{"hidden":true}"#)?;
    doc.get_map("spreadsheetSheetMetadata")
        .insert("merged", r#"{"merges":["A1:B1"]}"#)?;
    doc.get_map("spreadsheetDeletedSheets")
        .insert("deleted", true)?;
    let cells = doc.get_map("spreadsheetValues");
    cells.insert("A1", "Visible workbook cell")?;
    cells.insert("A2", "Hidden row payload")?;
    cells.insert("B1", "Hidden column payload")?;
    cells.insert("A3", "=CONCAT(\"Formula payload\")")?;
    cells.insert("A4", "Explicit format payload")?;
    cells.insert("XFE1", "Invalid address payload")?;
    cells.insert("A100001", "Out of bounds payload")?;
    cells.insert("sheet1!A5", "Wrong default sheet key payload")?;
    cells.insert("hidden!A1", "Invisible cell payload")?;
    cells.insert("deleted!A1", "Deleted cell payload")?;
    cells.insert("unknown!A1", "Unknown sheet payload")?;
    cells.insert("merged!B1", "Hidden merged payload")?;
    cells.insert("another!A1", "'Visible second sheet cell")?;
    cells
        .insert_container("A5", LoroText::new())?
        .insert(0, "Container payload")?;
    doc.get_map("spreadsheetNumberFormats")
        .insert("A4", ";;;")?;
    doc.commit();

    let persisted = LoroDoc::from_snapshot(&doc.export(ExportMode::Snapshot)?)?;
    let text = project(kind, &persisted);
    assert_eq!(
        text,
        "Supply list\nMerged sheet\nCurrent plan\nVisible second sheet cell\nVisible workbook cell"
    );
    persisted.get_map("spreadsheetValues").delete("A1")?;
    assert!(!project(kind, &persisted).contains("Visible workbook cell"));
    Ok(())
}

#[test]
fn spreadsheet_omits_encoded_mentions_but_keeps_neighboring_literal_cells() -> anyhow::Result<()> {
    let kind = RoomKind::Spreadsheet;
    let doc = LoroDoc::from_snapshot(kind.creation_seed().expect("workbook seed"))?;
    let cells = doc.get_map("spreadsheetValues");
    cells.insert(
        "A1",
        r#"Assigned to <m-user-mention>{"userId":"hidden-user-key","email":"fixture@example.test","displayName":"Fixture label"}</m-user-mention>"#,
    )?;
    cells.insert(
        "A2",
        r#"<m-document-mention>{"documentId":"hidden-document-key","documentName":"Fixture document","blockName":"md","blockParams":{"section":"hidden-route-param"}}</m-document-mention>"#,
    )?;
    cells.insert(
        "A3",
        r#"<m-date-mention>{"date":"2026-01-01T00:00:00Z","displayFormat":"Fixture date"}</m-date-mention>"#,
    )?;
    cells.insert("B1", "Searchable neighboring cell")?;
    doc.commit();

    let persisted = LoroDoc::from_snapshot(&doc.export(ExportMode::Snapshot)?)?;
    assert_eq!(
        project(kind, &persisted),
        "Sheet1\nSearchable neighboring cell"
    );
    Ok(())
}

#[test]
fn spreadsheet_suppresses_cells_under_current_or_ambiguous_table_keys() -> anyhow::Result<()> {
    let kind = RoomKind::Spreadsheet;
    let doc = LoroDoc::from_snapshot(kind.creation_seed().expect("workbook seed"))?;
    let names = doc.get_map("spreadsheetSheetNames");
    names.insert("sheet1", "Default sheet")?;
    names.insert("filtered", "Filtered sheet")?;
    names.insert("ambiguous", "Ambiguous sheet")?;
    names.insert("plain", "Plain sheet")?;
    let cells = doc.get_map("spreadsheetValues");
    cells.insert("A2", "Default table cell")?;
    cells.insert("filtered!A2", "Filtered row cell")?;
    cells.insert("filtered!A3", "Retained")?;
    cells.insert("ambiguous!A2", "Ambiguous table cell")?;
    cells.insert("plain!A2", "Visible no-table cell")?;

    // The product writer stores the ID in the key, not in the JSON value.
    // It does not persist `tables` in `spreadsheetSheetMetadata`.
    let tables = doc.get_map("spreadsheetTables");
    tables.insert(
        "default-table",
        r#"{"name":"DefaultTable","range":"A1:A2","totalsRow":false,"bandedRows":true}"#,
    )?;
    tables.insert(
        "filtered!table-id",
        r#"{"name":"FilteredTable","range":"A1:A3","totalsRow":false,"bandedRows":true,"filters":{"0":{"values":["Retained"]}}}"#,
    )?;
    tables.insert("ambiguous!table-id", "not a supported table value")?;
    doc.commit();

    let persisted = LoroDoc::from_snapshot(&doc.export(ExportMode::Snapshot)?)?;
    let names = "Ambiguous sheet\nFiltered sheet\nPlain sheet\nDefault sheet";
    assert_eq!(
        project(kind, &persisted),
        format!("{names}\nVisible no-table cell")
    );

    let tables = persisted.get_map("spreadsheetTables");
    tables.delete("default-table")?;
    assert_eq!(
        project(kind, &persisted),
        format!("{names}\nVisible no-table cell\nDefault table cell"),
        "deleting a table key must not suppress currently unfiltered cells"
    );
    tables.insert("!unscoped", "malformed table key")?;
    assert_eq!(project(kind, &persisted), names);
    Ok(())
}

#[test]
fn canvas_reads_text_and_labels_from_live_known_nodes_only() -> anyhow::Result<()> {
    let kind = RoomKind::Canvas;
    let doc = LoroDoc::from_snapshot(kind.creation_seed().expect("scene seed"))?;
    let scene = doc.get_tree("scene");
    let live = scene.create(TreeParentId::Root)?;
    let label = scene.get_meta(live)?;
    label.insert("id", "visible-label")?;
    label.insert("kind", "rectangle")?;
    label.insert("pose", serde_json::from_str::<LoroValue>(
        r#"{"parentId":"scene-root","transform":[1,0,0,1,0,0],"world":[1,0,0,1,0,0],"geometry":{"width":200,"height":100}}"#,
    )?)?;
    label.insert(
        "labelStyle",
        serde_json::from_str::<LoroValue>(r#"{"fontSize":16,"fontFamily":"sans","height":24}"#)?,
    )?;
    label.insert(
        "textContent",
        r#"{"root":{"type":"root","version":1,"children":[
        {"type":"paragraph","version":1,"children":[
            {"type":"text","version":1,"text":"Visible label"},
            {"type":"user-mention","version":1,"text":"Ignored decorator metadata"},
            {"type":"link","version":1,"url":"Ignored address","children":[
                {"type":"text","version":1,"text":"Visible link label"}
            ]}
        ]}]}}"#,
    )?;
    label.insert("html", "Ignored HTML")?;
    doc.get_map("canvasMeta")
        .insert("comments", "Ignored comments")?;
    let deleted = scene.create(TreeParentId::Root)?;
    let deleted_data = scene.get_meta(deleted)?;
    deleted_data.insert("id", "deleted-text")?;
    deleted_data.insert("kind", "text")?;
    let Some(ValueOrContainer::Value(pose)) = label.get("pose") else {
        anyhow::bail!("expected atomic pose");
    };
    deleted_data.insert("pose", pose)?;
    deleted_data.insert("textContent", r#"{"root":{"type":"root","version":1,"children":[{"type":"text","version":1,"text":"Deleted text"}]}}"#)?;
    scene.delete(deleted)?;
    doc.commit();

    let persisted = LoroDoc::from_snapshot(&doc.export(ExportMode::Snapshot)?)?;
    assert_eq!(
        project(kind, &persisted),
        "Visible label Visible link label"
    );
    persisted
        .get_tree("scene")
        .get_meta(live)?
        .insert("opacity", 0)?;
    assert!(project(kind, &persisted).is_empty());
    Ok(())
}

#[test]
fn text_budget_never_splits_utf8() {
    let mut text = "a".repeat(MAX_TEXT_BYTES - 1);
    append(&mut text, "é");
    assert_eq!(text.len(), MAX_TEXT_BYTES - 1);
    append(&mut text, "x");
    assert_eq!(text.len(), MAX_TEXT_BYTES);
}
