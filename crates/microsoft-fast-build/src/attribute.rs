#[cfg(test)]
std::thread_local! {
    pub(crate) static SEARCH_BYTES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// Find the first occurrence of `pat` in `s[from..]`, returning the absolute index.
#[cfg(test)]
pub(crate) fn find_str(s: &str, pat: &str, from: usize) -> Option<usize> {
    let found = s.get(from..)?.find(pat).map(|at| at + from);
    SEARCH_BYTES.with(|counter| {
        counter.set(counter.get() + found.map_or(s.len() - from, |at| at - from + pat.len()));
    });
    found
}

/// Find a directive tag (e.g. `<f-when`, `<f-repeat`), ensuring the character
/// immediately after the tag name is whitespace or `>` to avoid false matches.
#[cfg(test)]
pub(crate) fn find_directive(template: &str, tag: &str, from: usize) -> Option<usize> {
    let mut pos = from;
    while let Some(idx) = find_str(template, tag, pos) {
        let after = idx + tag.len();
        if after >= template.len() {
            pos = idx + 1;
            continue;
        }
        match template.as_bytes()[after] {
            b' ' | b'>' | b'\n' | b'\t' | b'\r' => return Some(idx),
            _ => pos = idx + 1,
        }
    }
    None
}

/// Find the position just after the closing `>` of an opening tag, skipping
/// `>` characters that appear inside quoted attribute values.
pub(crate) fn find_tag_end(template: &str, from: usize) -> Option<usize> {
    let bytes = template.as_bytes();
    let mut i = from;
    let mut in_quote = false;
    let mut quote_char = b'"';
    while i < bytes.len() {
        match bytes[i] {
            c if in_quote && c == quote_char => in_quote = false,
            b'"' | b'\'' if !in_quote => {
                in_quote = true;
                quote_char = bytes[i];
            }
            b'>' if !in_quote => return Some(i + 1),
            _ => {}
        }
        i += 1;
    }
    None
}

/// Stylesheet contents are HTML raw text, not FAST expressions or elements.
pub(crate) fn style_element_end(template: &str, at: usize) -> Option<usize> {
    if !read_tag_name_slice(template, at)?.eq_ignore_ascii_case("style") {
        return None;
    }
    let mut pos = find_tag_end(template, at)?;
    while let Some(relative) = template[pos..].find("</") {
        let close = pos + relative;
        let name = close + 2;
        if crate::locator::starts_with_ascii_case_insensitive(template.as_bytes(), name, b"style")
            && crate::locator::is_html_tag_name_boundary(template.as_bytes().get(name + 5).copied())
        {
            return Some(find_tag_end(template, close).unwrap_or(template.len()));
        }
        pos = name;
    }
    Some(template.len())
}

pub(crate) fn validate_directive_casing(source: &str) -> Result<(), crate::RenderError> {
    let mut pos = 0;
    while let Some(relative) = source[pos..].find('<') {
        let at = pos + relative;
        if source[at..].starts_with("<!--") {
            pos = source[at..]
                .find("-->")
                .map_or(source.len(), |end| at + end + 3);
            continue;
        }
        let Some(end) = find_tag_end(source, at) else {
            break;
        };
        pos = end;
        let Some(name) = read_tag_name_slice(source, at) else {
            continue;
        };
        let directive = ["f-when", "f-repeat"]
            .iter()
            .any(|key| name.eq_ignore_ascii_case(key));
        let attrs = parse_element_attributes(&source[at..end]);
        for authored in std::iter::once(name).filter(|_| directive).chain(
            attrs.iter().map(|(key, _)| key.as_str()).filter(|key| {
                ["f-ref", "f-slotted", "f-children"]
                    .iter()
                    .any(|name| key.eq_ignore_ascii_case(name))
                    || (directive && key.eq_ignore_ascii_case("value"))
            }),
        ) {
            if authored.bytes().any(|byte| byte.is_ascii_uppercase()) {
                return Err(crate::RenderError::InvalidDirectiveCasing {
                    name: authored.into(),
                    context: crate::error::template_context(source, at),
                });
            }
        }
        if ["style", "script", "textarea", "title"]
            .iter()
            .any(|key| name.eq_ignore_ascii_case(key))
        {
            let needle = format!("</{name}");
            let close = source[pos..]
                .as_bytes()
                .windows(needle.len())
                .enumerate()
                .find(|(offset, bytes)| {
                    bytes.eq_ignore_ascii_case(needle.as_bytes())
                        && source
                            .as_bytes()
                            .get(pos + offset + needle.len())
                            .is_none_or(|byte| {
                                byte.is_ascii_whitespace() || matches!(byte, b'/' | b'>')
                            })
                })
                .map(|(offset, _)| pos + offset);
            pos = close
                .and_then(|close| find_tag_end(source, close))
                .unwrap_or(source.len());
        }
    }
    Ok(())
}

/// Find the first `{` that is NOT the start of `{{` or `{{{`.
/// These are FAST client-side bindings that the server renderer must pass through verbatim.
#[cfg(test)]
pub(crate) fn find_single_brace(template: &str, from: usize) -> Option<usize> {
    let bytes = template.as_bytes();
    let mut i = from;
    while i < bytes.len() {
        if bytes[i] == b'{' && (i + 1 >= bytes.len() || bytes[i + 1] != b'{') {
            return Some(i);
        }
        i += 1;
    }
    None
}

/// Return the position after the closing `}` of the single-brace expression starting at `pos`.
/// Handles nesting (`{outer {inner}}`) and quoted strings so inner `}` characters are not
/// mistaken for the closing brace.
pub(crate) fn skip_single_brace_expr(template: &str, pos: usize) -> usize {
    let bytes = template.as_bytes();
    let mut depth = 0usize;
    let mut i = pos;
    let mut in_quote = false;
    let mut quote_char = b'"';
    while i < bytes.len() {
        match bytes[i] {
            c if in_quote && c == quote_char => in_quote = false,
            b'"' | b'\'' if !in_quote => {
                in_quote = true;
                quote_char = bytes[i];
            }
            b'{' if !in_quote => depth += 1,
            b'}' if !in_quote => {
                depth -= 1;
                if depth == 0 {
                    return i + 1;
                }
            }
            _ => {}
        }
        i += 1;
    }
    pos + 1 // Unclosed brace — advance past just the `{`
}

/// Extract the expression from `value="{{...}}"` inside a directive opening tag.
pub(crate) fn extract_directive_expr(template: &str, tag_start: usize) -> Option<String> {
    extract_directive_expr_range(template, tag_start).map(|range| template[range].to_string())
}

pub(crate) fn extract_directive_expr_range(
    template: &str,
    tag_start: usize,
) -> Option<std::ops::Range<usize>> {
    let tag_end = find_tag_end(template, tag_start)?;
    let tag_content = &template[tag_start..tag_end];
    let search = "value=\"{{";
    let start = tag_start + tag_content.find(search)? + search.len();
    let rest = &template[start..tag_end];
    let end = rest.find("}}\"")?;
    let expression = &rest[..end];
    let start = start + expression.len() - expression.trim_start().len();
    Some(start..start + expression.trim().len())
}

/// Extract the inner content between an opening directive tag and its matching
/// closing tag, handling nested directives of the same name.
/// Returns `(inner_range, position_after_close_tag)`.
pub(crate) fn extract_directive_content_range(
    template: &str,
    tag_start: usize,
    tag_name: &str,
) -> Option<(std::ops::Range<usize>, usize)> {
    let tag_end = find_tag_end(template, tag_start)?;
    let open_tag = format!("<{}", tag_name);
    let close_tag = format!("</{}>", tag_name);

    let mut depth = 1usize;
    let mut pos = tag_end;
    while let Some(relative) = template[pos..].find('<') {
        let at = pos + relative;
        if let Some(end) = style_element_end(template, at) {
            pos = end;
            continue;
        }
        if template[at..].starts_with(&close_tag) {
            depth -= 1;
            if depth == 0 {
                return Some((tag_end..at, at + close_tag.len()));
            }
        } else if template[at..].starts_with(&open_tag)
            && matches!(
                template.as_bytes().get(at + open_tag.len()),
                Some(b' ' | b'>' | b'\n' | b'\t' | b'\r')
            )
        {
            depth += 1;
        }
        pos = at + 1;
    }
    None
}

/// Read the tag name from a `<` position. Returns None for closing tags (`</...>`).
pub(crate) fn read_tag_name(template: &str, lt_pos: usize) -> Option<String> {
    read_tag_name_slice(template, lt_pos).map(str::to_string)
}

pub(crate) fn read_tag_name_slice(template: &str, lt_pos: usize) -> Option<&str> {
    let bytes = template.as_bytes();
    let mut i = lt_pos;

    if i >= bytes.len() || bytes[i] != b'<' {
        return None;
    }
    i += 1;

    // Closing tags start with `/` — skip them.
    if i < bytes.len() && bytes[i] == b'/' {
        return None;
    }

    // Skip any leading whitespace (unusual but defensive).
    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
        i += 1;
    }

    let name_start = i;
    while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' && bytes[i] != b'/'
    {
        i += 1;
    }

    if i == name_start {
        return None;
    }
    Some(&template[name_start..i])
}

/// Return true if `tag_name` is a custom element (contains a hyphen and is not a FAST directive).
pub(crate) fn is_custom_element(tag_name: &str) -> bool {
    tag_name.contains('-') && tag_name != "f-when" && tag_name != "f-repeat"
}

#[cfg(test)]
pub(crate) fn find_custom_element(
    template: &str,
    from: usize,
    locator: &crate::locator::Locator,
) -> Option<usize> {
    let mut i = from;
    while i < template.len() {
        match template[i..].find('<') {
            None => break,
            Some(rel) => {
                let lt_pos = i + rel;
                if let Some(name) = read_tag_name(template, lt_pos) {
                    if is_custom_element(&name) && locator.has_template(&name) {
                        return Some(lt_pos);
                    }
                }
                i = lt_pos + 1;
            }
        }
    }
    None
}

// ── Hydration helpers ────────────────────────────────────────────────────────

/// Count attribute bindings in an opening tag:
/// - `attr="{{expr}}"` → double-brace binding
/// - `attr="{expr}"` (single brace, not `{{`) → single-brace client binding
/// Returns `(double_brace_count, single_brace_count)`.
pub(crate) fn count_attribute_bindings<'a>(
    values: impl Iterator<Item = Option<&'a str>>,
) -> (usize, usize) {
    let mut db = 0usize;
    let mut sb = 0usize;
    for value in values {
        if let Some(v) = value {
            if v.contains("{{") {
                db += 1;
            } else if v.starts_with('{') && v.ends_with('}') {
                sb += 1;
            }
        }
    }
    (db, sb)
}

pub(crate) fn is_static_host_attribute(name: &str, value: Option<&str>) -> bool {
    !name.starts_with('@')
        && !name.starts_with(':')
        && !matches!(name, "f-ref" | "f-slotted" | "f-children")
        && count_attribute_bindings(std::iter::once(value.map(str::trim))) == (0, 0)
}

// ── Data attribute helpers ────────────────────────────────────────────────────

/// Convert a kebab-case string to camelCase.
/// "date-of-birth" → "dateOfBirth", "name" → "name"
pub(crate) fn kebab_to_camel(s: &str) -> String {
    let mut result = String::with_capacity(s.len());
    let mut next_upper = false;
    for ch in s.chars() {
        if ch == '-' {
            next_upper = true;
        } else if next_upper {
            result.push(ch.to_ascii_uppercase());
            next_upper = false;
        } else {
            result.push(ch);
        }
    }
    result
}

/// Convert a `data-kebab-case` HTML attribute name to its full dot-notation
/// dataset path, following the MDN HTMLElement.dataset naming convention.
/// Returns `None` for names that do not start with `data-`.
///
/// Examples: `"data-date-of-birth"` → `"dataset.dateOfBirth"`, `"data-name"` → `"dataset.name"`
pub(crate) fn data_attr_to_dataset_key(name: &str) -> Option<String> {
    name.strip_prefix("data-")
        .map(|rest| format!("dataset.{}", kebab_to_camel(rest)))
}

#[derive(Debug)]
pub(crate) struct AttributePlan {
    tag_name: String,
    attributes: Vec<ParsedAttribute>,
    self_closing: bool,
    closing_gt: bool,
}

impl AttributePlan {
    pub(crate) fn new(tag: &str) -> Option<Self> {
        let trimmed = tag.trim_end();
        let self_closing = trimmed.ends_with("/>");
        Some(Self {
            tag_name: read_tag_name(tag, 0)?,
            attributes: parse_element_attribute_parts(tag),
            self_closing,
            closing_gt: self_closing || trimmed.ends_with('>'),
        })
    }

    pub(crate) fn binding_counts(&self) -> (usize, usize) {
        count_attribute_bindings(self.attributes.iter().map(|attr| attr.value.as_deref()))
    }

    pub(crate) fn stripped(&self) -> String {
        let mut out = format!("<{}", self.tag_name);
        for attr in &self.attributes {
            let name = &attr.name;
            if name.starts_with('@')
                || name.starts_with(':')
                || name.eq_ignore_ascii_case("f-ref")
                || name.eq_ignore_ascii_case("f-slotted")
                || name.eq_ignore_ascii_case("f-children")
            {
                continue;
            }
            out.push(' ');
            out.push_str(&attr.raw);
        }
        if self.self_closing {
            out.push_str(" />");
        } else if self.closing_gt {
            out.push('>');
        }
        out
    }
}

pub(crate) fn single_attribute_binding(value: &str) -> Option<&str> {
    value
        .trim()
        .strip_prefix("{{")?
        .strip_suffix("}}")
        .filter(|expression| !expression.contains("{{") && !expression.contains("}}"))
        .map(str::trim)
}

pub(crate) fn is_boolean_attribute(name: &str) -> bool {
    [
        "allowfullscreen",
        "async",
        "autofocus",
        "autoplay",
        "checked",
        "controls",
        "default",
        "defer",
        "disabled",
        "formnovalidate",
        "hidden",
        "inert",
        "ismap",
        "itemscope",
        "loop",
        "multiple",
        "muted",
        "nomodule",
        "novalidate",
        "open",
        "playsinline",
        "readonly",
        "required",
        "reversed",
        "selected",
        "shadowrootclonable",
        "shadowrootdelegatesfocus",
        "shadowrootserializable",
    ]
    .iter()
    .any(|attribute| name.eq_ignore_ascii_case(attribute))
}

/// Remove all FAST client-only binding attributes from an opening tag string:
/// - `@attr="{...}"` event bindings
/// - `:attr="..."` property bindings
/// - `f-ref="{...}"`, `f-slotted="{...}"`, `f-children="{...}"` attribute directives
///
/// These are resolved or reconnected entirely by the FAST client runtime and
/// have no meaning in static HTML. The `data-fe` hydration binding count is
/// unaffected — callers count bindings from the *original* parsed attributes so
/// the FAST runtime still allocates the correct number of binding slots.
pub(crate) fn strip_client_only_attrs(tag: &str) -> String {
    match AttributePlan::new(tag) {
        Some(plan) => plan.stripped(),
        None => tag.to_string(),
    }
}

/// Find the next opening HTML tag before `before`, skipping:
/// - Closing tags (`</`)
/// - Comments / declarations (`<!`)
/// - FAST directive tags (`<f-...`)
/// - Known custom elements with templates in `locator`
pub(crate) fn find_next_plain_html_tag(
    template: &str,
    from: usize,
    before: usize,
    locator: Option<&crate::locator::Locator>,
) -> Option<usize> {
    let mut i = from;
    while i < before {
        let rel = template[i..before].find('<')?;
        let lt_pos = i + rel;
        let after = lt_pos + 1;
        if after >= template.len() {
            return None;
        }
        let next_byte = template.as_bytes()[after];
        if next_byte == b'/' || next_byte == b'!' {
            i = lt_pos + 1;
            continue;
        }
        if let Some(name) = read_tag_name_slice(template, lt_pos) {
            if !is_skippable_tag(name, locator) {
                return Some(lt_pos);
            }
        }
        i = lt_pos + 1;
    }
    None
}

fn is_skippable_tag(name: &str, locator: Option<&crate::locator::Locator>) -> bool {
    if name.starts_with("f-") {
        return true;
    }
    locator.map_or(false, |loc| {
        is_custom_element(name) && loc.has_template(name)
    })
}

/// Parse all attributes from an opening tag string (e.g. `<my-button label="Hi" disabled>`).
/// Returns `(attribute_name, Option<value>)` — `None` value means boolean attribute.
/// Handles double-quoted, single-quoted, and unquoted values.
pub(crate) fn parse_element_attributes(open_tag: &str) -> Vec<(String, Option<String>)> {
    parse_element_attribute_parts(open_tag)
        .into_iter()
        .map(|attr| (attr.name, attr.value))
        .collect()
}

#[derive(Debug)]
pub(crate) struct ParsedAttribute {
    pub name: String,
    pub value: Option<String>,
    /// Byte offset of the unquoted value in the opening tag, when present.
    pub value_start: usize,
    pub raw: String,
}

pub(crate) fn parse_element_attribute_parts(open_tag: &str) -> Vec<ParsedAttribute> {
    let mut attrs = Vec::new();
    let bytes = open_tag.as_bytes();
    let mut i = 0;

    // Skip `<`
    if i < bytes.len() && bytes[i] == b'<' {
        i += 1;
    }

    // Skip tag name (first word).
    while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' && bytes[i] != b'/'
    {
        i += 1;
    }

    loop {
        // Skip whitespace.
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }

        if i >= bytes.len() || bytes[i] == b'>' || bytes[i] == b'/' {
            break;
        }

        // Read attribute name.
        let name_start = i;
        while i < bytes.len()
            && bytes[i] != b'='
            && !bytes[i].is_ascii_whitespace()
            && bytes[i] != b'>'
            && bytes[i] != b'/'
        {
            i += 1;
        }
        let name_end = i;
        let name = open_tag[name_start..i].to_string();

        if name.is_empty() {
            // Safety: advance to prevent an infinite loop on unexpected chars.
            i += 1;
            continue;
        }

        // Skip whitespace before potential `=`.
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }

        if i >= bytes.len() || bytes[i] != b'=' {
            // Boolean attribute — no value.
            attrs.push(ParsedAttribute {
                name,
                value: None,
                value_start: name_end,
                raw: open_tag[name_start..name_end].to_string(),
            });
            continue;
        }

        // Skip `=`.
        i += 1;

        // Skip whitespace after `=`.
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }

        // Read value using helper.
        let value_start = i + usize::from(matches!(bytes.get(i), Some(b'"' | b'\'')));
        let (value, new_i) = parse_attribute_value(open_tag, bytes, i);
        i = new_i;

        attrs.push(ParsedAttribute {
            name,
            value: Some(value),
            value_start,
            raw: open_tag[name_start..i].to_string(),
        });
    }

    attrs
}

fn parse_attribute_value(open_tag: &str, bytes: &[u8], i: usize) -> (String, usize) {
    if i < bytes.len() && (bytes[i] == b'"' || bytes[i] == b'\'') {
        let quote = bytes[i];
        let start = i + 1;
        let mut end = start;
        while end < bytes.len() && bytes[end] != quote {
            end += 1;
        }
        let val = open_tag[start..end].to_string();
        (val, if end < bytes.len() { end + 1 } else { end })
    } else {
        let start = i;
        let mut end = i;
        while end < bytes.len() && !bytes[end].is_ascii_whitespace() && bytes[end] != b'>' {
            end += 1;
        }
        (open_tag[start..end].to_string(), end)
    }
}
