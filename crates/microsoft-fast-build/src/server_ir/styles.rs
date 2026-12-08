//! Style-only attribute lowering, independent of component and DSD resolution.

use super::{append, attribute, literal, resolved_tag, tag_ending};
use crate::attribute::{find_tag_end, parse_element_attribute_parts, read_tag_name};
use crate::plan::Tag;
use serde_json::{json, Value};
use std::ops::Range;

pub(super) struct Context<'a> {
    source: &'a str,
    enabled: bool,
    inert: Vec<Range<usize>>,
}

impl<'a> Context<'a> {
    pub(super) fn new(source: &'a str, enabled: bool) -> Self {
        Self {
            source,
            enabled,
            inert: inert_ranges(source),
        }
    }

    pub(super) fn enabled_at(&self, at: usize) -> bool {
        self.enabled && !self.inert.iter().any(|range| range.contains(&at))
    }

    pub(super) fn lower_tag(&self, tag: &Tag) -> Option<Value> {
        let raw = &self.source[tag.range.clone()];
        if !self.enabled_at(tag.range.start) || !needs_nonce(raw) {
            return None;
        }
        let ending = tag_ending(raw);
        let plain = if tag.double_bindings == 0 {
            literal_tag(raw)
        } else {
            let mut parts = nonce_tag(raw, false);
            append(&mut parts, literal(ending));
            parts
        };
        let hydrated = if tag.total_bindings == 0 {
            literal_tag(&tag.stripped)
        } else {
            nonce_tag(raw, true)
        };
        Some(json!({
            "plain": plain, "hydrated": hydrated,
            "count": tag.total_bindings, "ending": ending,
        }))
    }
}

fn needs_nonce(raw: &str) -> bool {
    read_tag_name(raw, 0).is_some_and(|name| name.eq_ignore_ascii_case("style"))
        && !parse_element_attribute_parts(raw).iter().any(|attr| {
            attr.name.eq_ignore_ascii_case("nonce")
                && attribute(&attr.name, attr.value.as_deref(), &attr.raw, 0)[0] == "literal"
        })
}

fn nonce_tag(raw: &str, strip: bool) -> Vec<Value> {
    let mut parts = resolved_tag(raw, strip);
    for recipe in &mut parts {
        let authored_nonce = match recipe[0].as_str() {
            Some("attribute" | "quoted") => recipe[1]
                .as_str()
                .is_some_and(|name| name.eq_ignore_ascii_case("nonce")),
            Some("conditional") => recipe[2]
                .as_str()
                .is_some_and(|html| html.eq_ignore_ascii_case(" nonce")),
            _ => false,
        };
        if authored_nonce {
            *recipe = json!(["style-nonce", recipe.take()]);
        }
    }
    parts.push(json!(["style-nonce"]));
    parts
}

fn literal_tag(raw: &str) -> Vec<Value> {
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

// Keep style detection out of literal contexts without changing the shared scanner.
fn inert_ranges(source: &str) -> Vec<Range<usize>> {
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
        let Some(end) = find_tag_end(source, at) else {
            break;
        };
        let name = read_tag_name(source, at).unwrap_or_default();
        if code_mask.as_bytes()[at] == b' ' {
            ranges.push(at..end);
        }
        pos = end;
        if source.as_bytes().get(at + 1) != Some(&b'/') && name.eq_ignore_ascii_case("plaintext") {
            ranges.push(end..source.len());
            break;
        }
        if source.as_bytes().get(at + 1) != Some(&b'/')
            && [
                "script", "style", "textarea", "title", "iframe", "xmp", "noembed", "noframes",
            ]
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
                    pos = find_tag_end(source, close).unwrap_or(source.len());
                    break;
                }
                close = start;
            }
            ranges.push(end..pos);
        }
    }
    ranges
}
