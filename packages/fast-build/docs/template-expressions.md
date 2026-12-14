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

Converted data bindings guard missing/null intermediate values by default;
authors still write `user.address.city`, not JavaScript optional chaining.
Supplying `--cem` for CLI conversion opts into using
[CEM-backed component metadata](./component-metadata.md) to omit individual guards
when type, presence, and nullability are guaranteed. Missing guarantees retain
their guards, and defaults never establish those guarantees.

Inside `<f-repeat value="{{item in items}}">`, `item.name` selects the current
item and other paths select the component source. Implicit ancestor aliases are
not supported inside nested repeats. Use explicit execution-context paths such
as `$c.parent.name` or `$c.parentContext.parent.title` instead.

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

## Event argument types

`fast-v3-ts` types `$e` and `$c.event` using the bound element's DOM event map,
independently of CEM input. For example, authored HTML needs no assertion:

```html
<slot name="close" @click="{clickHandler($e)}"></slot>
```

The generated module includes a private conditional type and passes
`c.event as DOMEventFor<globalThis.HTMLElementEventMap, "click">` to the handler:

```ts
type DOMEventFor<TMap, TName extends string> =
    TName extends keyof TMap ? TMap[TName] : globalThis.Event;
```

Known event names follow the application's TypeScript DOM library, not a converter
table of event-name/type pairs. HTML media, body and frameset elements use their
specialized maps; SVG and MathML namespaces and their HTML integration points are
also respected. Unknown names, including unregistered custom events, use `Event`.
Declaration merging on the applicable DOM event map supplies explicit custom typing:

```ts
declare global {
    interface HTMLElementEventMap {
        "item-selected": CustomEvent<{ id: string }>;
    }
}
```

Include those declarations in the application compilation. CEM event declarations
are not consumed. Handler parameter compatibility is still checked when compiling
the generated template with its component source type. The assertion changes no
runtime behavior: the original event, handler return value, and FAST's default
prevention rule (allow the default only when the handler returns `true`) are preserved.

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
