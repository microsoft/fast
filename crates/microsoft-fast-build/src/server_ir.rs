//! Compiler-owned executable representation. No source ranges or authored bodies
//! survive lowering: both backends consume these same operations and operands.
use crate::attribute::{
    data_attr_to_dataset_key, is_boolean_attribute, kebab_to_camel, parse_element_attribute_parts,
    single_attribute_binding,
};
use crate::attribute_lookup::{aria_attr_to_property_key, html_attr_to_property_key};
use crate::content::html_escape;
use crate::directive::Directive;
use crate::error::{template_context, RenderError};
use crate::expression::{find_binary_op, find_comparison_op};
use crate::plan::{Body, Element, Instruction, InstructionCursor, Repeat, Tag, When};
use crate::Locator;
use serde_json::{json, Value};
use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};

pub(crate) fn path(expression: &str) -> Value {
    json!(expression.trim().split('.').collect::<Vec<_>>())
}

fn value(input: crate::JsonValue) -> Value {
    use crate::JsonValue as J;
    match input {
        J::Null => json!(["null"]),
        J::Bool(v) => json!(["bool", v]),
        J::Number(v) => json!(["number", v.to_string()]),
        J::String(v) => json!(["string", v]),
        J::Array(v) => json!(["array", v.into_iter().map(value).collect::<Vec<_>>()]),
        J::Object(v) => json!([
            "object",
            v.into_iter()
                .map(|(k, v)| (k, value(v)))
                .collect::<std::collections::BTreeMap<_, _>>()
        ]),
    }
}

fn rhs(expression: &str) -> Value {
    let text = expression.trim();
    let literal = if text.len() >= 2
        && ((text.starts_with('\'') && text.ends_with('\''))
            || (text.starts_with('"') && text.ends_with('"')))
    {
        Some(crate::JsonValue::String(text[1..text.len() - 1].into()))
    } else {
        match text {
            "null" => Some(crate::JsonValue::Null),
            "true" => Some(crate::JsonValue::Bool(true)),
            "false" => Some(crate::JsonValue::Bool(false)),
            _ => text.parse().ok().map(crate::JsonValue::Number),
        }
    };
    literal.map_or_else(
        || json!(["path", path(text)]),
        |v| json!(["value", value(v)]),
    )
}

fn condition(expression: &str) -> Value {
    let expression = expression.trim();
    for op in ["||", "&&"] {
        if let Some(at) = find_binary_op(expression, op) {
            return json!([
                op,
                condition(&expression[..at]),
                condition(&expression[at + 2..])
            ]);
        }
    }
    for op in [">=", "<=", "==", "!=", ">", "<"] {
        if let Some(at) = find_comparison_op(expression, op) {
            return json!([
                "compare",
                op,
                path(&expression[..at]),
                rhs(&expression[at + op.len()..])
            ]);
        }
    }
    if let Some(inner) = expression.strip_prefix('!') {
        json!(["not", path(inner)])
    } else {
        json!(["truthy", path(expression)])
    }
}

fn client_only(name: &str) -> bool {
    name.starts_with('@')
        || name.starts_with(':')
        || ["f-ref", "f-slotted", "f-children"]
            .iter()
            .any(|key| name.eq_ignore_ascii_case(key))
}

fn literal(text: impl Into<String>) -> Value {
    json!(["literal", text.into()])
}

fn append(ops: &mut Vec<Value>, op: Value) {
    if op[0] == "literal" {
        let text = op[1].as_str().unwrap();
        if text.is_empty() {
            return;
        }
        if let Some(last) = ops.last_mut().filter(|last| last[0] == "literal") {
            if let Value::String(previous) = &mut last[1] {
                previous.push_str(text);
                return;
            }
        }
    }
    ops.push(op);
}

// 0: ordinary tag; 1: entry host; 2: template host defaults.
fn attribute(name: &str, val: Option<&str>, raw: &str, mode: u8) -> Value {
    if let Some(bare) = name.strip_prefix('?') {
        if mode == 1 {
            if let Some(expr) = val.and_then(single_attribute_binding) {
                return json!(["conditional", condition(expr), format!(" {bare}")]);
            }
        } else {
            if let Some(text) = val.map(str::trim) {
                if text.starts_with("{{")
                    && text.ends_with("}}")
                    && (text.len() > 4 || (mode == 2 && text.len() == 4))
                {
                    return json!([
                        "conditional",
                        condition(&text[2..text.len() - 2]),
                        format!(" {bare}")
                    ]);
                }
            }
            return literal("");
        }
    }
    if let Some(text) = val {
        if let Some(expr) = single_attribute_binding(text) {
            return json!([
                "attribute",
                name,
                path(expr),
                is_boolean_attribute(name),
                mode != 0
            ]);
        }
        if text.contains("{{") {
            let mut parts = Vec::new();
            let mut at = 0;
            while let Some(relative) = text[at..].find("{{") {
                let start = at + relative;
                let Some(end) = text[start + 2..].find("}}").map(|v| start + 2 + v) else {
                    break;
                };
                parts.push(literal(&text[at..start]));
                parts.push(json!(["segment", path(&text[start + 2..end])]));
                at = end + 2;
            }
            parts.push(literal(&text[at..]));
            return json!(["quoted", name, parts]);
        }
        if mode != 0 {
            return literal(format!(
                " {name}=\"{}\"",
                if mode == 2 {
                    html_escape(text)
                } else {
                    text.into()
                }
            ));
        }
    }
    literal(format!(" {raw}"))
}

fn attributes(raw: &str, strip: bool, mode: u8, style_markers: bool) -> Vec<Value> {
    let mut parts = Vec::new();
    let nonce = style_markers && needs_style_nonce(raw);
    for attr in parse_element_attribute_parts(raw) {
        if style_markers && attr.name.eq_ignore_ascii_case("data-fast-stylesheet") {
            parts.push(json!(["stylesheet-url", attr.value.unwrap()]));
            continue;
        }
        if !strip || !client_only(&attr.name) {
            let recipe = attribute(&attr.name, attr.value.as_deref(), &attr.raw, mode);
            if nonce
                && (attr.name.eq_ignore_ascii_case("nonce")
                    || (attr.name.eq_ignore_ascii_case("?nonce") && recipe[0] == "conditional"))
            {
                parts.push(json!(["style-nonce", recipe]));
            } else {
                append(&mut parts, recipe);
            }
        }
    }
    if nonce {
        parts.push(json!(["style-nonce"]));
    }
    parts
}

fn needs_style_nonce(raw: &str) -> bool {
    crate::attribute::read_tag_name(raw, 0).is_some_and(|name| name.eq_ignore_ascii_case("style"))
        && !parse_element_attribute_parts(raw).iter().any(|attr| {
            attr.name.eq_ignore_ascii_case("nonce")
                && attribute(&attr.name, attr.value.as_deref(), &attr.raw, 0)[0] == "literal"
        })
}

fn literal_style_tag(raw: &str, nonce: bool) -> Vec<Value> {
    if !nonce {
        return vec![literal(raw)];
    }
    let mut at = raw.len() - usize::from(raw.ends_with('>'));
    if raw[..at].ends_with('/') {
        at -= 1;
    }
    while at > 0 && raw.as_bytes()[at - 1].is_ascii_whitespace() {
        at -= 1;
    }
    vec![
        literal(&raw[..at]),
        json!(["style-nonce"]),
        literal(&raw[at..]),
    ]
}

fn request_style(raw: &str) -> Result<bool, RenderError> {
    let attrs = parse_element_attribute_parts(raw);
    let markers = attrs
        .iter()
        .filter(|a| a.name.eq_ignore_ascii_case("data-fast-stylesheet"))
        .collect::<Vec<_>>();
    if markers.is_empty() {
        return Ok(false);
    }
    let invalid = || {
        RenderError::InvalidTemplateMetadata {
        message: "Invalid request-scoped stylesheet marker: use one marker on a stylesheet link without an existing href; stylesheet keys and rel must be static".into(),
    }
    };
    if markers.len() != 1 {
        return Err(invalid());
    }
    let marker = markers[0];
    let tag = crate::attribute::read_tag_name(raw, 0).ok_or_else(invalid)?;
    if !tag.eq_ignore_ascii_case("link")
        || attrs.iter().any(|a| {
            a.name
                .trim_start_matches(['?', ':'])
                .eq_ignore_ascii_case("href")
        })
    {
        return Err(invalid());
    }
    if !marker.value.as_deref().is_some_and(|v| {
        !v.trim().is_empty() && !v.contains(['{', '}']) && !v.chars().any(char::is_control)
    }) {
        return Err(invalid());
    }
    let rel = attrs
        .iter()
        .filter(|a| a.name.eq_ignore_ascii_case("rel"))
        .collect::<Vec<_>>();
    if rel.len() != 1
        || !rel[0].value.as_deref().is_some_and(|v| {
            !v.contains(['{', '}'])
                && v.split_ascii_whitespace()
                    .any(|token| token.eq_ignore_ascii_case("stylesheet"))
        })
    {
        return Err(invalid());
    }
    Ok(true)
}

// Record source contexts where HTML-looking style markers are literal data.
// The ordinary scanner's legacy binding behavior remains unchanged.
fn inert_style_ranges(
    source: &str,
    style_markers: bool,
) -> Result<Vec<std::ops::Range<usize>>, RenderError> {
    let mut ranges = Vec::new();
    let code_mask = crate::code_escape::mask_code_sample_elements(source);
    let mut pos = 0;
    while let Some(relative) = source[pos..].find('<') {
        let at = pos + relative;
        if source[at..].starts_with("<!--") {
            pos = source[at + 4..]
                .find("-->")
                .map_or(source.len(), |end| at + 4 + end + 3);
            ranges.push(at..pos);
            continue;
        }
        let Some(end) = crate::attribute::find_tag_end(source, at) else {
            break;
        };
        let name = crate::attribute::read_tag_name(source, at).unwrap_or_default();
        let code_sample = code_mask.as_bytes()[at] == b' ';
        if code_sample {
            ranges.push(at..end);
        } else if style_markers && !name.is_empty() {
            request_style(&source[at..end]).map_err(|e| e.at(source, at))?;
        }
        pos = end;
        if source.as_bytes().get(at + 1) != Some(&b'/')
            && ["script", "style", "textarea", "title"]
                .iter()
                .any(|tag| name.eq_ignore_ascii_case(tag))
        {
            let mut close = end;
            pos = source.len();
            while let Some(relative) = source[close..].find("</") {
                close += relative;
                let start = close + 2;
                if crate::locator::starts_with_ascii_case_insensitive(
                    source.as_bytes(),
                    start,
                    name.as_bytes(),
                ) && crate::locator::is_html_tag_name_boundary(
                    source.as_bytes().get(start + name.len()).copied(),
                ) {
                    pos = crate::attribute::find_tag_end(source, close).unwrap_or(source.len());
                    break;
                }
                close = start;
            }
            ranges.push(end..pos);
        }
    }
    Ok(ranges)
}

fn resolved_tag(raw: &str, strip: bool, style_markers: bool) -> Vec<Value> {
    let name = crate::attribute::read_tag_name(raw, 0).unwrap();
    let mut parts = vec![literal(format!("<{name}"))];
    for attr in attributes(raw, strip, 0, style_markers) {
        append(&mut parts, attr);
    }
    parts
}

fn tag(source: &str, tag: &Tag, style_markers: bool) -> Result<Value, RenderError> {
    let raw = &source[tag.range.clone()];
    let request_style =
        style_markers && request_style(raw).map_err(|e| e.at(source, tag.range.start))?;
    let nonce = style_markers && needs_style_nonce(raw);
    let ending = if raw.trim_end().ends_with("/>") {
        " />"
    } else if raw.trim_end().ends_with('>') {
        ">"
    } else {
        ""
    };
    let plain = if tag.double_bindings == 0 && !request_style {
        literal_style_tag(raw, nonce)
    } else {
        let mut parts = resolved_tag(raw, false, style_markers);
        append(&mut parts, literal(ending));
        parts
    };
    let hydrated = if tag.total_bindings == 0 && !request_style {
        literal_style_tag(&tag.stripped, nonce)
    } else {
        let mut parts = resolved_tag(raw, true, style_markers);
        if tag.total_bindings == 0 {
            append(&mut parts, literal(ending));
        }
        parts
    };
    Ok(json!({"plain":plain,"hydrated":hydrated,"count":tag.total_bindings,"ending":ending}))
}

struct Lowerer<'a> {
    locator: &'a Locator,
    bodies: Vec<Value>,
    body_keys: HashMap<u64, Vec<usize>>,
    elements: [HashMap<String, usize>; 2],
}

impl Lowerer<'_> {
    fn intern(&mut self, ops: Vec<Value>) -> usize {
        let body = Value::Array(ops);
        let mut hash = DefaultHasher::new();
        body.hash(&mut hash);
        let key = hash.finish();
        let candidates = self.body_keys.entry(key).or_default();
        if let Some(id) = candidates.iter().find(|id| self.bodies[**id] == body) {
            return *id;
        }
        let id = self.bodies.len();
        self.bodies.push(body);
        candidates.push(id);
        id
    }

    fn body(
        &mut self,
        source: &str,
        body: &Body,
        depth: usize,
        style_markers: bool,
    ) -> Result<usize, RenderError> {
        self.plan(&source[body.range.clone()], depth, style_markers)
            .map_err(|e| e.rebase(source, body.range.start))
    }

    fn plan(
        &mut self,
        source: &str,
        depth: usize,
        style_markers: bool,
    ) -> Result<usize, RenderError> {
        if depth > 128 {
            return Err(RenderError::InvalidTemplateMetadata {
                message: "server compilation exceeds 128 structural levels".into(),
            }
            .at(source, 0));
        }
        let mut ops = Vec::new();
        let inert = inert_style_ranges(source, style_markers)?;
        let enabled_at = |at| style_markers && !inert.iter().any(|range| range.contains(&at));
        for instruction in InstructionCursor::new(source, Some(self.locator)) {
            let op = match instruction {
                Instruction::Literal(range) => literal(&source[range]),
                Instruction::Tag(t) => {
                    let raw = &source[t.range.clone()];
                    let enabled = enabled_at(t.range.start);
                    if !enabled
                        && parse_element_attribute_parts(raw)
                            .iter()
                            .any(|a| a.name.eq_ignore_ascii_case("data-fast-stylesheet"))
                    {
                        // Do not turn marker-looking attributes in raw text/comments
                        // into request operations, including invalid-looking examples.
                        literal(raw)
                    } else if t.total_bindings == 0
                        && raw == t.stripped
                        && (!enabled
                            || (!needs_style_nonce(raw)
                                && !request_style(raw).map_err(|e| e.at(source, t.range.start))?))
                    {
                        literal(raw)
                    } else {
                        json!(["tag", tag(source, &t, enabled)?])
                    }
                }
                Instruction::Binding {
                    expression,
                    escaped,
                } => json!(["binding", path(&source[expression]), escaped]),
                Instruction::When(when) => {
                    let body = self.body(
                        source,
                        &when.body,
                        depth + 1,
                        enabled_at(when.body.range.start),
                    )?;
                    json!(["when", condition(&when.expression), body])
                }
                Instruction::Repeat(repeat) => {
                    let body = self.body(
                        source,
                        &repeat.body,
                        depth + 1,
                        enabled_at(repeat.body.range.start),
                    )?;
                    json!([
                        "repeat",
                        path(&repeat.variable),
                        path(&repeat.collection),
                        repeat.collection,
                        body
                    ])
                }
                Instruction::Element(element) => {
                    let authored = &source[element.at..element.after];
                    let enabled = enabled_at(element.at);
                    let cache = usize::from(enabled);
                    let element_id = if let Some(id) = self.elements[cache].get(authored) {
                        *id
                    } else {
                        let op = self.element(source, &element, depth + 1, enabled)?;
                        let element_id = self.intern(vec![op]);
                        self.elements[cache].insert(authored.into(), element_id);
                        element_id
                    };
                    json!(["call", element_id])
                }
                Instruction::Deferred(directive) => {
                    let at = directive.position();
                    return Err(match directive {
                        Directive::DoubleBrace(_) | Directive::TripleBrace(_) => {
                            let triple = matches!(directive, Directive::TripleBrace(_));
                            let start = at + if triple { 3 } else { 2 };
                            let delimiter = if triple { "}}}" } else { "}}" };
                            let context = template_context(source, at);
                            if source[start..].contains(delimiter) {
                                RenderError::EmptyBinding { context }
                            } else {
                                let expr = crate::error::truncate(&source[start..], 30);
                                if triple {
                                    RenderError::UnclosedUnescapedBinding { expr, context }
                                } else {
                                    RenderError::UnclosedBinding { expr, context }
                                }
                            }
                        }
                        Directive::When(_) => When::parse(source, at).unwrap_err(),
                        Directive::Repeat(_) => Repeat::parse(source, at).unwrap_err(),
                        Directive::CustomElement(_) => Element::parse(source, at).unwrap_err(),
                    });
                }
            };
            append(&mut ops, op);
        }
        Ok(self.intern(ops))
    }

    fn element(
        &mut self,
        source: &str,
        el: &Element,
        depth: usize,
        style_markers: bool,
    ) -> Result<Value, RenderError> {
        if style_markers {
            request_style(&el.base).map_err(|e| e.at(source, el.at))?;
        }
        let children = el
            .children
            .as_ref()
            .ok_or_else(|| RenderError::UnclosedDirective {
                tag: el.name.clone(),
                context: template_context(source, el.at),
            })?;
        let body = self.body(source, children, depth, style_markers)?;
        let mut props = Vec::new();
        for (name, val) in &el.attrs {
            if name.starts_with('@')
                || name.starts_with('?')
                || ["f-ref", "f-slotted", "f-children"]
                    .iter()
                    .any(|key| name.eq_ignore_ascii_case(key))
            {
                continue;
            }
            let operand = match val {
                None => json!(["value", value(crate::JsonValue::Bool(true))]),
                Some(text) if text.starts_with("{{") && text.ends_with("}}") => {
                    json!(["path", path(&text[2..text.len() - 2])])
                }
                Some(text) => {
                    let trimmed = text.trim();
                    let parsed = if (trimmed.starts_with('[') && trimmed.ends_with(']'))
                        || (trimmed.starts_with('{') && trimmed.ends_with('}'))
                    {
                        crate::json::parse(trimmed).ok()
                    } else {
                        None
                    };
                    json!([
                        "value",
                        value(parsed.unwrap_or_else(|| crate::JsonValue::String(text.clone())))
                    ])
                }
            };
            let lowered = name.to_lowercase();
            let (camel, none, group) = if let Some(prop) = lowered.strip_prefix(':') {
                (prop.to_string(), prop.to_string(), None)
            } else if let Some(path) = data_attr_to_dataset_key(&lowered) {
                (
                    "dataset".into(),
                    "dataset".into(),
                    Some(path.split_once('.').unwrap().1.to_string()),
                )
            } else if let Some(key) =
                aria_attr_to_property_key(&lowered).or_else(|| html_attr_to_property_key(&lowered))
            {
                (key.to_string(), key.to_string(), None)
            } else {
                (kebab_to_camel(&lowered), lowered, None)
            };
            props.push(json!([camel, none, group, operand]));
        }
        let author_names = el
            .attrs
            .iter()
            .filter(|(name, _)| !client_only(name))
            .map(|(name, _)| name.strip_prefix('?').unwrap_or(name).to_lowercase())
            .collect::<Vec<_>>();
        let defaults = self
            .locator
            .get_host_attributes(&el.name)
            .iter()
            .filter(|(name, _)| {
                !client_only(name)
                    && !author_names
                        .contains(&name.strip_prefix('?').unwrap_or(name).to_lowercase())
            })
            .map(|(name, val)| {
                json!([
                    name.strip_prefix('?').unwrap_or(name).to_lowercase(),
                    attribute(name, val.as_deref(), name, 2)
                ])
            })
            .collect::<Vec<_>>();
        let normal = if el.binding_count == 0 {
            vec![literal(crate::attribute::strip_client_only_attrs(&el.base))]
        } else {
            resolved_tag(&el.base, true, style_markers)
        };
        let mut entry = vec![literal(format!("<{}", el.name))];
        for attr in attributes(&el.base, true, 1, style_markers) {
            append(&mut entry, attr);
        }
        Ok(json!(["element", {
            "name":el.name, "body":body, "closing":&source[children.range.end..el.after],
            "opening":tag(source, &el.opening, style_markers)?, "props":props, "entry":entry, "normal":normal,
            "count":el.binding_count, "defaults":defaults
        }]))
    }
}

pub(crate) fn lower(entry: &str, locator: &Locator) -> Result<Value, RenderError> {
    let mut compiler = Lowerer {
        locator,
        bodies: Vec::new(),
        body_keys: HashMap::new(),
        elements: Default::default(),
    };
    let source = crate::code_escape::escape_code_sample_elements(entry);
    let entry_id = compiler
        .plan(&source, 0, true)
        .map_err(|e| e.authored(entry))?;
    let mut names = locator.template_names().collect::<Vec<_>>();
    names.sort_unstable();
    let mut components = serde_json::Map::new();
    for name in names {
        for attrs in [
            locator.get_host_attributes(name),
            locator.get_shadowroot_attributes(name),
        ] {
            if attrs
                .iter()
                .any(|(name, _)| name.eq_ignore_ascii_case("data-fast-stylesheet"))
            {
                return Err(RenderError::InvalidTemplateMetadata {
                    message: "Request-scoped stylesheet markers are only valid on stylesheet link elements".into(),
                }.at(locator.authored_template(name).unwrap(), 0).in_template(name));
            }
        }
        let shadow = compiler
            .plan(locator.get_template(name).unwrap(), 0, true)
            .map_err(|e| {
                e.authored(locator.authored_template(name).unwrap())
                    .in_template(name)
            })?;
        let host = compiler.plan(&format!("<{name}></{name}>"), 0, true)?;
        components.insert(name.into(), json!({"shadow":shadow,"host":host,"tag":format!("<template{}>", locator.shadowroot_markup(name))}));
    }
    Ok(json!({
        "entry":entry_id,
        "bodies":compiler.bodies, "components":components
    }))
}
