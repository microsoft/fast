use crate::attribute::parse_element_attribute_parts;
use crate::{ErrorLocation, RenderError, SourceSpan};
use html5gum::{DefaultEmitter, Token, Tokenizer};

/// One replacement in original-document UTF-16 coordinates.
#[derive(Debug, Clone)]
pub struct TemplateInputEdit {
    pub start: usize,
    pub end: usize,
    pub text: String,
}

/// A complete publisher, adapted without rewriting its descendants.
#[derive(Debug, Clone)]
pub struct PreparedTemplateInput {
    original: String,
    pub html: String,
    pub source_offset: usize,
    pub content_offset: usize,
    pub edits: Vec<TemplateInputEdit>,
}

impl PreparedTemplateInput {
    /// Map a prepared-document or definition-content diagnostic to the original
    /// document. Keep preparation fields unchanged while using this mapping.
    pub fn map_location(
        &self,
        location: ErrorLocation,
        template_content: bool,
    ) -> Result<SourceSpan, RenderError> {
        let base = if template_content {
            self.content_offset
        } else {
            0
        };
        let source = &self.html[crate::f_template::utf16_byte(&self.html, base)?..];
        let generated =
            self.source_offset + base + crate::f_template::location_offset(source, location)?;
        let map = |offset: usize| {
            let mut original_cursor = 0;
            let mut generated_cursor = 0;
            for edit in &self.edits {
                let start = generated_cursor + edit.start - original_cursor;
                if offset < start {
                    break;
                }
                let end = start + edit.text.encode_utf16().count();
                if offset < end {
                    return edit.start;
                }
                generated_cursor = end;
                original_cursor = edit.end;
            }
            original_cursor + offset - generated_cursor
        };
        let start = crate::f_template::utf16_byte(&self.original, map(generated))?;
        let end = crate::f_template::utf16_byte(&self.original, map(generated + location.length))?;
        let mut locations = crate::binding_metadata::SourceLocations::new(&self.original);
        Ok(SourceSpan {
            start: locations.position(start),
            end: locations.position(end),
        })
    }
}

fn custom_tag(name: &str) -> bool {
    name.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && name.contains('-')
        && name.bytes().all(|byte| {
            byte.is_ascii_lowercase() || byte.is_ascii_digit() || b"._-".contains(&byte)
        })
}

fn invalid(message: impl Into<String>) -> RenderError {
    RenderError::InvalidTemplateMetadata {
        message: message.into(),
    }
}

/// Select one whole publisher, explicitly adapt its name, and optionally remove
/// one standalone double-brace text placeholder. No files or component modules
/// are loaded. Other bindings and descendant element names remain authored.
pub fn prepare_template_input(
    html: &str,
    tag_name: &str,
    source_tag_name: Option<&str>,
    style_placeholder: Option<&str>,
) -> Result<PreparedTemplateInput, RenderError> {
    let expected = source_tag_name.unwrap_or(tag_name);
    if !custom_tag(tag_name) || !custom_tag(expected) {
        return Err(invalid(
            "template publisher names must be custom-element identifiers",
        ));
    }
    if style_placeholder.is_some_and(|name| {
        name.is_empty()
            || !name.bytes().enumerate().all(|(index, byte)| {
                byte.is_ascii_alphabetic()
                    || b"_$".contains(&byte)
                    || (index > 0 && byte.is_ascii_digit())
            })
    }) {
        return Err(invalid("stylePlaceholder must be a binding identifier"));
    }
    let masked = crate::code_escape::mask_code_sample_elements(html);
    let mut emitter = DefaultEmitter::<usize>::new_with_span();
    emitter.naively_switch_states(true);
    let mut publishers = Vec::new();
    let mut outer_end = None;
    let mut active = false;
    let mut depth = 0usize;
    let mut roots = Vec::new();
    let mut raw = false;
    let mut placeholders = Vec::new();
    for token in Tokenizer::new_with_emitter(masked.as_str(), emitter) {
        let token = token.expect("in-memory HTML tokenization is infallible");
        match token {
            Token::StartTag(tag) => {
                if tag.name.as_ref() == b"f-template" {
                    active = true;
                    publishers.push(tag.clone());
                }
                if active && tag.name.as_ref() == b"template" {
                    if depth == 0 {
                        roots.push(tag.span.end);
                    }
                    depth += 1;
                }
                raw = [
                    b"script".as_slice(),
                    b"style",
                    b"textarea",
                    b"title",
                    b"xmp",
                    b"iframe",
                    b"noembed",
                    b"noframes",
                    b"plaintext",
                ]
                .contains(&tag.name.as_ref());
            }
            Token::EndTag(tag) => {
                raw = false;
                if active && tag.name.as_ref() == b"template" && depth > 0 {
                    depth -= 1;
                }
                if active && tag.name.as_ref() == b"f-template" {
                    active = false;
                    outer_end = Some((tag.span.start, tag.span.end));
                }
            }
            Token::String(text) if active && depth > 0 && !raw => {
                if let Some(name) = style_placeholder {
                    let authored = &masked[text.span.start..text.span.end];
                    let trimmed = authored.trim();
                    if trimmed
                        .strip_prefix("{{")
                        .and_then(|value| value.strip_suffix("}}"))
                        .is_some_and(|value| value.trim() == name)
                    {
                        let start = text.span.start + authored.len() - authored.trim_start().len();
                        placeholders.push(start..start + trimmed.len());
                    }
                }
            }
            _ => {}
        }
    }
    let publisher = match publishers.as_slice() {
        [] => return Err(RenderError::MissingFTemplate),
        [publisher] => publisher,
        [_, second, ..] => {
            return Err(RenderError::MultipleFTemplates {
                count: publishers.len(),
            }
            .at(html, second.span.start))
        }
    };
    let name = publisher
        .attributes
        .get(b"name".as_slice())
        .and_then(|value| std::str::from_utf8(value).ok());
    if name != Some(expected) {
        return Err(invalid(format!(
            "Component '{tag_name}' must contain exactly one <f-template name=\"{expected}\"> publisher; found {}",
            name.unwrap_or("(unnamed)")
        )).at(html, publisher.span.start));
    }
    let (closing, end) = outer_end.ok_or_else(|| RenderError::UnclosedDirective {
        tag: "f-template".into(),
        context: crate::error::template_context(html, publisher.span.start),
    })?;
    let root = roots.first().copied().unwrap_or(publisher.span.end);
    let mut edits = Vec::new();
    if source_tag_name.is_some() {
        let attribute =
            parse_element_attribute_parts(&html[publisher.span.start..publisher.span.end])
                .into_iter()
                .find(|attribute| attribute.name.eq_ignore_ascii_case("name"))
                .ok_or_else(|| invalid("publisher requires a name attribute"))?;
        let start = publisher.span.start + attribute.value_start;
        edits.push((
            start..start + attribute.value.unwrap_or_default().len(),
            tag_name.to_string(),
        ));
    }
    if style_placeholder.is_some() {
        if placeholders.len() != 1 {
            return Err(invalid(format!(
                "stylePlaceholder requires exactly one standalone text binding, found {}",
                placeholders.len()
            ))
            .at(html, root));
        }
        edits.push((placeholders.remove(0), String::new()));
    }
    edits.sort_by_key(|(range, _)| range.start);
    let mut output = html[publisher.span.start..end].to_string();
    for (range, text) in edits.iter().rev() {
        output.replace_range(
            range.start - publisher.span.start..range.end - publisher.span.start,
            text,
        );
    }
    let body_start = crate::attribute::find_tag_end(&output, 0)
        .expect("the selected publisher has a complete opening tag");
    let body_end = output.len() - (end - closing);
    let (content, _) = crate::locator::extract_template_content(&output[body_start..body_end]);
    let content_start = body_start + content.start;
    Ok(PreparedTemplateInput {
        original: html.to_string(),
        content_offset: output[..content_start].encode_utf16().count(),
        html: output,
        source_offset: html[..publisher.span.start].encode_utf16().count(),
        edits: edits
            .into_iter()
            .map(|(range, text)| {
                let mut locations = crate::binding_metadata::SourceLocations::new(html);
                let span = SourceSpan {
                    start: locations.position(range.start),
                    end: locations.position(range.end),
                };
                TemplateInputEdit {
                    start: span.start.offset,
                    end: span.end.offset,
                    text,
                }
            })
            .collect(),
    })
}
