use std::collections::HashSet;

use loro::{LoroDoc, LoroMap, LoroTree, LoroValue, TreeID, TreeParentId, ValueOrContainer};
use serde_json::Value;

use super::{append, append_field, stored_string};

const MAX_NODES: usize = 4096;
const MAX_RICH_TEXT_BYTES: usize = 128 * 1024;
const MAX_RICH_TEXT_TOTAL: usize = 2 * 1024 * 1024;
const MAX_TEXT_DEPTH: usize = 64;
const MAX_TEXT_NODES: usize = 10_000;

pub(super) fn project(doc: &LoroDoc) -> Option<String> {
    let scene = doc.try_get_tree("scene")?;
    let meta = doc.try_get_map("canvasMeta")?;
    let root = stored_string(meta.get("rootId"))?;
    if root.is_empty() || root.len() > 200 {
        return None;
    }
    let mut ids = HashSet::from([root.as_str().to_owned()]);
    let mut stack = Vec::new();
    let mut body = String::new();
    let mut visited = 0;
    let mut decoded = 0;
    push_children(&scene, TreeParentId::Root, &mut stack, visited)?;
    while let Some(item) = stack.pop() {
        visited += 1;
        let node = scene.get_meta(item).ok()?;
        let Some(kind) = stored_string(node.get("kind")) else {
            continue;
        };
        if !matches!(
            kind.as_str(),
            "group" | "text" | "rectangle" | "ellipse" | "connector"
        ) {
            // The renderer leaves unknown kinds and their subtrees out, and
            // this projection has no reason to read art, media or references.
            continue;
        }
        let id = stored_string(node.get("id"))?;
        if id.is_empty() || id.len() > 200 || !ids.insert(id.as_str().to_owned()) || !visible(&node)
        {
            continue;
        }
        if kind.as_str() == "group" {
            push_children(&scene, TreeParentId::Node(item), &mut stack, visited)?;
            continue;
        }
        let Some(ValueOrContainer::Value(LoroValue::Map(pose))) = node.get("pose") else {
            continue;
        };
        if !matches!(pose.get("geometry"), Some(LoroValue::Map(_))) {
            continue;
        }
        if kind.as_str() != "text"
            && !matches!(
                node.get("labelStyle"),
                Some(ValueOrContainer::Value(LoroValue::Map(_)))
            )
        {
            continue;
        }
        let Some(content) = stored_string(node.get("textContent")) else {
            continue;
        };
        if content.len() > MAX_RICH_TEXT_BYTES {
            continue;
        }
        decoded += content.len();
        if decoded > MAX_RICH_TEXT_TOTAL {
            break;
        }
        if let Some(text) = lexical_text(&content) {
            append_field(&mut body, &text);
        }
        if body.len() >= super::MAX_TEXT_BYTES - 3 {
            break;
        }
    }
    Some(body)
}

fn visible(node: &LoroMap) -> bool {
    match node.get("opacity") {
        None => true,
        Some(ValueOrContainer::Value(LoroValue::I64(value))) => value > 0,
        Some(ValueOrContainer::Value(LoroValue::Double(value))) => value.is_finite() && value > 0.0,
        _ => false,
    }
}

fn push_children(
    scene: &LoroTree,
    parent: TreeParentId,
    stack: &mut Vec<TreeID>,
    visited: usize,
) -> Option<()> {
    let count = scene.children_num(parent).unwrap_or(0);
    if visited + stack.len() + count > MAX_NODES {
        return None;
    }
    if let Some(children) = scene.children(parent) {
        stack.extend(children.into_iter().rev());
    }
    Some(())
}

/// `canvas-text.ts` serializes Lexical state. Project only known editor
/// content nodes, never decorator payloads or arbitrary `text` attributes.
fn lexical_text(encoded: &str) -> Option<String> {
    let state: Value = serde_json::from_str(encoded).ok()?;
    let root = state.get("root")?;
    if root.get("type")?.as_str()? != "root" {
        return None;
    }
    let mut text = String::new();
    let mut nodes = 0;
    visit(root, 0, &mut nodes, &mut text)?;
    Some(text)
}

fn visit(node: &Value, depth: usize, nodes: &mut usize, text: &mut String) -> Option<()> {
    *nodes += 1;
    if depth > MAX_TEXT_DEPTH || *nodes > MAX_TEXT_NODES || node.get("version")?.as_u64()? != 1 {
        return None;
    }
    let kind = node.get("type")?.as_str()?;
    match kind {
        "text" | "code-highlight" if node.get("children").is_none() => {
            append(text, node.get("text")?.as_str()?);
        }
        "linebreak" | "tab" => append(text, " "),
        "root" | "paragraph" | "heading" | "quote" | "list" | "listitem" | "link" | "autolink"
        | "code" => {
            for child in node.get("children")?.as_array()? {
                visit(child, depth + 1, nodes, text)?;
            }
            if !matches!(kind, "link" | "autolink") {
                append(text, "\n");
            }
        }
        // Don't concatenate unrelated visible words across an omitted chip.
        _ => append(text, " "),
    }
    Some(())
}
