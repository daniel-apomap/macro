use loro::{Container, LoroDoc, LoroMap, LoroText, ToJson, ValueOrContainer};

use super::*;

fn first_paragraph(doc: &LoroDoc) -> anyhow::Result<LoroMap> {
    let root = doc.get_map("root");
    let Some(ValueOrContainer::Container(Container::MovableList(children))) = root.get("children")
    else {
        anyhow::bail!("missing fixture paragraphs");
    };
    as_map(children.get(0))
}

#[test]
fn rebuilds_live_text_using_new_operations() -> anyhow::Result<()> {
    let doc = LoroDoc::from_snapshot(crate::store::SEED)?;
    doc.set_peer_id(77)?;
    let paragraph = first_paragraph(&doc)?;
    let runs = element(&paragraph, "paragraph", &["textFormat", "textStyle"])?;
    let text_node = runs.push_container(LoroMap::new())?;
    write_id(&text_node, "old-text-id")?;
    text_node.insert("type", "text")?;
    text_node.insert("version", 1)?;
    text_node.insert("mode", "normal")?;
    let text = text_node.insert_container("text", LoroText::new())?;
    text.insert(0, "deleted fixture text")?;
    doc.commit();
    text.delete(0, text.len_unicode())?;
    text.insert(0, "Current plain [text](is not interpreted)")?;
    doc.commit();

    let seed = rebuild(&doc)?;
    let copy = LoroDoc::from_snapshot(&seed.bytes)?;
    let visible = copy.get_deep_value().to_json();
    assert!(visible.contains("Current plain [text](is not interpreted)"));
    assert!(!visible.contains("old-text-id"));
    assert_eq!(copy.oplog_vv().keys().count(), 1);
    assert_eq!(copy.oplog_vv().get(&77), None);
    assert_eq!(
        copy.oplog_vv().keys().next().map(ToString::to_string),
        Some(seed.peer)
    );
    Ok(())
}

#[test]
fn rejects_extra_properties_and_reference_nodes() -> anyhow::Result<()> {
    let doc = LoroDoc::from_snapshot(crate::store::SEED)?;
    let paragraph = first_paragraph(&doc)?;
    paragraph.insert("attachmentId", "fixture-reference")?;
    assert!(rebuild(&doc).is_err());
    paragraph.delete("attachmentId")?;
    paragraph.insert("type", "link")?;
    assert!(rebuild(&doc).is_err());
    paragraph.insert("type", "paragraph")?;
    assert!(rebuild(&doc).is_ok());
    Ok(())
}
