use crate::error::{template_context, ConvertError};
use crate::TypeContract;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RepeatScope<'a> {
    pub(crate) alias: String,
    pub(crate) item: Option<&'a TypeContract>,
}

#[derive(Debug, Clone, Default)]
pub(crate) struct BindingContext<'a> {
    pub(crate) root: Option<&'a TypeContract>,
    pub(crate) repeats: Vec<RepeatScope<'a>>,
}

impl<'a> BindingContext<'a> {
    pub(crate) fn value_type(&self, path: &str) -> Option<&'a TypeContract> {
        let (mut value, tail) = if path == "$c" || path.starts_with("$c.") {
            let (_, tail, value) = self.context_source(path)?;
            (value?, tail)
        } else {
            let (head, tail) = path.split_once('.').unwrap_or((path, ""));
            if let Some(current) = self.repeats.last().filter(|scope| scope.alias == head) {
                (current.item?, tail)
            } else {
                (self.root?, path)
            }
        };
        if !tail.is_empty() {
            for name in tail.split('.') {
                value = value.property(name)?;
            }
        }
        Some(value)
    }

    fn context_source<'s>(
        &self,
        path: &'s str,
    ) -> Option<(&'s str, &'s str, Option<&'a TypeContract>)> {
        let mut tail = path.strip_prefix("$c.")?;
        let mut depth = 1;
        while let Some(next) = tail.strip_prefix("parentContext.") {
            depth += 1;
            tail = next;
        }
        tail = if tail == "parent" {
            ""
        } else {
            tail.strip_prefix("parent.")?
        };
        let owner = self.repeats.len().checked_sub(depth)?;
        let value = if owner == 0 {
            self.root
        } else {
            self.repeats[owner - 1].item
        };
        let prefix_end = path.len() - tail.len() - usize::from(!tail.is_empty());
        Some((&path[..prefix_end], tail, value))
    }
}

pub(crate) fn parse_repeat_expression(
    expr: &str,
    context: &str,
    at: usize,
) -> Result<(String, String), ConvertError> {
    let parts: Vec<&str> = expr.split_whitespace().collect();
    if parts.len() != 3 || parts[1] != "in" || !is_identifier(parts[0]) || !is_path(parts[2]) {
        return Err(ConvertError::InvalidRepeatExpression {
            expr: expr.to_string(),
            context: template_context(context, at),
        });
    }

    Ok((parts[0].to_string(), parts[2].to_string()))
}

pub(crate) fn expression_to_arrow(
    expr: &str,
    scopes: &BindingContext<'_>,
    context: &str,
    at: usize,
) -> Result<String, ConvertError> {
    let body = expression_to_js(expr, scopes, context, at)?;
    let arguments = if body == "c" || body.contains("c.") {
        "(x, c)"
    } else {
        "x"
    };
    Ok(format!("{arguments} => {body}"))
}

pub(crate) fn event_handler_to_arrow(
    value: &str,
    event_type: &str,
    scopes: &BindingContext<'_>,
    context: &str,
    at: usize,
) -> Result<(String, bool), ConvertError> {
    let expr = value.trim();
    let open = expr
        .find('(')
        .ok_or_else(|| ConvertError::UnsupportedEventHandler {
            value: value.to_string(),
            reason: "expected a handler call such as 'handleClick($e)'".to_string(),
            context: template_context(context, at),
        })?;
    if !expr.ends_with(')') {
        return Err(ConvertError::UnsupportedEventHandler {
            value: value.to_string(),
            reason: "event handler calls must end with ')'".to_string(),
            context: template_context(context, at),
        });
    }

    let path = expr[..open].trim();
    if !is_path(path) {
        return Err(ConvertError::UnsupportedEventHandler {
            value: value.to_string(),
            reason: "handler name must be an identifier or dotted path".to_string(),
            context: template_context(context, at),
        });
    }

    let args = &expr[open + 1..expr.len() - 1];
    let mut uses_event_type = false;
    let converted_args = split_arguments(args)
        .into_iter()
        .map(|arg| event_argument_to_js(arg, event_type, &mut uses_event_type, scopes, context, at))
        .collect::<Result<Vec<_>, _>>()?;

    Ok((
        format!(
            "(x, c) => {}({})",
            event_handler_target(path, scopes, context, at)?,
            converted_args.join(", ")
        ),
        uses_event_type,
    ))
}

fn expression_to_js(
    expr: &str,
    scopes: &BindingContext<'_>,
    context: &str,
    at: usize,
) -> Result<String, ConvertError> {
    let expr = expr.trim();
    if expr.is_empty() {
        return Err(ConvertError::EmptyBinding {
            context: template_context(context, at),
        });
    }

    reject_known_unsupported(expr, context, at)?;

    if let Some(inner) = strip_outer_parens(expr) {
        return Ok(format!(
            "({})",
            expression_to_js(inner, scopes, context, at)?
        ));
    }

    if let Some((idx, op)) = find_top_level_operator(expr, &["||"]) {
        return binary_to_js(expr, idx, op, scopes, context, at);
    }
    if let Some((idx, op)) = find_top_level_operator(expr, &["&&"]) {
        return binary_to_js(expr, idx, op, scopes, context, at);
    }
    if let Some((idx, op)) = find_top_level_operator(expr, &[">=", "<=", "==", "!=", ">", "<"]) {
        return binary_to_js(expr, idx, op, scopes, context, at);
    }

    if let Some(inner) = expr.strip_prefix('!') {
        let converted = expression_to_js(inner, scopes, context, at)?;
        return if converted.contains(' ') {
            Ok(format!("!({converted})"))
        } else {
            Ok(format!("!{converted}"))
        };
    }

    if is_string_literal(expr)
        || is_number_literal(expr)
        || matches!(expr, "true" | "false" | "null")
    {
        return Ok(expr.to_string());
    }

    if is_path(expr) {
        return path_to_js(expr, scopes, context, at);
    }

    let reason = if expr.contains('(') || expr.contains(')') {
        "function calls and unsupported parenthesized expressions are not supported"
    } else {
        "expected an identifier, dotted path, literal, or supported operator expression"
    };
    Err(ConvertError::UnsupportedExpression {
        expr: expr.to_string(),
        reason: reason.to_string(),
        context: template_context(context, at),
    })
}

fn binary_to_js(
    expr: &str,
    idx: usize,
    op: &str,
    scopes: &BindingContext<'_>,
    context: &str,
    at: usize,
) -> Result<String, ConvertError> {
    let left = expression_to_js(&expr[..idx], scopes, context, at)?;
    let right = expression_to_js(&expr[idx + op.len()..], scopes, context, at)?;
    Ok(format!("{left} {op} {right}"))
}

fn reject_known_unsupported(expr: &str, context: &str, at: usize) -> Result<(), ConvertError> {
    let reason = if expr.contains("?.") {
        Some("optional chaining is not supported")
    } else if expr.contains('[') || expr.contains(']') {
        Some("bracket access is not supported")
    } else if expr.contains("=>") {
        Some("arrow functions are not supported")
    } else {
        None
    };

    if let Some(reason) = reason {
        return Err(ConvertError::UnsupportedExpression {
            expr: expr.to_string(),
            reason: reason.to_string(),
            context: template_context(context, at),
        });
    }

    Ok(())
}

fn path_to_js(
    path: &str,
    scopes: &BindingContext<'_>,
    context: &str,
    at: usize,
) -> Result<String, ConvertError> {
    if path == "$c" || path.starts_with("$c.") {
        if let Some((prefix, tail, value)) = scopes.context_source(path) {
            return Ok(data_path(
                &null_safe_path(&format!("c{}", &prefix[2..])),
                tail,
                value,
                true,
            ));
        }
        return Ok(null_safe_path(&format!("c{}", &path[2..])));
    }
    let mut parts = path.split('.');
    let head = parts.next().unwrap_or_default();
    let rest = parts.collect::<Vec<_>>().join(".");

    if let Some(current) = scopes.repeats.last() {
        if head == current.alias {
            return if rest.is_empty() {
                Ok("x".to_string())
            } else {
                Ok(data_path("x", &rest, current.item, true))
            };
        }

        if scopes.repeats[..scopes.repeats.len() - 1]
            .iter()
            .any(|scope| scope.alias == head)
        {
            return Err(ConvertError::UnsupportedExpression {
                expr: path.to_string(),
                reason: "parent repeat aliases are not supported in bindings".to_string(),
                context: template_context(context, at),
            });
        }

        return Ok(data_path(
            &null_safe_path(&repeat_parent_context(scopes.repeats.len())),
            path,
            scopes.root,
            true,
        ));
    }

    Ok(data_path("x", path, scopes.root, false))
}

fn data_path(
    source: &str,
    path: &str,
    mut receiver: Option<&TypeContract>,
    guard_source: bool,
) -> String {
    let mut output = source.to_string();
    if path.is_empty() {
        return output;
    }
    for (index, name) in path.split('.').enumerate() {
        let guarded =
            (index != 0 || guard_source) && !receiver.is_some_and(TypeContract::non_nullable);
        output.push_str(if guarded { "?." } else { "." });
        output.push_str(name);
        receiver = receiver.and_then(|value| value.property(name));
    }
    output
}

fn null_safe_path(path: &str) -> String {
    match path.split_once('.') {
        Some((source, rest)) => format!("{source}.{}", rest.replace('.', "?.")),
        None => path.to_string(),
    }
}

fn event_handler_target(
    path: &str,
    scopes: &BindingContext<'_>,
    context: &str,
    at: usize,
) -> Result<String, ConvertError> {
    if path == "$c" || path.starts_with("$c.") {
        return Ok(format!("c{}", &path[2..]));
    }
    let mut parts = path.split('.');
    let head = parts.next().unwrap_or_default();
    let rest = parts.collect::<Vec<_>>().join(".");

    if let Some(current) = scopes.repeats.last() {
        if head == current.alias {
            return if rest.is_empty() {
                Ok("x".to_string())
            } else {
                Ok(format!("x.{rest}"))
            };
        }

        if scopes.repeats[..scopes.repeats.len() - 1]
            .iter()
            .any(|scope| scope.alias == head)
        {
            return Err(ConvertError::UnsupportedEventHandler {
                value: path.to_string(),
                reason: "parent repeat aliases are not supported in event handler targets"
                    .to_string(),
                context: template_context(context, at),
            });
        }

        return Ok(format!(
            "{}.{}",
            repeat_parent_context(scopes.repeats.len()),
            path
        ));
    }

    Ok(format!("x.{path}"))
}

fn event_argument_to_js(
    arg: &str,
    event_type: &str,
    uses_event_type: &mut bool,
    scopes: &BindingContext<'_>,
    context: &str,
    at: usize,
) -> Result<String, ConvertError> {
    let arg = arg.trim();
    match arg {
        "" => Ok(String::new()),
        "$e" | "$c.event" => {
            *uses_event_type = true;
            Ok(format!("c.event as {event_type}"))
        }
        "$c" => Ok("c".to_string()),
        _ if is_path(arg) && !scopes.repeats.is_empty() => path_to_js(arg, scopes, context, at),
        _ => expression_to_js(arg, scopes, context, at),
    }
}

fn repeat_parent_context(depth: usize) -> String {
    if depth == 0 {
        return "x".to_string();
    }

    let mut out = String::from("c.");
    for _ in 1..depth {
        out.push_str("parentContext.");
    }
    out.push_str("parent");
    out
}

pub(crate) fn split_arguments(args: &str) -> Vec<&str> {
    let mut result = Vec::new();
    let mut start = 0usize;
    let mut depth = 0usize;
    let mut quote: Option<u8> = None;
    let mut escaped = false;
    let bytes = args.as_bytes();
    let mut i = 0usize;

    while i < bytes.len() {
        if let Some(active_quote) = quote {
            if escaped {
                escaped = false;
            } else if bytes[i] == b'\\' {
                escaped = true;
            } else if bytes[i] == active_quote {
                quote = None;
            }
            i += 1;
            continue;
        }

        match bytes[i] {
            b'"' | b'\'' => quote = Some(bytes[i]),
            b'(' => depth += 1,
            b')' if depth > 0 => depth -= 1,
            b',' if depth == 0 => {
                result.push(args[start..i].trim());
                start = i + 1;
            }
            _ => {}
        }
        i += 1;
    }

    let tail = args[start..].trim();
    if !tail.is_empty() {
        result.push(tail);
    }
    result
}

fn find_top_level_operator<'a>(expr: &str, ops: &[&'a str]) -> Option<(usize, &'a str)> {
    let bytes = expr.as_bytes();
    let mut depth = 0usize;
    let mut quote: Option<u8> = None;
    let mut escaped = false;
    let mut i = 0usize;

    while i < bytes.len() {
        if let Some(active_quote) = quote {
            if escaped {
                escaped = false;
            } else if bytes[i] == b'\\' {
                escaped = true;
            } else if bytes[i] == active_quote {
                quote = None;
            }
            i += 1;
            continue;
        }

        match bytes[i] {
            b'"' | b'\'' => quote = Some(bytes[i]),
            b'(' => depth += 1,
            b')' if depth > 0 => depth -= 1,
            _ if depth == 0 => {
                for op in ops {
                    if bytes[i..].starts_with(op.as_bytes()) {
                        return Some((i, *op));
                    }
                }
            }
            _ => {}
        }
        i += 1;
    }

    None
}

fn strip_outer_parens(expr: &str) -> Option<&str> {
    if !expr.starts_with('(') || !expr.ends_with(')') {
        return None;
    }

    let bytes = expr.as_bytes();
    let mut depth = 0usize;
    let mut quote: Option<u8> = None;
    let mut escaped = false;

    for (i, byte) in bytes.iter().enumerate() {
        if let Some(active_quote) = quote {
            if escaped {
                escaped = false;
            } else if *byte == b'\\' {
                escaped = true;
            } else if *byte == active_quote {
                quote = None;
            }
            continue;
        }

        match *byte {
            b'"' | b'\'' => quote = Some(*byte),
            b'(' => depth += 1,
            b')' => {
                if depth == 0 {
                    return None;
                }
                depth -= 1;
                if depth == 0 && i != bytes.len() - 1 {
                    return None;
                }
            }
            _ => {}
        }
    }

    if depth == 0 {
        Some(&expr[1..expr.len() - 1])
    } else {
        None
    }
}

fn is_string_literal(expr: &str) -> bool {
    if expr.len() < 2 {
        return false;
    }
    let bytes = expr.as_bytes();
    let quote = bytes[0];
    if quote != b'"' && quote != b'\'' || bytes[bytes.len() - 1] != quote {
        return false;
    }

    let mut escaped = false;
    for byte in &bytes[1..bytes.len() - 1] {
        if escaped {
            escaped = false;
        } else if *byte == b'\\' {
            escaped = true;
        } else if *byte == quote {
            return false;
        }
    }

    !escaped
}

fn is_number_literal(expr: &str) -> bool {
    if expr.is_empty() || !expr.chars().any(|ch| ch.is_ascii_digit()) {
        return false;
    }
    expr.parse::<f64>().is_ok()
        && expr
            .chars()
            .all(|ch| ch.is_ascii_digit() || matches!(ch, '.' | '-' | '+' | 'e' | 'E'))
}

pub(crate) fn is_path(expr: &str) -> bool {
    let mut parts = expr.split('.');
    let Some(first) = parts.next() else {
        return false;
    };
    !first.is_empty()
        && is_identifier(first)
        && parts.all(|part| !part.is_empty() && is_identifier(part))
}

fn is_identifier(segment: &str) -> bool {
    let mut chars = segment.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    (first == '_' || first == '$' || first.is_ascii_alphabetic())
        && chars.all(|ch| ch == '_' || ch == '$' || ch.is_ascii_alphanumeric())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parent_context_matches_declarative_repeat_chain() {
        assert_eq!(repeat_parent_context(1), "c.parent");
        assert_eq!(repeat_parent_context(2), "c.parentContext.parent");
        assert_eq!(
            repeat_parent_context(3),
            "c.parentContext.parentContext.parent"
        );
    }

    #[test]
    fn operators_ignore_escaped_quotes_inside_string_literals() {
        let output = expression_to_arrow(
            r#""a \" || b" || enabled"#,
            &BindingContext::default(),
            "",
            0,
        )
        .unwrap();

        assert_eq!(output, r#"x => "a \" || b" || x.enabled"#);
    }

    #[test]
    fn non_ascii_expressions_return_errors_without_panicking() {
        let error = expression_to_arrow("é", &BindingContext::default(), "", 0).unwrap_err();

        assert!(error.to_string().contains("unsupported expression"));
    }
}
