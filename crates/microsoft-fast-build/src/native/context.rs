use super::{get_frame, nested, Frame, Loops, Segment, J};
use std::borrow::Cow;

pub(super) fn get<'a>(
    root: &'a Frame<'a>,
    mut loops: Loops<'a>,
    mut path: &[Segment],
) -> Option<Cow<'a, J>> {
    while path.first()?.key == "parentContext" {
        loops = loops?.parent;
        path = &path[1..];
    }
    let (head, rest) = path.split_first()?;
    if head.key == "parent" {
        let current = loops?;
        return match current.parent {
            Some(parent) => nested(parent.item, rest),
            None if rest.is_empty() => None,
            None => get_frame(root, rest),
        };
    }
    if !rest.is_empty() {
        return None;
    }
    // Declarative repeats use FAST's default, non-positioning execution context.
    let value = match head.key.as_str() {
        "index" | "length" => J::Number(0.0),
        "isEven" | "isFirst" => J::Bool(true),
        "isOdd" | "isLast" | "isInMiddle" => J::Bool(false),
        _ => return None,
    };
    Some(Cow::Owned(value))
}
