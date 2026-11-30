//! Rebuild a small, plain Lexical document without importing source history.

use anyhow::{Context, bail, ensure};
use loro::{
    Container, ExportMode, LoroDoc, LoroMap, LoroMovableList, LoroText, LoroValue, TextDelta,
    ValueOrContainer,
};

const MAX_PARAGRAPHS: usize = 128;
const MAX_TEXT_NODES: usize = 512;
const MAX_TEXT_BYTES: usize = 64 * 1024;
pub(super) const MAX_SEED_BYTES: usize = 256 * 1024;

pub(super) struct Seed {
    pub(super) bytes: Vec<u8>,
    pub(super) peer: String,
}

/// Only live plain paragraphs and text runs cross this boundary. Recreating
/// containers also discards deleted content and original node/peer IDs.
pub(super) fn rebuild(source: &LoroDoc) -> anyhow::Result<Seed> {
    let LoroValue::Map(roots) = source.get_value() else {
        bail!("invalid note root")
    };
    ensure!(
        roots.len() == 1 && roots.contains_key("root"),
        "extra room roots"
    );
    let input = source.try_get_map("root").context("invalid note root")?;
    let paragraphs = element(&input, "root", &[])?;
    ensure!(
        (1..=MAX_PARAGRAPHS).contains(&paragraphs.len()),
        "paragraph limit"
    );

    let output = LoroDoc::new();
    output.set_record_timestamp(true);
    let out_root = output.get_map("root");
    let new_id = |root: bool| {
        if root {
            "root".into()
        } else {
            uuid::Uuid::now_v7().to_string()
        }
    };
    let out_paragraphs = write_element(&out_root, "root", &new_id(true), &input)?;
    let (mut nodes, mut text_bytes) = (0, 0);
    for index in 0..paragraphs.len() {
        let paragraph = as_map(paragraphs.get(index))?;
        let text_runs = element(&paragraph, "paragraph", &["textFormat", "textStyle"])?;
        zero(&paragraph, "textFormat")?;
        empty(&paragraph, "textStyle")?;
        ensure!(text_runs.len() <= MAX_TEXT_NODES - nodes, "text node limit");
        nodes += text_runs.len();
        let out = out_paragraphs.push_container(LoroMap::new())?;
        let out_runs = write_element(&out, "paragraph", &new_id(false), &paragraph)?;
        out.insert("textFormat", 0)?;
        out.insert("textStyle", "")?;
        for index in 0..text_runs.len() {
            let text_node = as_map(text_runs.get(index))?;
            only(
                &text_node,
                &[
                    "$", "type", "version", "text", "detail", "format", "mode", "style",
                ],
            )?;
            id_only(&text_node)?;
            ensure!(
                string(&text_node, "type").as_deref() == Some("text"),
                "non-text node"
            );
            version_one(&text_node)?;
            zero(&text_node, "detail")?;
            zero(&text_node, "format")?;
            empty(&text_node, "style")?;
            ensure!(
                string(&text_node, "mode").as_deref() == Some("normal"),
                "non-plain text mode"
            );
            let Some(ValueOrContainer::Container(Container::Text(text))) = text_node.get("text")
            else {
                bail!("invalid text container");
            };
            text_bytes += text.len_utf8();
            ensure!(text_bytes <= MAX_TEXT_BYTES, "plain text exceeds limit");
            let mut plain = String::new();
            for part in text.to_delta() {
                match part {
                    TextDelta::Insert { insert, attributes }
                        if attributes
                            .as_ref()
                            .is_none_or(|attributes| attributes.is_empty()) =>
                    {
                        plain.push_str(&insert)
                    }
                    _ => bail!("unsupported rich text"),
                }
            }
            let target = out_runs.push_container(LoroMap::new())?;
            write_id(&target, &new_id(false))?;
            target.insert("type", "text")?;
            target.insert("version", 1)?;
            target.insert("detail", 0)?;
            target.insert("format", 0)?;
            target.insert("mode", "normal")?;
            target.insert("style", "")?;
            target
                .insert_container("text", LoroText::new())?
                .insert(0, &plain)?;
        }
    }
    let bytes = output.export(ExportMode::Snapshot)?;
    ensure!(bytes.len() <= MAX_SEED_BYTES, "fresh seed exceeds limit");
    Ok(Seed {
        bytes,
        peer: output.peer_id().to_string(),
    })
}

fn as_map(value: Option<ValueOrContainer>) -> anyhow::Result<LoroMap> {
    match value {
        Some(ValueOrContainer::Container(Container::Map(map))) => Ok(map),
        _ => bail!("invalid note node"),
    }
}

fn only(map: &LoroMap, allowed: &[&str]) -> anyhow::Result<()> {
    ensure!(
        map.keys().all(|key| allowed.contains(&key.as_str())),
        "unknown node property"
    );
    Ok(())
}

fn string(map: &LoroMap, key: &str) -> Option<String> {
    match map.get(key) {
        Some(ValueOrContainer::Value(LoroValue::String(value))) => Some(value.to_string()),
        _ => None,
    }
}

fn version_one(map: &LoroMap) -> anyhow::Result<()> {
    ensure!(
        matches!(
            map.get("version"),
            Some(ValueOrContainer::Value(
                LoroValue::I64(1) | LoroValue::Double(1.0)
            ))
        ),
        "unsupported node version"
    );
    Ok(())
}

fn zero(map: &LoroMap, key: &str) -> anyhow::Result<()> {
    ensure!(
        matches!(
            map.get(key),
            None | Some(ValueOrContainer::Value(
                LoroValue::I64(0) | LoroValue::Double(0.0)
            ))
        ),
        "unsupported node format"
    );
    Ok(())
}

fn empty(map: &LoroMap, key: &str) -> anyhow::Result<()> {
    ensure!(
        map.get(key).is_none() || string(map, key).as_deref() == Some(""),
        "unsupported node style"
    );
    Ok(())
}

fn id_only(map: &LoroMap) -> anyhow::Result<()> {
    let extra = as_map(map.get("$"))?;
    ensure!(
        extra.len() == 1
            && string(&extra, "id").is_some_and(|id| !id.is_empty() && id.len() <= 128),
        "unsupported node metadata"
    );
    Ok(())
}

fn direction(map: &LoroMap) -> anyhow::Result<LoroValue> {
    match map.get("direction") {
        None | Some(ValueOrContainer::Value(LoroValue::Null)) => Ok(LoroValue::Null),
        Some(ValueOrContainer::Value(LoroValue::String(value)))
            if matches!(value.as_str(), "ltr" | "rtl") =>
        {
            Ok(LoroValue::String(value))
        }
        _ => bail!("unsupported text direction"),
    }
}

fn element(map: &LoroMap, kind: &str, extra: &[&str]) -> anyhow::Result<LoroMovableList> {
    let allowed = [
        "$",
        "type",
        "version",
        "children",
        "indent",
        "format",
        "direction",
    ];
    ensure!(
        map.keys()
            .all(|key| allowed.contains(&key.as_str()) || extra.contains(&key.as_str())),
        "unknown element property"
    );
    ensure!(
        string(map, "type").as_deref() == Some(kind),
        "unsupported note element"
    );
    id_only(map)?;
    version_one(map)?;
    zero(map, "indent")?;
    empty(map, "format")?;
    direction(map)?;
    match map.get("children") {
        Some(ValueOrContainer::Container(Container::MovableList(children))) => Ok(children),
        // The mirror omits an empty optional list.
        None if kind == "paragraph" => Ok(LoroMovableList::new()),
        _ => bail!("invalid node children"),
    }
}

fn write_id(map: &LoroMap, id: &str) -> anyhow::Result<()> {
    map.insert_container("$", LoroMap::new())?
        .insert("id", id)?;
    Ok(())
}

fn write_element(
    map: &LoroMap,
    kind: &str,
    id: &str,
    source: &LoroMap,
) -> anyhow::Result<LoroMovableList> {
    write_id(map, id)?;
    map.insert("type", kind)?;
    map.insert("version", 1)?;
    map.insert("indent", 0)?;
    map.insert("format", "")?;
    map.insert("direction", direction(source)?)?;
    Ok(map.insert_container("children", LoroMovableList::new())?)
}

#[cfg(test)]
mod test;
