use crate::{
    analyze_stylesheet, CssAnalysis, CssImport, CssReference, CssReferenceKind, CssReferenceSyntax,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fmt;

/// A processing diagnostic in an original stylesheet.
#[derive(Debug, Clone, Serialize)]
pub struct CssDiagnostic {
    pub code: &'static str,
    pub message: String,
    pub filename: String,
    pub line: usize,
    pub column: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(rename = "importChain", skip_serializing_if = "Vec::is_empty")]
    pub import_chain: Vec<String>,
}

impl fmt::Display for CssDiagnostic {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            formatter,
            "{}:{}:{}: {}",
            self.filename, self.line, self.column, self.message
        )
    }
}

impl std::error::Error for CssDiagnostic {}

/// One host operation, or the completed transformation.
#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum CssProcessingStep {
    Resolve {
        filename: String,
        reference: CssReference,
    },
    ReadAsset {
        filename: String,
        reference: CssReference,
        id: String,
        #[serde(rename = "importChain")]
        import_chain: Vec<String>,
    },
    ReadStylesheet {
        id: String,
        #[serde(rename = "importChain")]
        import_chain: Vec<String>,
    },
    Complete {
        css: String,
        warnings: Vec<CssDiagnostic>,
    },
}

/// Host-provided file identity or payload. Base64 encoding is transport only;
/// MIME selection, data-URI construction, and CSS escaping belong to Rust.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case", deny_unknown_fields)]
pub enum CssResourceResponse {
    Missing,
    InvalidUrl,
    Resolved { id: String, extension: String },
    Content { content: String },
}

struct Edit {
    start: usize,
    end: usize,
    text: String,
}

struct Frame {
    filename: String,
    source: String,
    analysis: CssAnalysis,
    next_reference: usize,
    edits: Vec<Edit>,
    replaced: HashSet<usize>,
    selected_imports: HashMap<usize, String>,
    imports_started: bool,
    next_import: usize,
    retained_imports: Vec<CssImport>,
    expanded: bool,
    owner: Option<CssImport>,
}

impl Frame {
    fn new(
        filename: String,
        source: String,
        owner: Option<CssImport>,
    ) -> Result<Self, CssDiagnostic> {
        let analysis = analyze_stylesheet(&source).map_err(|error| {
            let mut result = diagnostic(&filename, None, "invalid-css", error.to_string());
            result.line = error.line;
            result.column = error.column;
            result
        })?;
        Ok(Self {
            filename,
            source,
            analysis,
            owner,
            next_reference: 0,
            edits: Vec::new(),
            replaced: HashSet::new(),
            selected_imports: HashMap::new(),
            imports_started: false,
            next_import: 0,
            retained_imports: Vec::new(),
            expanded: false,
        })
    }
}

enum Pending {
    Resolve(CssReference),
    ReadAsset {
        reference: CssReference,
        id: String,
        mime: &'static str,
    },
    ReadStylesheet {
        id: String,
        rule: CssImport,
    },
}

/// Request-local CSS processing with no filesystem, URL resolver, or runtime dependency.
/// The host fulfills each returned request and passes its response to `advance`.
pub struct CssAssetProcessor {
    frames: Vec<Frame>,
    complete: bool,
    inline_imports: bool,
    pending: Option<Pending>,
    encoded: HashMap<(String, &'static str), String>,
    warnings: Vec<CssDiagnostic>,
}

fn diagnostic(
    filename: &str,
    reference: Option<&CssReference>,
    code: &'static str,
    message: impl Into<String>,
) -> CssDiagnostic {
    CssDiagnostic {
        code,
        message: message.into(),
        filename: filename.into(),
        line: reference.map_or(1, |reference| reference.line),
        column: reference.map_or(1, |reference| reference.column),
        url: reference.map(|reference| reference.url.clone()),
        import_chain: Vec::new(),
    }
}

fn relative_url(url: &str) -> bool {
    let value =
        url.trim_matches(|ch: char| (ch.is_whitespace() && ch != '\u{85}') || ch == '\u{feff}');
    if value.is_empty() || value.starts_with(['#', '/', '\\']) {
        return false;
    }
    !value.split_once(':').is_some_and(|(scheme, _)| {
        scheme
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphabetic)
            && scheme
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"+.-".contains(&byte))
    })
}

fn image_mime(extension: &str) -> Option<&'static str> {
    Some(match extension.to_ascii_lowercase().as_str() {
        ".svg" => "image/svg+xml",
        ".png" => "image/png",
        ".apng" => "image/apng",
        ".jpg" | ".jpeg" => "image/jpeg",
        ".gif" => "image/gif",
        ".webp" => "image/webp",
        ".avif" => "image/avif",
        ".bmp" => "image/bmp",
        ".ico" | ".cur" => "image/x-icon",
        _ => return None,
    })
}

fn font_mime(extension: &str) -> Option<&'static str> {
    Some(match extension.to_ascii_lowercase().as_str() {
        ".woff2" => "font/woff2",
        ".woff" => "font/woff",
        ".ttf" => "font/ttf",
        ".otf" => "font/otf",
        ".ttc" => "font/collection",
        ".eot" => "application/vnd.ms-fontobject",
        _ => return None,
    })
}

fn base64_payload(value: &str) -> bool {
    let payload = value.trim_end_matches('=');
    value.len() % 4 == 0
        && value.len() - payload.len() <= 2
        && payload
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"+/".contains(&byte))
}

fn byte_offset(source: &str, offset: usize) -> usize {
    let mut units = 0;
    for (byte, ch) in source.char_indices() {
        if units == offset {
            return byte;
        }
        units += ch.len_utf16();
    }
    assert_eq!(
        units, offset,
        "analyzed CSS spans must be UTF-16 boundaries"
    );
    source.len()
}

fn apply_edits(source: &str, mut edits: Vec<Edit>) -> String {
    edits.sort_by_key(|edit| std::cmp::Reverse(edit.start));
    let mut output = source.to_string();
    for edit in edits {
        output.replace_range(
            byte_offset(source, edit.start)..byte_offset(source, edit.end),
            &edit.text,
        );
    }
    output
}

impl CssAssetProcessor {
    /// Begin processing a loaded stylesheet identified by its canonical host identity.
    pub fn new(filename: String, source: String) -> Result<Self, CssDiagnostic> {
        Self::with_imports(filename, source, false)
    }

    /// Begin processing with explicit import flattening. Canonical identities
    /// supplied by the host define cycles, not authored path spellings.
    pub fn with_imports(
        filename: String,
        source: String,
        inline_imports: bool,
    ) -> Result<Self, CssDiagnostic> {
        Ok(Self {
            frames: vec![Frame::new(filename, source, None)?],
            complete: false,
            inline_imports,
            pending: None,
            encoded: HashMap::new(),
            warnings: Vec::new(),
        })
    }

    /// Relative references for host filesystem-error attribution, without reparsing CSS.
    pub fn references(&self) -> Vec<&CssReference> {
        self.frames.first().map_or_else(Vec::new, |frame| {
            frame
                .analysis
                .references
                .iter()
                .filter(|reference| relative_url(&reference.url))
                .collect()
        })
    }

    fn frame(&self) -> &Frame {
        self.frames
            .last()
            .expect("an active stylesheet is required")
    }

    fn warning(
        &self,
        reference: &CssReference,
        code: &'static str,
        message: impl Into<String>,
    ) -> CssDiagnostic {
        let mut result = diagnostic(&self.frame().filename, Some(reference), code, message);
        result.import_chain = self.chain();
        result
    }

    fn chain(&self) -> Vec<String> {
        self.frames
            .iter()
            .map(|frame| frame.filename.clone())
            .collect()
    }

    fn problem(
        &self,
        reference: Option<&CssReference>,
        code: &'static str,
        message: impl Into<String>,
    ) -> CssDiagnostic {
        diagnostic(&self.frame().filename, reference, code, message)
    }

    fn replace(&mut self, reference: &CssReference, value: &str) {
        let text = match reference.syntax {
            CssReferenceSyntax::String => serde_json::to_string(value).expect("strings serialize"),
            CssReferenceSyntax::Url => format!("url(\"{value}\")"),
        };
        let frame = self.frames.last_mut().unwrap();
        frame.replaced.insert(reference.span.start);
        frame.edits.push(Edit {
            start: reference.span.start,
            end: reference.span.end,
            text,
        });
    }

    fn respond(
        &mut self,
        pending: Pending,
        response: CssResourceResponse,
    ) -> Result<Option<CssProcessingStep>, CssDiagnostic> {
        match (pending, response) {
            (Pending::Resolve(_), CssResourceResponse::Missing) => {}
            (Pending::Resolve(reference), CssResourceResponse::InvalidUrl) => {
                self.warnings.push(self.warning(
                    &reference,
                    "invalid-asset-url",
                    format!("Preserved unsupported URL \"{}\".", reference.url),
                ));
            }
            (Pending::Resolve(reference), CssResourceResponse::Resolved { id, extension }) => {
                if reference.kind == CssReferenceKind::CustomProperty {
                    return Ok(None);
                }
                if reference.url.contains(['?', '#']) {
                    self.warnings.push(self.warning(&reference, "asset-url-suffix", format!("Preserved \"{}\"; query/fragment semantics are not changed by data-URI substitution.", reference.url)));
                    return Ok(None);
                }
                if reference.kind == CssReferenceKind::Import {
                    self.frames
                        .last_mut()
                        .unwrap()
                        .selected_imports
                        .insert(reference.span.start, id);
                    return Ok(None);
                }
                let mime = if reference.kind == CssReferenceKind::Font {
                    font_mime(&extension)
                } else {
                    image_mime(&extension)
                };
                let Some(mime) = mime else {
                    self.warnings.push(self.warning(
                        &reference,
                        "unsupported-asset-type",
                        format!("Preserved unsupported asset \"{}\".", reference.url),
                    ));
                    return Ok(None);
                };
                if let Some(value) = self.encoded.get(&(id.clone(), mime)).cloned() {
                    self.replace(&reference, &value);
                } else {
                    let step = CssProcessingStep::ReadAsset {
                        filename: self.frame().filename.clone(),
                        reference: reference.clone(),
                        id: id.clone(),
                        import_chain: self.chain(),
                    };
                    self.pending = Some(Pending::ReadAsset {
                        reference,
                        id,
                        mime,
                    });
                    return Ok(Some(step));
                }
            }
            (
                Pending::ReadAsset {
                    reference,
                    id,
                    mime,
                },
                CssResourceResponse::Content { content },
            ) if base64_payload(&content) => {
                let value = format!("data:{mime};base64,{content}");
                self.replace(&reference, &value);
                self.encoded.insert((id, mime), value);
            }
            (Pending::ReadStylesheet { id, rule }, CssResourceResponse::Content { content }) => {
                let mut chain = self.chain();
                chain.push(id.clone());
                if self.frames.iter().any(|frame| frame.filename == id) || self.frames.len() >= 128
                {
                    let mut failure = diagnostic(
                        &id,
                        None,
                        "css-import-cycle",
                        format!(
                            "Cyclic or excessively deep CSS import: {}",
                            chain.join(" -> ")
                        ),
                    );
                    failure.import_chain = chain;
                    return Err(failure);
                }
                let frame = Frame::new(id, content, Some(rule)).map_err(|mut failure| {
                    failure.import_chain = chain;
                    failure
                })?;
                self.frames.push(frame);
            }
            _ => {
                return Err(diagnostic(
                    &self.frame().filename,
                    None,
                    "invalid-css-response",
                    "Unexpected CSS resource response.",
                ))
            }
        }
        Ok(None)
    }

    /// Advance until host I/O is required or CSS is complete. Supply exactly one
    /// matching response per request; the initial call must have no response.
    pub fn advance(
        &mut self,
        response: Option<CssResourceResponse>,
    ) -> Result<CssProcessingStep, CssDiagnostic> {
        self.advance_inner(response).map_err(|mut failure| {
            if failure.import_chain.is_empty() && self.frames.len() > 1 {
                failure.import_chain = self.chain();
            }
            self.complete = true;
            failure
        })
    }

    fn advance_inner(
        &mut self,
        response: Option<CssResourceResponse>,
    ) -> Result<CssProcessingStep, CssDiagnostic> {
        if self.complete {
            return Err(diagnostic(
                "",
                None,
                "invalid-css-response",
                "CSS processing is already complete.",
            ));
        }
        match (self.pending.take(), response) {
            (Some(pending), Some(response)) => {
                if let Some(step) = self.respond(pending, response)? {
                    return Ok(step);
                }
            }
            (None, None) => {}
            _ => {
                return Err(diagnostic(
                    &self.frame().filename,
                    None,
                    "invalid-css-response",
                    "A CSS request requires exactly one matching response.",
                ))
            }
        }
        loop {
            let frame = self.frames.last_mut().unwrap();
            let Some(reference) = frame.analysis.references.get(frame.next_reference).cloned()
            else {
                if self.inline_imports {
                    if !frame.imports_started {
                        frame.imports_started = true;
                        if frame.owner.is_some() && !frame.analysis.namespaces.is_empty() {
                            return Err(self.problem(
                                None,
                                "css-import-namespace",
                                "Cannot flatten a stylesheet containing @namespace.",
                            ));
                        }
                        for charset in &frame.analysis.charsets {
                            if !frame.source[byte_offset(&frame.source, charset.start)
                                ..byte_offset(&frame.source, charset.end)]
                                .eq_ignore_ascii_case("@charset \"utf-8\";")
                            {
                                return Err(self.problem(None, "css-import-encoding", "Import processing supports UTF-8 CSS and @charset \"UTF-8\"; only."));
                            }
                            if frame.owner.is_some() {
                                frame.edits.push(Edit {
                                    start: charset.start,
                                    end: charset.end,
                                    text: String::new(),
                                });
                            }
                        }
                    }
                    if let Some(rule) = frame.analysis.imports.get(frame.next_import).cloned() {
                        frame.next_import += 1;
                        if !rule.valid_position {
                            return Err(self.problem(
                                Some(&rule.reference),
                                "css-import-position",
                                "Cannot flatten an @import outside the stylesheet import prelude.",
                            ));
                        }
                        let Some(id) = frame
                            .selected_imports
                            .get(&rule.reference.span.start)
                            .cloned()
                        else {
                            if frame.expanded {
                                return Err(self.problem(Some(&rule.reference), "css-import-order", "A retained @import would follow flattened rules. Declare its file or keep import flattening disabled."));
                            }
                            frame.retained_imports.push(rule);
                            continue;
                        };
                        if !frame.analysis.namespaces.is_empty() {
                            return Err(self.problem(
                                Some(&rule.reference),
                                "css-import-namespace",
                                "Cannot flatten imports into a stylesheet containing @namespace.",
                            ));
                        }
                        let mut import_chain = self.chain();
                        import_chain.push(id.clone());
                        self.pending = Some(Pending::ReadStylesheet {
                            id: id.clone(),
                            rule,
                        });
                        return Ok(CssProcessingStep::ReadStylesheet { id, import_chain });
                    }
                }
                if self.frames.len() > 1 {
                    if let Some(rule) = self.frame().retained_imports.first() {
                        return Err(self.problem(Some(&rule.reference), "css-import-retained", "Cannot flatten a stylesheet retaining @import rules. Declare nested files or keep import flattening disabled."));
                    }
                    if let Some(reference) =
                        self.frame().analysis.references.iter().find(|reference| {
                            reference.kind != CssReferenceKind::Import
                                && relative_url(&reference.url)
                                && !self.frame().replaced.contains(&reference.span.start)
                        })
                    {
                        return Err(self.problem(Some(reference), "css-import-url-base", "Cannot preserve an imported relative URL base. Declare the asset or keep import flattening disabled."));
                    }
                }
                let frame = self.frames.last_mut().unwrap();
                let mut css = apply_edits(&frame.source, std::mem::take(&mut frame.edits));
                if self.frames.len() == 1 {
                    self.complete = true;
                    return Ok(CssProcessingStep::Complete {
                        css,
                        warnings: std::mem::take(&mut self.warnings),
                    });
                }
                let rule = self.frames.pop().unwrap().owner.unwrap();
                if !rule.media.is_empty() {
                    css = format!("@media {} {{\n{css}\n}}", rule.media);
                }
                if let Some(supports) = rule.supports {
                    css = format!("@supports {supports} {{\n{css}\n}}");
                }
                // Layer creation must remain unconditional, outside supports/media.
                if let Some(layer) = rule.layer {
                    css = format!(
                        "@layer{} {{\n{css}\n}}",
                        if layer.is_empty() {
                            layer
                        } else {
                            format!(" {layer}")
                        }
                    );
                }
                let parent = self.frames.last_mut().unwrap();
                parent.edits.push(Edit {
                    start: rule.span.start,
                    end: rule.span.end,
                    text: css,
                });
                parent.expanded = true;
                continue;
            };
            frame.next_reference += 1;
            if !matches!(
                reference.kind,
                CssReferenceKind::Url
                    | CssReferenceKind::ImageSet
                    | CssReferenceKind::Font
                    | CssReferenceKind::CustomProperty
            ) && !(self.inline_imports && reference.kind == CssReferenceKind::Import)
                || !relative_url(&reference.url)
            {
                continue;
            }
            if reference.kind == CssReferenceKind::CustomProperty {
                self.warnings.push(self.warning(&reference, "custom-property-url", format!("Preserved custom-property URL \"{}\"; its base can depend on the consuming stylesheet.", reference.url)));
            }
            let step = CssProcessingStep::Resolve {
                filename: self.frame().filename.clone(),
                reference: reference.clone(),
            };
            self.pending = Some(Pending::Resolve(reference));
            return Ok(step);
        }
    }
}
