use super::{required_binding_value, strip_single_brace, validate_directive_attrs};
use crate::error::{template_context, ConvertError};
use crate::expression::{
    event_handler_to_arrow, expression_to_arrow, is_path, parse_repeat_expression, BindingContext,
    RepeatScope,
};
use crate::html::{
    find_matching_close, find_tag_end, is_self_closing_tag, parse_attributes,
    read_closing_tag_name, read_tag_name, ParsedAttribute,
};
use crate::syntax::SyntaxMetadata;
use crate::{ConvertOptions, TypeContract};

pub(crate) const METADATA: SyntaxMetadata = SyntaxMetadata {
    name: "fast-v3-ts",
    extension: ".ts",
    suffix: ".template.ts",
};

pub(crate) fn convert(
    template: &str,
    options: &ConvertOptions,
    root: Option<&TypeContract>,
) -> Result<String, ConvertError> {
    let type_source_root = options
        .type_source
        .as_deref()
        .and_then(|source| source.split('.').next());
    let mut state = TsState {
        elements_helper: if type_source_root == Some("elements") {
            "_elements"
        } else {
            "elements"
        },
        event_type_helper: if type_source_root == Some("DOMEventFor") {
            "_DOMEventFor"
        } else {
            "DOMEventFor"
        },
        ..TsState::default()
    };
    let body = convert_segment(
        template,
        &mut state,
        &BindingContext {
            root,
            ..BindingContext::default()
        },
        ElementContext::Html,
    )?;

    let mut output = String::new();
    let template_type = if type_source_root == Some("ElementViewTemplate") {
        "_ElementViewTemplate"
    } else {
        "ElementViewTemplate"
    };
    output.push_str("import { html } from \"@microsoft/fast-element/html.js\";\n");
    if options.typed {
        let imported = if template_type == "ElementViewTemplate" {
            template_type.to_string()
        } else {
            format!("ElementViewTemplate as {template_type}")
        };
        output.push_str(&format!(
            "import type {{ {imported} }} from \"@microsoft/fast-element\";\n"
        ));
    }
    if state.repeat {
        output.push_str("import { repeat } from \"@microsoft/fast-element/repeat.js\";\n");
    }
    if state.when {
        output.push_str("import { when } from \"@microsoft/fast-element/when.js\";\n");
    }
    if state.ref_attr {
        output.push_str("import { ref } from \"@microsoft/fast-element/ref.js\";\n");
    }
    if state.children {
        output.push_str("import { children } from \"@microsoft/fast-element/children.js\";\n");
    }
    if state.slotted {
        output.push_str("import { slotted } from \"@microsoft/fast-element/slotted.js\";\n");
    }
    if state.elements {
        let imported = if state.elements_helper == "elements" {
            "elements"
        } else {
            "elements as _elements"
        };
        output.push_str(&format!(
            "import {{ {imported} }} from \"@microsoft/fast-element\";\n"
        ));
    }
    if let (Some(type_source), Some(type_source_import)) = (
        options.type_source.as_deref(),
        options.type_source_import.as_deref(),
    ) {
        output.push_str(&format!(
            "import type {{ {} }} from \"{}\";\n",
            type_source
                .split('.')
                .next()
                .expect("Type source was validated"),
            escape_js_string(type_source_import)
        ));
    }
    if state.event_type {
        output.push_str(&format!(
            "\ntype {}<TMap, TName extends string> =\n    TName extends keyof TMap ? TMap[TName] : globalThis.Event;\n",
            state.event_type_helper
        ));
    }
    output.push_str("\nexport const template");
    if options.typed {
        output.push_str(&format!(": {template_type}"));
        if let Some(type_source) = options.type_source.as_deref() {
            output.push_str(&format!("<{type_source}>"));
        }
    }
    output.push_str(" = html");
    if let Some(type_source) = options.type_source.as_deref() {
        output.push('<');
        output.push_str(type_source);
        output.push('>');
    }
    output.push('`');
    output.push_str(&body);
    output.push_str("`;\n");

    Ok(output)
}

/// Convert a CSS stylesheet string into FAST v3 TypeScript source that imports
/// `css` and exports `export_name` as a `css` tagged template.
///
/// `export_name` must already be a validated TypeScript identifier — validation
/// is performed by the caller (`converter::convert_stylesheet`) so error
/// messages stay centralized alongside the other `ConvertError` variants.
pub(crate) fn convert_stylesheet(stylesheet: &str, export_name: &str, typed: bool) -> String {
    let mut output = String::new();
    let style_type = if export_name == "ElementStyles" {
        "_ElementStyles"
    } else {
        "ElementStyles"
    };
    output.push_str("import { css } from \"@microsoft/fast-element/css.js\";\n");
    if typed {
        let imported = if style_type == "ElementStyles" {
            style_type.to_string()
        } else {
            format!("ElementStyles as {style_type}")
        };
        output.push_str(&format!(
            "import type {{ {imported} }} from \"@microsoft/fast-element\";\n"
        ));
    }
    output.push('\n');
    output.push_str("export const ");
    output.push_str(export_name);
    if typed {
        output.push_str(&format!(": {style_type}"));
    }
    output.push_str(" = css`");
    output.push_str(&escape_ts_literal_with_carriage_returns(stylesheet));
    output.push_str("`;\n");
    output
}

#[derive(Default)]
struct TsState {
    repeat: bool,
    when: bool,
    ref_attr: bool,
    children: bool,
    slotted: bool,
    elements: bool,
    elements_helper: &'static str,
    event_type: bool,
    event_type_helper: &'static str,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ElementContext {
    Html,
    Svg,
    MathMl,
    MathMlText,
    MathMlAnnotation,
}

impl ElementContext {
    fn element(self, tag: &str) -> Self {
        match self {
            Self::Html => match tag {
                "svg" => Self::Svg,
                "math" => Self::MathMl,
                _ => Self::Html,
            },
            Self::MathMlText if matches!(tag, "mglyph" | "malignmark") => Self::MathMl,
            Self::MathMlText => Self::Html.element(tag),
            Self::MathMlAnnotation if tag == "svg" => Self::Svg,
            Self::MathMlAnnotation => Self::MathMl,
            _ => self,
        }
    }

    fn children(self, tag: &str, open_tag: &str) -> Self {
        match (self, tag) {
            (Self::Svg, "foreignobject" | "desc" | "title") => Self::Html,
            (Self::MathMl, "mi" | "mo" | "mn" | "ms" | "mtext") => Self::MathMlText,
            (Self::MathMl, "annotation-xml") => {
                if parse_attributes(open_tag).iter().any(|attr| {
                    attr.name.eq_ignore_ascii_case("encoding")
                        && attr.value.as_deref().is_some_and(|value| {
                            value.eq_ignore_ascii_case("text/html")
                                || value.eq_ignore_ascii_case("application/xhtml+xml")
                        })
                }) {
                    Self::Html
                } else {
                    Self::MathMlAnnotation
                }
            }
            _ => self,
        }
    }

    fn event_map(self, tag: &str) -> &'static str {
        match (self, tag) {
            (Self::Html, "body") => "HTMLBodyElementEventMap",
            (Self::Html, "frameset") => "HTMLFrameSetElementEventMap",
            (Self::Html, "audio") => "HTMLMediaElementEventMap",
            (Self::Html, "video") => "HTMLVideoElementEventMap",
            (Self::Html, _) => "HTMLElementEventMap",
            (Self::Svg, "svg") => "SVGSVGElementEventMap",
            (Self::Svg, _) => "SVGElementEventMap",
            _ => "MathMLElementEventMap",
        }
    }

    fn is_void(self, tag: &str) -> bool {
        self == Self::Html
            && matches!(
                tag,
                "area"
                    | "base"
                    | "br"
                    | "col"
                    | "embed"
                    | "hr"
                    | "img"
                    | "input"
                    | "link"
                    | "meta"
                    | "param"
                    | "source"
                    | "track"
                    | "wbr"
            )
    }
}

fn convert_segment(
    template: &str,
    state: &mut TsState,
    scopes: &BindingContext<'_>,
    namespace: ElementContext,
) -> Result<String, ConvertError> {
    let mut out = String::with_capacity(template.len());
    let mut pos = 0usize;
    let mut parents: Vec<(String, ElementContext)> = Vec::new();

    while pos < template.len() {
        let context = parents.last().map_or(namespace, |(_, context)| *context);
        if let Some(end) = crate::html::style_element_end(template, pos) {
            out.push_str(&escape_ts_literal_with_carriage_returns(
                &template[pos..end],
            ));
            pos = end;
            continue;
        }
        if template[pos..].starts_with("<!--") {
            if let Some(end) = template[pos..].find("-->") {
                let end = pos + end + 3;
                out.push_str(&escape_ts_literal(&template[pos..end]));
                pos = end;
                continue;
            }
        }

        if template[pos..].starts_with("{{{") {
            let start = pos + 3;
            let end = template[start..]
                .find("}}}")
                .map(|relative| start + relative)
                .ok_or_else(|| ConvertError::UnclosedBinding {
                    context: template_context(template, pos),
                })?;
            let expression = template[start..end].trim();
            if expression.is_empty() {
                return Err(ConvertError::EmptyBinding {
                    context: template_context(template, pos),
                });
            }
            out.push_str(&format!(
                "<div :innerHTML=\"${{{}}}\"></div>",
                expression_to_arrow(expression, scopes, template, pos)?
            ));
            pos = end + 3;
            continue;
        }

        if template[pos..].starts_with("{{") {
            let (binding, next) = convert_text_binding(template, pos, scopes)?;
            out.push_str(&binding);
            pos = next;
            continue;
        }

        if template[pos..].starts_with("</") {
            let tag_end = find_tag_end(template, pos).ok_or_else(|| ConvertError::UnclosedTag {
                context: template_context(template, pos),
            })?;
            if let Some(tag) = read_closing_tag_name(template, pos) {
                if let Some(index) = parents
                    .iter()
                    .rposition(|(name, _)| name.eq_ignore_ascii_case(&tag))
                {
                    parents.truncate(index);
                }
            }
            out.push_str(&escape_ts_literal(&template[pos..tag_end]));
            pos = tag_end;
            continue;
        }

        if template[pos..].starts_with('<') {
            if let Some(tag_name) = read_tag_name(template, pos) {
                match tag_name.as_str() {
                    "f-repeat" => {
                        let (converted, next) =
                            convert_repeat(template, pos, state, scopes, context)?;
                        out.push_str(&converted);
                        pos = next;
                        continue;
                    }
                    "f-when" => {
                        let (converted, next) =
                            convert_when(template, pos, state, scopes, context)?;
                        out.push_str(&converted);
                        pos = next;
                        continue;
                    }
                    _ if tag_name.starts_with("f-") => {
                        return Err(ConvertError::UnsupportedFElement {
                            tag: tag_name,
                            context: template_context(template, pos),
                        });
                    }
                    _ => {
                        let normalized = tag_name.to_ascii_lowercase();
                        let namespace = context.element(&normalized);
                        let (tag, next) =
                            convert_open_tag(template, pos, state, scopes, namespace)?;
                        let open_tag = &template[pos..next];
                        if !is_self_closing_tag(open_tag) && !namespace.is_void(&normalized) {
                            let children = namespace.children(&normalized, open_tag);
                            parents.push((normalized, children));
                        }
                        out.push_str(&tag);
                        pos = next;
                        continue;
                    }
                }
            }
        }

        let next = pos + template[pos..].chars().next().unwrap().len_utf8();
        let next_special = find_next_special(template, next).unwrap_or(template.len());
        out.push_str(&escape_ts_literal(&template[pos..next_special]));
        pos = next_special;
    }

    Ok(out)
}

fn convert_text_binding(
    template: &str,
    start: usize,
    scopes: &BindingContext<'_>,
) -> Result<(String, usize), ConvertError> {
    let expr_start = start + 2;
    let end = template[expr_start..]
        .find("}}")
        .map(|relative| expr_start + relative)
        .ok_or_else(|| ConvertError::UnclosedBinding {
            context: template_context(template, start),
        })?;
    let expr = template[expr_start..end].trim();
    if expr.is_empty() {
        return Err(ConvertError::EmptyBinding {
            context: template_context(template, start),
        });
    }

    Ok((
        format!(
            "${{{}}}",
            expression_to_arrow(expr, scopes, template, start)?
        ),
        end + 2,
    ))
}

fn convert_repeat(
    template: &str,
    start: usize,
    state: &mut TsState,
    scopes: &BindingContext<'_>,
    namespace: ElementContext,
) -> Result<(String, usize), ConvertError> {
    let tag_end = find_tag_end(template, start).ok_or_else(|| ConvertError::UnclosedTag {
        context: template_context(template, start),
    })?;
    let open_tag = &template[start..tag_end];
    validate_directive_attrs(open_tag, template, start)?;
    let expr = required_binding_value(open_tag, "f-repeat", template, start)?;
    let (alias, source) = parse_repeat_expression(&expr, template, start)?;
    let selector = expression_to_arrow(&source, scopes, template, start)?;
    let (close_start, close_end) =
        find_matching_close(template, start, "f-repeat").ok_or_else(|| {
            ConvertError::UnclosedElement {
                tag: "f-repeat".to_string(),
                context: template_context(template, start),
            }
        })?;

    let mut child_scopes = scopes.clone();
    child_scopes.repeats.push(RepeatScope {
        alias,
        item: scopes.value_type(&source).and_then(TypeContract::item),
    });
    let inner = convert_segment(
        &template[tag_end..close_start],
        state,
        &child_scopes,
        namespace,
    )
    .map_err(|error| error.rebase(template, tag_end))?;
    state.repeat = true;

    Ok((
        format!("${{repeat({selector}, x => html`{inner}`)}}"),
        close_end,
    ))
}

fn convert_when(
    template: &str,
    start: usize,
    state: &mut TsState,
    scopes: &BindingContext<'_>,
    namespace: ElementContext,
) -> Result<(String, usize), ConvertError> {
    let tag_end = find_tag_end(template, start).ok_or_else(|| ConvertError::UnclosedTag {
        context: template_context(template, start),
    })?;
    let open_tag = &template[start..tag_end];
    validate_directive_attrs(open_tag, template, start)?;
    let expr = required_binding_value(open_tag, "f-when", template, start)?;
    let condition = expression_to_arrow(&expr, scopes, template, start)?;
    let (close_start, close_end) =
        find_matching_close(template, start, "f-when").ok_or_else(|| {
            ConvertError::UnclosedElement {
                tag: "f-when".to_string(),
                context: template_context(template, start),
            }
        })?;
    let inner = convert_segment(&template[tag_end..close_start], state, scopes, namespace)
        .map_err(|error| error.rebase(template, tag_end))?;
    state.when = true;

    Ok((format!("${{when({condition}, html`{inner}`)}}"), close_end))
}

fn convert_open_tag(
    template: &str,
    start: usize,
    state: &mut TsState,
    scopes: &BindingContext<'_>,
    namespace: ElementContext,
) -> Result<(String, usize), ConvertError> {
    let tag_end = find_tag_end(template, start).ok_or_else(|| ConvertError::UnclosedTag {
        context: template_context(template, start),
    })?;
    let open_tag = &template[start..tag_end];
    let tag_name = read_tag_name(template, start).unwrap_or_default();
    let mut out = String::new();
    out.push('<');
    out.push_str(&tag_name);
    let event_map = namespace.event_map(&tag_name.to_ascii_lowercase());

    for attr in parse_attributes(open_tag) {
        append_converted_attribute(&mut out, attr, template, start, state, scopes, event_map)?;
    }

    if is_self_closing_tag(open_tag) {
        out.push_str(" />");
    } else {
        out.push('>');
    }

    Ok((out, tag_end))
}

fn append_converted_attribute(
    out: &mut String,
    attr: ParsedAttribute,
    template: &str,
    at: usize,
    state: &mut TsState,
    scopes: &BindingContext<'_>,
    event_map: &str,
) -> Result<(), ConvertError> {
    if attr.name.starts_with("f-") {
        append_f_attribute(out, attr, template, at, state)?;
        return Ok(());
    }

    if attr.name.starts_with('@') {
        if let Some(value) = attr.value.as_deref() {
            if let Some(handler) = strip_single_brace(value) {
                let event_type = format!(
                    "{}<globalThis.{event_map}, \"{}\">",
                    state.event_type_helper,
                    escape_js_string(&attr.name[1..])
                );
                let (converted, uses_event_type) =
                    event_handler_to_arrow(handler, &event_type, scopes, template, at)?;
                state.event_type |= uses_event_type;
                out.push_str(&format!(" {}=\"${{{converted}}}\"", attr.name));
                return Ok(());
            }
        }
    }

    if attr.name.starts_with(':') {
        if let Some(binding) = attr.value.as_deref().and_then(strip_single_brace) {
            let converted = expression_to_arrow(binding, scopes, template, at)?;
            out.push_str(&format!(" {}=\"${{{converted}}}\"", attr.name));
            return Ok(());
        }
    }

    if let Some(value) = attr.value.as_deref() {
        if value.contains("{{") {
            let converted = convert_attribute_value(value, template, at, scopes)?;
            out.push_str(&format!(" {}=\"{}\"", attr.name, converted));
            return Ok(());
        }
    }

    out.push(' ');
    out.push_str(&escape_ts_literal(&attr.raw));
    Ok(())
}

fn append_f_attribute(
    out: &mut String,
    attr: ParsedAttribute,
    template: &str,
    at: usize,
    state: &mut TsState,
) -> Result<(), ConvertError> {
    let (helper, flag): (&str, fn(&mut TsState) -> &mut bool) = match attr.name.as_str() {
        "f-ref" => ("ref", |state| &mut state.ref_attr),
        "f-children" => ("children", |state| &mut state.children),
        "f-slotted" => ("slotted", |state| &mut state.slotted),
        _ => {
            return Err(ConvertError::UnsupportedFAttribute {
                attribute: attr.name,
                context: template_context(template, at),
            });
        }
    };

    let value = attr
        .value
        .ok_or_else(|| ConvertError::UnsupportedFAttribute {
            attribute: attr.name.clone(),
            context: template_context(template, at),
        })?;
    let normalized = normalize_f_attribute_value(&value);
    let parsed = if helper == "ref" {
        is_path(normalized).then_some((normalized, None))
    } else {
        parse_node_directive_value(normalized)
    };
    let Some((property, selector)) = parsed else {
        return Err(ConvertError::UnsupportedFAttribute {
            attribute: attr.name,
            context: template_context(template, at),
        });
    };

    *flag(state) = true;
    let property = escape_js_string(property);
    if let Some(selector) = selector {
        state.elements = true;
        let filter = if selector.is_empty() {
            format!("{}()", state.elements_helper)
        } else {
            format!(
                "{}(\"{}\")",
                state.elements_helper,
                escape_js_string(selector)
            )
        };
        out.push_str(&format!(
            " ${{{helper}({{ property: \"{property}\", filter: {filter} }})}}"
        ));
    } else {
        out.push_str(&format!(" ${{{helper}(\"{property}\")}}"));
    }
    Ok(())
}

fn parse_node_directive_value(value: &str) -> Option<(&str, Option<&str>)> {
    let (property, selector) = match value.split_once(" filter ") {
        Some((property, filter)) => (
            property,
            Some(filter.strip_prefix("elements(")?.strip_suffix(')')?),
        ),
        None => (value, None),
    };
    is_path(property).then_some((property, selector))
}

fn convert_attribute_value(
    value: &str,
    template: &str,
    at: usize,
    scopes: &BindingContext<'_>,
) -> Result<String, ConvertError> {
    let mut out = String::new();
    let mut pos = 0usize;

    while pos < value.len() {
        let Some(relative) = value[pos..].find("{{") else {
            out.push_str(&escape_ts_attribute_literal(&value[pos..]));
            break;
        };
        let start = pos + relative;
        out.push_str(&escape_ts_attribute_literal(&value[pos..start]));

        if value[start..].starts_with("{{{") {
            return Err(ConvertError::UnsupportedExpression {
                expr: "{{{…}}}".to_string(),
                reason: "triple-brace unescaped bindings are not supported in attributes"
                    .to_string(),
                context: template_context(template, at),
            });
        }

        let expr_start = start + 2;
        let end = value[expr_start..]
            .find("}}")
            .map(|relative| expr_start + relative)
            .ok_or_else(|| ConvertError::UnclosedBinding {
                context: template_context(template, at),
            })?;
        let expr = value[expr_start..end].trim();
        if expr.is_empty() {
            return Err(ConvertError::EmptyBinding {
                context: template_context(template, at),
            });
        }
        out.push_str(&format!(
            "${{{}}}",
            expression_to_arrow(expr, scopes, template, at)?
        ));
        pos = end + 2;
    }

    Ok(out)
}

fn normalize_f_attribute_value(value: &str) -> &str {
    strip_single_brace(value).unwrap_or(value).trim()
}

fn find_next_special(template: &str, from: usize) -> Option<usize> {
    let lt = template[from..].find('<').map(|relative| from + relative);
    let binding = template[from..].find("{{").map(|relative| from + relative);
    [lt, binding].into_iter().flatten().min()
}

fn escape_ts_literal(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut chars = value.chars().peekable();

    while let Some(ch) = chars.next() {
        match ch {
            '`' => out.push_str("\\`"),
            '\\' => out.push_str("\\\\"),
            '$' if chars.peek() == Some(&'{') => {
                out.push_str("\\${");
                chars.next();
            }
            _ => out.push(ch),
        }
    }

    out
}

/// Escape a string for a TypeScript template literal, additionally escaping
/// carriage returns (`\r`) as the two-character sequence `\r`. Used for CSS
/// stylesheet content, which may retain `\r\n` line endings from disk.
fn escape_ts_literal_with_carriage_returns(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut chars = value.chars().peekable();

    while let Some(ch) = chars.next() {
        match ch {
            '`' => out.push_str("\\`"),
            '\\' => out.push_str("\\\\"),
            '\r' => out.push_str("\\r"),
            '$' if chars.peek() == Some(&'{') => {
                out.push_str("\\${");
                chars.next();
            }
            _ => out.push(ch),
        }
    }

    out
}

fn escape_ts_attribute_literal(value: &str) -> String {
    escape_ts_literal(&value.replace('"', "&quot;"))
}

fn escape_js_string(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            _ => out.push(ch),
        }
    }
    out
}
