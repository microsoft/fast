use cssparser::{BasicParseErrorKind, ParseError, ParseErrorKind, Parser, Token};
use serde::Serialize;
use std::fmt;

/// A half-open UTF-16 range in the supplied stylesheet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CssSpan {
    pub start: usize,
    pub end: usize,
}

/// The CSS construct that owns a resource reference.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum CssReferenceKind {
    Url,
    Import,
    Font,
    ImageSet,
    CustomProperty,
}

/// Syntax to retain when replacing a complete reference.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CssReferenceSyntax {
    Url,
    String,
}

/// A decoded URL and its complete authored token range.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CssReference {
    pub url: String,
    pub kind: CssReferenceKind,
    pub syntax: CssReferenceSyntax,
    pub span: CssSpan,
    pub line: usize,
    pub column: usize,
}

/// A stylesheet import, with its conditions kept separate from its URL.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CssImport {
    pub span: CssSpan,
    pub reference: CssReference,
    /// An empty name represents an anonymous layer.
    pub layer: Option<String>,
    pub supports: Option<String>,
    pub media: String,
    pub valid_position: bool,
}

/// Filesystem-independent information for a stylesheet integration.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CssAnalysis {
    pub references: Vec<CssReference>,
    pub imports: Vec<CssImport>,
    pub namespaces: Vec<CssSpan>,
    pub charsets: Vec<CssSpan>,
}

/// A CSS analysis failure in the original stylesheet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CssError {
    pub message: String,
    pub line: usize,
    pub column: usize,
}

impl fmt::Display for CssError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            formatter,
            "{} ({}:{})",
            self.message, self.line, self.column
        )
    }
}

impl std::error::Error for CssError {}

#[derive(Debug)]
enum Kind {
    Ident(String),
    At(String),
    String(String),
    Url(String),
    Function(String),
    Curly,
    Group,
    Colon,
    Semicolon,
    Comma,
    Dot,
    Trivia,
    Other,
}

#[derive(Debug)]
struct Node {
    kind: Kind,
    start: usize,
    end: usize,
    content_start: usize,
    children: Vec<Node>,
}

fn location(source: &str, offset: usize) -> (usize, usize) {
    let prefix = &source[..offset];
    let mut line = 1;
    let mut column = 1;
    let mut carriage_return = false;
    for character in prefix.chars() {
        match character {
            '\r' => {
                line += 1;
                column = 1;
                carriage_return = true;
            }
            '\n' => {
                if !carriage_return {
                    line += 1;
                }
                column = 1;
                carriage_return = false;
            }
            '\u{c}' => {
                line += 1;
                column = 1;
                carriage_return = false;
            }
            _ => {
                column += character.len_utf16();
                carriage_return = false;
            }
        }
    }
    (line, column)
}

fn error(source: &str, offset: usize, message: impl Into<String>) -> CssError {
    let (line, column) = location(source, offset);
    CssError {
        message: message.into(),
        line,
        column,
    }
}

fn span(source: &str, start: usize, end: usize) -> CssSpan {
    CssSpan {
        start: source[..start].encode_utf16().count(),
        end: source[..end].encode_utf16().count(),
    }
}

fn tokenize(parser: &mut Parser<'_>, source: &str, depth: usize) -> Result<Vec<Node>, CssError> {
    if depth > 128 {
        return Err(error(
            source,
            parser.position().byte_index(),
            "CSS nesting exceeds 128",
        ));
    }
    let mut nodes = Vec::new();
    loop {
        let start = parser.position().byte_index();
        let token = match parser.next_including_whitespace_and_comments() {
            Ok(token) => token.clone(),
            Err(failure) if matches!(failure.kind, BasicParseErrorKind::EndOfInput) => break,
            Err(_) => return Err(error(source, start, "Invalid CSS token")),
        };
        let closing = match token {
            Token::Function(_) | Token::ParenthesisBlock => Some(b')'),
            Token::CurlyBracketBlock => Some(b'}'),
            Token::SquareBracketBlock => Some(b']'),
            _ => None,
        };
        let kind = match token {
            Token::Ident(value) => Kind::Ident(value.to_string()),
            Token::AtKeyword(value) => Kind::At(value.to_ascii_lowercase()),
            Token::QuotedString(value) => Kind::String(value.to_string()),
            Token::UnquotedUrl(value) => Kind::Url(value.to_string()),
            Token::Function(value) => Kind::Function(value.to_ascii_lowercase()),
            Token::CurlyBracketBlock => Kind::Curly,
            Token::ParenthesisBlock | Token::SquareBracketBlock => Kind::Group,
            Token::Colon => Kind::Colon,
            Token::Semicolon => Kind::Semicolon,
            Token::Comma => Kind::Comma,
            Token::Delim('.') => Kind::Dot,
            Token::WhiteSpace(_) | Token::Comment(_) | Token::CDO | Token::CDC => Kind::Trivia,
            Token::BadString(_)
            | Token::BadUrl(_)
            | Token::CloseParenthesis
            | Token::CloseSquareBracket
            | Token::CloseCurlyBracket => {
                return Err(error(
                    source,
                    start,
                    "Invalid CSS string, URL, or closing delimiter",
                ));
            }
            _ => Kind::Other,
        };
        let content_start = parser.position().byte_index();
        let children = if closing.is_some() {
            parser
                .parse_nested_block(|nested| {
                    tokenize(nested, source, depth + 1).map_err(ParseError::custom)
                })
                .map_err(|failure| match failure.kind {
                    ParseErrorKind::Custom(failure) => failure,
                    ParseErrorKind::Basic(_) => error(source, start, "Invalid CSS block"),
                })?
        } else {
            Vec::new()
        };
        let end = parser.position().byte_index();
        if closing
            .is_some_and(|closing| source.as_bytes().get(end.wrapping_sub(1)) != Some(&closing))
        {
            return Err(error(source, start, "Unclosed CSS block"));
        }
        nodes.push(Node {
            kind,
            start,
            end,
            content_start,
            children,
        });
    }
    Ok(nodes)
}

fn significant(nodes: &[Node]) -> Vec<&Node> {
    nodes
        .iter()
        .filter(|node| !matches!(node.kind, Kind::Trivia))
        .collect()
}

fn reference(
    source: &str,
    node: &Node,
    kind: CssReferenceKind,
    string: bool,
) -> Option<CssReference> {
    let (url, syntax) = match &node.kind {
        Kind::Url(url) => (url.clone(), CssReferenceSyntax::Url),
        Kind::String(url) if string => (url.clone(), CssReferenceSyntax::String),
        Kind::Function(name) if name == "url" => {
            let children = significant(&node.children);
            match children.as_slice() {
                [Node {
                    kind: Kind::String(url),
                    ..
                }] => (url.clone(), CssReferenceSyntax::Url),
                _ => return None,
            }
        }
        _ => return None,
    };
    let (line, column) = location(source, node.start);
    Some(CssReference {
        url,
        kind,
        syntax,
        span: span(source, node.start, node.end),
        line,
        column,
    })
}

fn values(
    source: &str,
    nodes: &[Node],
    kind: CssReferenceKind,
    image_candidates: bool,
    output: &mut CssAnalysis,
) {
    let mut candidate = true;
    for node in nodes {
        if matches!(node.kind, Kind::Trivia) {
            continue;
        }
        if let Some(value) = reference(source, node, kind, image_candidates && candidate) {
            output.references.push(value);
        } else {
            let image_set = matches!(&node.kind, Kind::Function(name) if name == "image-set" || name == "-webkit-image-set");
            let child_kind = if image_set && kind != CssReferenceKind::CustomProperty {
                CssReferenceKind::ImageSet
            } else {
                kind
            };
            values(source, &node.children, child_kind, image_set, output);
        }
        candidate = matches!(node.kind, Kind::Comma);
    }
}

fn import(source: &str, head: &[Node], end: usize, valid: bool) -> Result<CssImport, CssError> {
    let nodes = significant(head);
    let Some(url_node) = nodes.get(1) else {
        return Err(error(source, nodes[0].start, "Expected an @import URL"));
    };
    let reference = reference(source, url_node, CssReferenceKind::Import, true)
        .ok_or_else(|| error(source, url_node.start, "Expected an @import URL or string"))?;
    let mut index = 2;
    let mut layer = None;
    if let Some(node) = nodes.get(index) {
        match &node.kind {
            Kind::Ident(name) if name.eq_ignore_ascii_case("layer") => {
                layer = Some(String::new());
                index += 1;
            }
            Kind::Function(name) if name == "layer" => {
                let names = significant(&node.children);
                if names.is_empty()
                    || names.iter().enumerate().any(|(index, node)| {
                        if index % 2 == 0 {
                            !matches!(node.kind, Kind::Ident(_))
                        } else {
                            !matches!(node.kind, Kind::Dot)
                        }
                    })
                    || names.len() % 2 == 0
                {
                    return Err(error(
                        source,
                        node.start,
                        "Expected a dotted @import layer name",
                    ));
                }
                layer = Some(source[node.content_start..node.end - 1].trim().to_string());
                index += 1;
            }
            _ => {}
        }
    }
    let mut supports = None;
    if let Some(node) = nodes.get(index) {
        if matches!(&node.kind, Kind::Function(name) if name == "supports") {
            let children = significant(&node.children);
            if children.is_empty() {
                return Err(error(
                    source,
                    node.start,
                    "Expected an @import supports condition",
                ));
            }
            let condition = source[node.content_start..node.end - 1].trim();
            supports = Some(
                if matches!(
                    children.first().map(|node| &node.kind),
                    Some(Kind::Ident(_))
                ) && matches!(children.get(1).map(|node| &node.kind), Some(Kind::Colon))
                {
                    format!("({condition})")
                } else {
                    condition.to_string()
                },
            );
            index += 1;
        }
    }
    let media = nodes
        .get(index)
        .map(|node| {
            source[node.start..head.last().unwrap().end]
                .trim()
                .to_string()
        })
        .unwrap_or_default();
    Ok(CssImport {
        span: span(source, nodes[0].start, end),
        reference,
        layer,
        supports,
        media,
        valid_position: valid,
    })
}

fn rules(
    source: &str,
    nodes: &[Node],
    root: bool,
    font: bool,
    output: &mut CssAnalysis,
) -> Result<(), CssError> {
    let mut index = 0;
    let mut imports_allowed = true;
    while index < nodes.len() {
        if matches!(nodes[index].kind, Kind::Trivia | Kind::Semicolon) {
            index += 1;
            continue;
        }
        let start = index;
        let mut end = index;
        while end < nodes.len() && !matches!(nodes[end].kind, Kind::Curly | Kind::Semicolon) {
            end += 1;
        }
        let mut head = significant(&nodes[start..end]);
        let custom = !root
            && matches!(head.first().map(|node| &node.kind), Some(Kind::Ident(name)) if name.starts_with("--"))
            && matches!(head.get(1).map(|node| &node.kind), Some(Kind::Colon));
        if custom {
            while end < nodes.len() && !matches!(nodes[end].kind, Kind::Semicolon) {
                end += 1;
            }
            head = significant(&nodes[start..end]);
        }
        let block = nodes
            .get(end)
            .filter(|node| matches!(node.kind, Kind::Curly));
        let finish = nodes
            .get(end)
            .map(|node| node.end)
            .unwrap_or_else(|| nodes.last().unwrap().end);
        match &nodes[start].kind {
            Kind::At(name) => {
                if name == "import" {
                    let value = import(
                        source,
                        &nodes[start..end],
                        finish,
                        root && imports_allowed && block.is_none(),
                    )?;
                    output.references.push(value.reference.clone());
                    output.imports.push(value);
                } else if name == "namespace" {
                    output
                        .namespaces
                        .push(span(source, nodes[start].start, finish));
                } else if name == "charset" {
                    output
                        .charsets
                        .push(span(source, nodes[start].start, finish));
                }
                if let Some(block) = block {
                    rules(source, &block.children, false, name == "font-face", output)?;
                }
                if name != "import" && name != "charset" && !(name == "layer" && block.is_none()) {
                    imports_allowed = false;
                }
            }
            _ if !root
                && block.is_none()
                && head.len() >= 2
                && matches!(head[0].kind, Kind::Ident(_))
                && matches!(head[1].kind, Kind::Colon) =>
            {
                let property = match &head[0].kind {
                    Kind::Ident(name) => name,
                    _ => unreachable!(),
                };
                let kind = if custom {
                    CssReferenceKind::CustomProperty
                } else if font && property.eq_ignore_ascii_case("src") {
                    CssReferenceKind::Font
                } else {
                    CssReferenceKind::Url
                };
                values(source, &nodes[start..end], kind, false, output);
            }
            _ => {
                if let Some(block) = block {
                    rules(source, &block.children, false, false, output)?;
                }
                imports_allowed = false;
            }
        }
        index = end + 1;
    }
    Ok(())
}

/// Analyze CSS resource syntax without opening files or modifying source text.
///
/// Ranges and locations use UTF-16 coordinates for JavaScript integrations.
/// Selectors and at-rule preludes are not treated as fetching declarations.
pub fn analyze_stylesheet(source: &str) -> Result<CssAnalysis, CssError> {
    let mut parser = Parser::new(source);
    let nodes = tokenize(&mut parser, source, 0)?;
    let mut output = CssAnalysis::default();
    rules(source, &nodes, true, false, &mut output)?;
    output
        .references
        .sort_by_key(|reference| reference.span.start);
    Ok(output)
}
