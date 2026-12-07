//! A lossless RFC 5545 content-line tree.
//!
//! The `ical` crate the email domain uses drops unknown components and the
//! original spelling of properties. CalDAV writes edit a provider's resource
//! in place, so every line Macro does not change must go back exactly as it
//! came: each parsed line keeps its original text (folding and line endings
//! included) until an edit replaces it.

#[cfg(test)]
mod test;

/// Largest resource accepted.
pub const MAX_RESOURCE_BYTES: usize = 2 * 1024 * 1024;
/// Most components (the root included) one resource may hold.
pub const MAX_COMPONENTS: usize = 2000;
/// Content lines are folded at this many octets.
const FOLD_OCTETS: usize = 75;

/// Why a resource is not a readable iCalendar object.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum IcalError {
    /// The resource exceeds [`MAX_RESOURCE_BYTES`].
    #[error("iCalendar resource too large")]
    TooLarge,
    /// The resource is not UTF-8.
    #[error("iCalendar resource is not UTF-8")]
    NotUtf8,
    /// More than [`MAX_COMPONENTS`] components.
    #[error("iCalendar resource has too many components")]
    TooManyComponents,
    /// The root is not a single `VCALENDAR`.
    #[error("not an iCalendar object")]
    NotCalendar,
    /// A content line or component nesting is malformed.
    #[error("malformed iCalendar content line")]
    Malformed,
}

/// One component (`VCALENDAR`, `VEVENT`, `VALARM`, `VTIMEZONE`, ...).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Component {
    /// Upper-cased component name.
    pub name: String,
    /// Properties in their original order.
    pub properties: Vec<Property>,
    /// Child components in their original order.
    pub components: Vec<Component>,
    begin_raw: Option<String>,
    end_raw: Option<String>,
}

/// One property with its parameters.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Property {
    /// Upper-cased property name.
    pub name: String,
    /// Parameters in their original order, names upper-cased, values
    /// unquoted.
    pub params: Vec<(String, Vec<String>)>,
    /// The raw (still escaped) value text.
    pub value: String,
    raw: Option<String>,
}

impl Property {
    /// A new property, serialized from its parts.
    pub fn new(name: &str, params: Vec<(String, Vec<String>)>, value: impl Into<String>) -> Self {
        Self {
            name: name.to_ascii_uppercase(),
            params,
            value: value.into(),
            raw: None,
        }
    }

    /// The first value of parameter `name`.
    pub fn param(&self, name: &str) -> Option<&str> {
        self.params
            .iter()
            .find(|(param, _)| param.eq_ignore_ascii_case(name))
            .and_then(|(_, values)| values.first())
            .map(String::as_str)
    }

    /// Set (or replace) a parameter, which re-serializes the line.
    pub fn set_param(&mut self, name: &str, value: &str) {
        self.raw = None;
        let name = name.to_ascii_uppercase();
        match self.params.iter_mut().find(|(param, _)| *param == name) {
            Some((_, values)) => *values = vec![value.to_string()],
            None => self.params.push((name, vec![value.to_string()])),
        }
    }

    /// Remove a parameter, which re-serializes the line when it was present.
    pub fn remove_param(&mut self, name: &str) {
        let before = self.params.len();
        self.params
            .retain(|(param, _)| !param.eq_ignore_ascii_case(name));
        if self.params.len() != before {
            self.raw = None;
        }
    }

    /// Replace the raw value, which re-serializes the line.
    pub fn set_value(&mut self, value: impl Into<String>) {
        self.raw = None;
        self.value = value.into();
    }

    /// The value unescaped as TEXT (RFC 5545 §3.3.11).
    pub fn text(&self) -> String {
        unescape_text(&self.value)
    }

    /// Whether the line still serializes from its original text.
    pub fn is_original(&self) -> bool {
        self.raw.is_some()
    }
}

impl Component {
    /// A new, empty component.
    pub fn new(name: &str) -> Self {
        Self {
            name: name.to_ascii_uppercase(),
            properties: Vec::new(),
            components: Vec::new(),
            begin_raw: None,
            end_raw: None,
        }
    }

    /// The first property named `name`.
    pub fn property(&self, name: &str) -> Option<&Property> {
        self.properties
            .iter()
            .find(|property| property.name.eq_ignore_ascii_case(name))
    }

    /// The first property named `name`, mutably.
    pub fn property_mut(&mut self, name: &str) -> Option<&mut Property> {
        self.properties
            .iter_mut()
            .find(|property| property.name.eq_ignore_ascii_case(name))
    }

    /// Every property named `name`.
    pub fn properties_named<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Property> {
        self.properties
            .iter()
            .filter(move |property| property.name.eq_ignore_ascii_case(name))
    }

    /// The first property's raw value.
    pub fn value(&self, name: &str) -> Option<&str> {
        self.property(name).map(|property| property.value.as_str())
    }

    /// The first property's TEXT value, unescaped.
    pub fn text(&self, name: &str) -> Option<String> {
        self.property(name).map(Property::text)
    }

    /// Replace the first property named like `property` (keeping its
    /// position), or append it, removing any further ones of that name.
    pub fn set(&mut self, property: Property) {
        let name = property.name.clone();
        match self.properties.iter().position(|p| p.name == name) {
            Some(index) => {
                self.properties[index] = property;
                let mut seen = false;
                self.properties.retain(|p| {
                    if p.name != name {
                        return true;
                    }
                    let keep = !seen;
                    seen = true;
                    keep
                });
            }
            None => self.properties.push(property),
        }
    }

    /// Set a TEXT property, escaping `text`.
    pub fn set_text(&mut self, name: &str, text: &str) {
        self.set(Property::new(name, Vec::new(), escape_text(text)));
    }

    /// Remove every property named `name`; returns whether any was removed.
    pub fn remove(&mut self, name: &str) -> bool {
        let before = self.properties.len();
        self.properties
            .retain(|property| !property.name.eq_ignore_ascii_case(name));
        self.properties.len() != before
    }

    /// Child components named `name`.
    pub fn children<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Component> {
        self.components
            .iter()
            .filter(move |component| component.name.eq_ignore_ascii_case(name))
    }

    /// Number of components in this subtree, itself included.
    pub fn count(&self) -> usize {
        1 + self.components.iter().map(Component::count).sum::<usize>()
    }
}

/// Parse one `VCALENDAR` resource. Lines end in CRLF or LF; a line starting
/// with a space or tab continues the previous one.
pub fn parse(bytes: &[u8]) -> Result<Component, IcalError> {
    if bytes.len() > MAX_RESOURCE_BYTES {
        return Err(IcalError::TooLarge);
    }
    let text = std::str::from_utf8(bytes).map_err(|_| IcalError::NotUtf8)?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);

    // Group physical lines into logical lines, each with its original text.
    let mut logical: Vec<(String, String)> = Vec::new();
    for physical in split_keep_endings(text) {
        let content = physical.trim_end_matches(['\r', '\n']);
        if content.starts_with([' ', '\t']) {
            let (unfolded, raw) = logical.last_mut().ok_or(IcalError::Malformed)?;
            unfolded.push_str(&content[1..]);
            raw.push_str(physical);
        } else if content.is_empty() {
            // Blank lines are not content lines; keep them with the line
            // before so a round trip stays byte-identical.
            if let Some((_, raw)) = logical.last_mut() {
                raw.push_str(physical);
            }
        } else {
            logical.push((content.to_string(), physical.to_string()));
        }
    }

    let mut stack: Vec<Component> = Vec::new();
    let mut root: Option<Component> = None;
    let mut components = 0usize;
    for (line, raw) in logical {
        let property = parse_line(&line)?;
        if property.name == "BEGIN" {
            components += 1;
            if components > MAX_COMPONENTS {
                return Err(IcalError::TooManyComponents);
            }
            if root.is_some() {
                return Err(IcalError::NotCalendar);
            }
            let mut component = Component::new(property.value.trim());
            component.begin_raw = Some(raw);
            stack.push(component);
        } else if property.name == "END" {
            let mut component = stack.pop().ok_or(IcalError::Malformed)?;
            if !component.name.eq_ignore_ascii_case(property.value.trim()) {
                return Err(IcalError::Malformed);
            }
            component.end_raw = Some(raw);
            match stack.last_mut() {
                Some(parent) => parent.components.push(component),
                None => root = Some(component),
            }
        } else {
            let parent = stack.last_mut().ok_or(IcalError::Malformed)?;
            parent.properties.push(Property {
                raw: Some(raw),
                ..property
            });
        }
    }
    if !stack.is_empty() {
        return Err(IcalError::Malformed);
    }
    let root = root.ok_or(IcalError::NotCalendar)?;
    if root.name != "VCALENDAR" {
        return Err(IcalError::NotCalendar);
    }
    Ok(root)
}

/// Split text into lines, each keeping its terminator.
fn split_keep_endings(text: &str) -> impl Iterator<Item = &str> {
    text.split_inclusive('\n')
}

/// Parse one unfolded content line: `name *(";" param) ":" value`.
fn parse_line(line: &str) -> Result<Property, IcalError> {
    let mut chars = line.char_indices().peekable();
    let name_end = loop {
        match chars.peek() {
            Some((index, ';' | ':')) => break *index,
            Some((_, c)) if c.is_ascii_alphanumeric() || *c == '-' => {
                chars.next();
            }
            _ => return Err(IcalError::Malformed),
        }
    };
    if name_end == 0 {
        return Err(IcalError::Malformed);
    }
    let name = line[..name_end].to_ascii_uppercase();
    let mut params = Vec::new();

    // Each loop turn starts on the ';' or ':' that follows the name or the
    // previous parameter.
    loop {
        let (index, separator) = chars.next().ok_or(IcalError::Malformed)?;
        if separator == ':' {
            return Ok(Property {
                name,
                params,
                value: line[index + 1..].to_string(),
                raw: None,
            });
        }
        let param_start = index + 1;
        let param_end = loop {
            match chars.next() {
                Some((index, '=')) => break index,
                Some((_, c)) if c.is_ascii_alphanumeric() || c == '-' => {}
                _ => return Err(IcalError::Malformed),
            }
        };
        let param_name = line[param_start..param_end].to_ascii_uppercase();
        if param_name.is_empty() {
            return Err(IcalError::Malformed);
        }
        let mut values = Vec::new();
        loop {
            match chars.peek() {
                Some((_, '"')) => {
                    let (open, _) = chars.next().ok_or(IcalError::Malformed)?;
                    let close = loop {
                        match chars.next() {
                            Some((index, '"')) => break index,
                            Some(_) => {}
                            None => return Err(IcalError::Malformed),
                        }
                    };
                    values.push(line[open + 1..close].to_string());
                }
                _ => {
                    let start = chars.peek().map_or(line.len(), |(index, _)| *index);
                    let end = loop {
                        match chars.peek() {
                            Some((index, ',' | ';' | ':')) => break *index,
                            Some((_, '"')) | None => return Err(IcalError::Malformed),
                            Some(_) => {
                                chars.next();
                            }
                        }
                    };
                    values.push(line[start..end].to_string());
                }
            }
            match chars.peek() {
                Some((_, ',')) => {
                    chars.next();
                }
                Some((_, ';' | ':')) => break,
                _ => return Err(IcalError::Malformed),
            }
        }
        params.push((param_name, values));
    }
}

/// Serialize a tree. Unedited lines come back exactly as parsed; new or
/// edited ones end in CRLF and fold at 75 octets on character boundaries.
pub fn serialize(root: &Component) -> String {
    let mut out = String::new();
    write_component(&mut out, root);
    out
}

fn write_component(out: &mut String, component: &Component) {
    match &component.begin_raw {
        Some(raw) => out.push_str(raw),
        None => push_folded(out, &format!("BEGIN:{}", component.name)),
    }
    for property in &component.properties {
        match &property.raw {
            Some(raw) => out.push_str(raw),
            None => push_folded(out, &content_line(property)),
        }
    }
    for child in &component.components {
        write_component(out, child);
    }
    match &component.end_raw {
        Some(raw) => out.push_str(raw),
        None => push_folded(out, &format!("END:{}", component.name)),
    }
}

fn content_line(property: &Property) -> String {
    let mut line = property.name.clone();
    for (name, values) in &property.params {
        line.push(';');
        line.push_str(name);
        line.push('=');
        let quoted: Vec<String> = values
            .iter()
            .map(|value| {
                if value.contains([':', ';', ',']) {
                    format!("\"{}\"", value.replace('"', ""))
                } else {
                    value.clone()
                }
            })
            .collect();
        line.push_str(&quoted.join(","));
    }
    line.push(':');
    line.push_str(&property.value);
    line
}

/// Append `line` folded at [`FOLD_OCTETS`] octets, never inside a UTF-8
/// sequence, with CRLF line ends.
fn push_folded(out: &mut String, line: &str) {
    let mut width = 0usize;
    for c in line.chars() {
        let len = c.len_utf8();
        // A continuation line starts with a space, which counts.
        if width + len > FOLD_OCTETS {
            out.push_str("\r\n ");
            width = 1;
        }
        out.push(c);
        width += len;
    }
    out.push_str("\r\n");
}

/// Escape TEXT (RFC 5545 §3.3.11).
pub fn escape_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            ';' => out.push_str("\\;"),
            ',' => out.push_str("\\,"),
            '\n' => out.push_str("\\n"),
            '\r' => {}
            other => out.push(other),
        }
    }
    out
}

/// Unescape TEXT (RFC 5545 §3.3.11).
pub fn unescape_text(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut chars = value.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('n' | 'N') => out.push('\n'),
            Some(other) => out.push(other),
            None => out.push('\\'),
        }
    }
    out
}
