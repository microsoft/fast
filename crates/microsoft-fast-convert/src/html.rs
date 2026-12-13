use crate::error::{template_context, ConvertError};

#[derive(Debug, Clone)]
pub(crate) struct ParsedTemplate {
    pub(crate) _name: String,
    pub(crate) template: String,
    pub(crate) template_start: usize,
    pub(crate) publisher_start: usize,
    /// Attributes present on the outer `<f-template>` wrapper, excluding `name`.
    /// `webui-prerelease` and `fast-v3-ts` ignore these; the native `webui`
    /// target uses them to transfer Shadow/Light DOM policy onto the inner
    /// `<template>`.
    pub(crate) publisher_attributes: Vec<ParsedAttribute>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ParsedAttribute {
    pub(crate) name: String,
    pub(crate) value: Option<String>,
    pub(crate) raw: String,
}

pub(crate) fn parse_template_document(template: &str) -> Result<ParsedTemplate, ConvertError> {
    let f_templates = find_open_tags(template, "f-template");
    match f_templates.len() {
        0 => return Err(ConvertError::MissingFTemplate),
        1 => {}
        count => {
            return Err(ConvertError::MultipleFTemplates { count }.at(template, f_templates[1]))
        }
    }

    fn validate_directive_casing(source: &str) -> Result<(), ConvertError> {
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
            let Some(name) = read_tag_name(source, at) else {
                continue;
            };
            let directive = ["f-when", "f-repeat"]
                .iter()
                .any(|key| name.eq_ignore_ascii_case(key));
            let attrs = parse_attributes(&source[at..end]);
            for authored in std::iter::once(name.as_str()).filter(|_| directive).chain(
                attrs.iter().map(|attr| attr.name.as_str()).filter(|key| {
                    ["f-ref", "f-slotted", "f-children"]
                        .iter()
                        .any(|name| key.eq_ignore_ascii_case(name))
                        || (directive && key.eq_ignore_ascii_case("value"))
                }),
            ) {
                if authored.bytes().any(|byte| byte.is_ascii_uppercase()) {
                    return Err(ConvertError::InvalidDirectiveCasing {
                        name: authored.into(),
                        context: template_context(source, at),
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

    let f_template_start = f_templates[0];
    let f_template_end =
        find_tag_end(template, f_template_start).ok_or_else(|| ConvertError::UnclosedTag {
            context: template_context(template, f_template_start),
        })?;
    let f_template_tag = &template[f_template_start..f_template_end];
    let name = read_attribute_value(f_template_tag, "name")
        .ok_or_else(|| ConvertError::MissingFTemplateName.at(template, f_template_start))?;
    let name = name.trim();
    if name.is_empty() {
        return Err(ConvertError::EmptyFTemplateName.at(template, f_template_start));
    }

    let (f_template_close, _) = find_matching_close(template, f_template_start, "f-template")
        .ok_or_else(|| {
            ConvertError::UnclosedElement {
                tag: "f-template".to_string(),
                context: template_context(template, f_template_start),
            }
            .in_template(name)
        })?;
    let body = &template[f_template_end..f_template_close];

    let inner_templates = find_open_tags(body, "template");
    match inner_templates.len() {
        0 => {
            return Err(ConvertError::MissingInnerTemplate
                .at(template, f_template_start)
                .in_template(name))
        }
        1 => {}
        count => {
            return Err(ConvertError::MultipleInnerTemplates { count }
                .at(template, f_template_end + inner_templates[1])
                .in_template(name))
        }
    }

    let inner_start = inner_templates[0];
    let (_, inner_close_end) =
        find_matching_close(body, inner_start, "template").ok_or_else(|| {
            ConvertError::UnclosedElement {
                tag: "template".to_string(),
                context: template_context(body, inner_start),
            }
            .rebase(template, f_template_end)
            .in_template(name)
        })?;

    let publisher_attributes = parse_attributes(f_template_tag)
        .into_iter()
        .filter(|attr| attr.name != "name")
        .collect();

    validate_directive_casing(&body[inner_start..inner_close_end]).map_err(|error| {
        error
            .rebase(template, f_template_end + inner_start)
            .in_template(name)
    })?;

    let inner_tag_end = find_tag_end(body, inner_start).ok_or_else(|| {
        ConvertError::UnclosedTag {
            context: template_context(template, f_template_end + inner_start),
        }
        .in_template(name)
    })?;
    for attr in parse_attributes(&body[inner_start..inner_tag_end]) {
        let binding = attr.value.as_deref().is_some_and(|value| {
            let value = value.trim();
            value.contains("{{") || (value.starts_with('{') && value.ends_with('}'))
        });
        if !attr.name.starts_with('@')
            && !attr.name.starts_with(':')
            && !matches!(attr.name.as_str(), "f-ref" | "f-slotted" | "f-children")
            && !attr.name.to_ascii_lowercase().starts_with("shadowroot")
            && !binding
        {
            return Err(ConvertError::UnsupportedStaticHostAttribute {
                attribute: attr.name,
                context: template_context(template, f_template_end + inner_start),
            }
            .in_template(name));
        }
    }

    Ok(ParsedTemplate {
        _name: name.to_string(),
        template: body[inner_start..inner_close_end].to_string(),
        template_start: f_template_end + inner_start,
        publisher_start: f_template_start,
        publisher_attributes,
    })
}

pub(crate) fn find_open_tags(template: &str, tag_name: &str) -> Vec<usize> {
    let mut tags = Vec::new();
    let mut pos = 0;

    while let Some(relative) = template[pos..].find('<') {
        let lt = pos + relative;
        if template[lt..].starts_with("<!--") {
            pos = find_comment_end(template, lt).unwrap_or(template.len());
            continue;
        }
        if let Some(end) = style_element_end(template, lt) {
            pos = end;
            continue;
        }

        match read_tag_name(template, lt) {
            Some(name) => {
                if name == tag_name {
                    tags.push(lt);
                }
                pos = find_tag_end(template, lt).unwrap_or(lt + 1);
            }
            None => pos = lt + 1,
        }
    }

    tags
}

pub(crate) fn find_matching_close(
    template: &str,
    open_start: usize,
    tag_name: &str,
) -> Option<(usize, usize)> {
    let open_end = find_tag_end(template, open_start)?;
    if is_self_closing_tag(&template[open_start..open_end]) {
        return None;
    }

    let mut depth = 1usize;
    let mut pos = open_end;

    while let Some(relative) = template[pos..].find('<') {
        let lt = pos + relative;
        if let Some(end) = style_element_end(template, lt) {
            pos = end;
            continue;
        }
        if template[lt..].starts_with("<!--") {
            pos = find_comment_end(template, lt).unwrap_or(template.len());
            continue;
        }

        if template[lt..].starts_with("</") {
            if let Some(name) = read_closing_tag_name(template, lt) {
                let close_end = find_tag_end(template, lt)?;
                if name == tag_name {
                    depth -= 1;
                    if depth == 0 {
                        return Some((lt, close_end));
                    }
                }
                pos = close_end;
            } else {
                pos = lt + 1;
            }
            continue;
        }

        if let Some(name) = read_tag_name(template, lt) {
            let tag_end = find_tag_end(template, lt)?;
            if name == tag_name && !is_self_closing_tag(&template[lt..tag_end]) {
                depth += 1;
            }
            pos = tag_end;
        } else {
            pos = lt + 1;
        }
    }

    None
}

/// Preserve CSS raw text, including template-like strings and tag-like content.
pub(crate) fn style_element_end(template: &str, at: usize) -> Option<usize> {
    if !read_tag_name(template, at)?.eq_ignore_ascii_case("style") {
        return None;
    }
    let mut pos = find_tag_end(template, at)?;
    while let Some(relative) = template[pos..].find("</") {
        let close = pos + relative;
        let name = close + 2;
        if template
            .as_bytes()
            .get(name..name + 5)
            .is_some_and(|value| value.eq_ignore_ascii_case(b"style"))
            && template
                .as_bytes()
                .get(name + 5)
                .is_none_or(|byte| byte.is_ascii_whitespace() || matches!(byte, b'/' | b'>'))
        {
            return Some(find_tag_end(template, close).unwrap_or(template.len()));
        }
        pos = name;
    }
    Some(template.len())
}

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

pub(crate) fn read_tag_name(template: &str, lt_pos: usize) -> Option<String> {
    let bytes = template.as_bytes();
    let mut i = lt_pos;
    if bytes.get(i) != Some(&b'<') {
        return None;
    }
    i += 1;

    if matches!(bytes.get(i), Some(b'/') | Some(b'!') | Some(b'?')) {
        return None;
    }

    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
        i += 1;
    }

    let start = i;
    while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' && bytes[i] != b'/'
    {
        i += 1;
    }

    if i == start {
        None
    } else {
        Some(template[start..i].to_string())
    }
}

fn read_closing_tag_name(template: &str, lt_pos: usize) -> Option<String> {
    let bytes = template.as_bytes();
    let mut i = lt_pos;
    if bytes.get(i) != Some(&b'<') || bytes.get(i + 1) != Some(&b'/') {
        return None;
    }
    i += 2;

    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
        i += 1;
    }

    let start = i;
    while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' && bytes[i] != b'/'
    {
        i += 1;
    }

    if i == start {
        None
    } else {
        Some(template[start..i].to_string())
    }
}

pub(crate) fn is_self_closing_tag(open_tag: &str) -> bool {
    let trimmed = open_tag.trim_end();
    trimmed.ends_with("/>")
}

pub(crate) fn parse_attributes(open_tag: &str) -> Vec<ParsedAttribute> {
    let mut attrs = Vec::new();
    let bytes = open_tag.as_bytes();
    let mut i = 0;

    if bytes.get(i) == Some(&b'<') {
        i += 1;
    }

    while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' && bytes[i] != b'/'
    {
        i += 1;
    }

    loop {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }

        if i >= bytes.len() || bytes[i] == b'>' || bytes[i] == b'/' {
            break;
        }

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
        let name = open_tag[name_start..name_end].to_string();
        if name.is_empty() {
            i += 1;
            continue;
        }

        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }

        if i >= bytes.len() || bytes[i] != b'=' {
            attrs.push(ParsedAttribute {
                name,
                value: None,
                raw: open_tag[name_start..name_end].to_string(),
            });
            continue;
        }

        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }

        let (value, next) = parse_attribute_value(open_tag, bytes, i);
        i = next;

        attrs.push(ParsedAttribute {
            name,
            value: Some(value),
            raw: open_tag[name_start..i].to_string(),
        });
    }

    attrs
}

pub(crate) fn read_attribute_value(open_tag: &str, name: &str) -> Option<String> {
    parse_attributes(open_tag)
        .into_iter()
        .find(|attr| attr.name == name)
        .and_then(|attr| attr.value)
}

fn parse_attribute_value(open_tag: &str, bytes: &[u8], i: usize) -> (String, usize) {
    if matches!(bytes.get(i), Some(b'"') | Some(b'\'')) {
        let quote = bytes[i];
        let start = i + 1;
        let mut end = start;
        while end < bytes.len() && bytes[end] != quote {
            end += 1;
        }
        let value = open_tag[start..end].to_string();
        (value, if end < bytes.len() { end + 1 } else { end })
    } else {
        let start = i;
        let mut end = i;
        while end < bytes.len() && !bytes[end].is_ascii_whitespace() && bytes[end] != b'>' {
            end += 1;
        }
        (open_tag[start..end].to_string(), end)
    }
}

fn find_comment_end(template: &str, start: usize) -> Option<usize> {
    template[start..]
        .find("-->")
        .map(|relative| start + relative + 3)
}
