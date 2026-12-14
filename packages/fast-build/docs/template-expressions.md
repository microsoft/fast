# TypeScript conversion expression subset

The `fast-v3-ts` target accepts a restricted declarative expression grammar, not
arbitrary JavaScript. Use this subset when the same templates will be rendered
by FAST Build and converted to TypeScript. Browser declarative parsing and native
SSR can accept paths that TypeScript conversion does not.

## Data paths

Each dot-separated segment must match `[A-Za-z_$][A-Za-z0-9_$]*`. Examples:

| Supported | Not supported |
|---|---|
| `title`, `user.name`, `user.address.city` | `user["name"]`, `user['name']` |
| `items.length` | `items.0.name`, `items[0].name` |
| `user.displayName` | `user.display-name` |
| `user.name` | `user?.name` |

Numeric and dashed path segments remain unsupported. Expose a named property
or a supported view-model path instead of relying on bracket access. A numeric
literal such as `count > 0` is distinct from a numeric path segment.

Converted data bindings guard missing/null intermediate values automatically;
authors still write `user.address.city`, not JavaScript optional chaining.

Inside `<f-repeat value="{{item in items}}">`, `item.name` selects the current
item and other paths select the component source. Implicit ancestor aliases are
not supported inside nested repeats. Use explicit execution-context paths such
as `$c.parent.name` or `$c.parentContext.parent.title` instead.

Use a literal `key="metadata.id"` on `<f-repeat>` to preserve item identity in
the converted TypeScript template. This is a path relative to the item, with
no repeat alias or binding delimiters. Unlike data-binding expressions, these
paths accept numeric property segments such as `ids.0`.

## Expressions and calls

Accepted syntax includes paths, quoted strings, numbers, `true`, `false`, `null`,
parenthesized expressions, `!`, comparisons (`==`, `!=`, `<`, `>`, `<=`, `>=`),
and logical `&&` / `||`. Arithmetic, assignments, arrow functions, object/array
literals, template literals, and arbitrary function calls are not supported.

Event bindings accept a handler call, for example
`@click="{save(item.id, $e, $c)}"`. Arguments can use supported expressions;
`$e` selects the current event and `$c` selects the execution context. Method
ownership is retained. Null-safe data lookup does not make handler calls optional.

Accepted syntax does not imply identical comparison/coercion semantics across
native SSR, browser declarative parsing, and generated JavaScript. Those
differences and the unresolved behavior choices are tracked in
[issue #7890](https://github.com/microsoft/fast/issues/7890).

## Quoted-string validation limits

Expression validation rejects the substrings `?.`, `[`, `]`, and `=>` before
parsing quoted strings. These restrictions also apply **inside string literals**.
For example, `label == 'a[b]'` and `label == 'x?.y'` are rejected, even though
their right-hand sides would be ordinary strings in JavaScript.

Keep inline comparison strings simple, or expose the value through a supported
view-model property. Quoted-string validation checks delimiter/escape structure;
it is not a complete JavaScript string-escape validator. Compile/type-check
generated TypeScript as part of the application build.

These expression restrictions do not apply to CSS selector text in
`f-slotted` / `f-children` filters, which is parsed separately. This guide
documents current restrictions; it does not broaden the accepted grammar.
