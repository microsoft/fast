# microsoft-fast-convert

`microsoft-fast-convert` converts one FAST declarative HTML template string into another supported syntax. It is written in Rust and exposes both a Rust API and a `wasm-bindgen` API for Node tooling.

For source files, use the `components` configuration and exported Node resolver
described in the [FAST Build usage guide](../../packages/fast-build/README.md#convert-configuration-file).
The Rust APIs below operate on already loaded strings.

## Supported targets

- `webui-prerelease` — unwraps the outer `<f-template>` and emits HTML for WebUI's FAST parser plugin, converting only `<f-repeat>` to `<for>` and `<f-when>` to `<if>`. Other supported FAST attributes (`@click`, `:prop`, `?bool`, `f-ref`, `f-children`, `f-slotted`) pass through unchanged.
- `webui-framework-prerelease` — converts FAST's declarative syntax into the Microsoft WebUI Framework's own declarative runtime syntax (transferring Shadow/Light DOM policy from the outer `<f-template>` onto the inner `<template>`). It converts `<f-repeat>` to `<for>`, `<f-when>` to `<if>`, `f-ref` to a braced `w-ref`, and FAST's `$e` event argument to bare `e`. `f-slotted`/`f-children` are stripped from the output with a warning, since WebUI Framework has no equivalent; every other unsupported construct (unknown `f-*`, `$c` event context, non-braced `f-ref`, conflicting shadow-root modes) remains a hard error. The target's name reflects the WebUI Framework project's own current prerelease status, not the stability of this target's implementation.
- `fast-v3-ts` — emits TypeScript source that imports FAST helpers and exports `template` as an `html` tagged template.

Triple-brace content (`{{{markup}}}`) converts to a `div` with an `innerHTML`
property binding, just as in the declarative runtime. Configure an appropriate
FAST DOM policy for trusted HTML; conversion does not sanitize HTML or grant sink
access. Triple braces inside attribute values are unsupported.

The `fast-v3-ts` target preserves explicit `$c` paths, including `$c.parent.title`,
`$c.parentContext.parent.title`, and event handler owners/arguments such as
`$c.parent.handle($c.event)`. These refer to FAST's execution context, not a `$c`
property on the source object.

Event arguments `$e` and `$c.event` receive type-only assertions resolved from the
element's DOM event map. Known events follow the application's TypeScript DOM
library; unknown events fall back to `Event` unless the map declares custom typing.
No authored assertions, component wrappers, or runtime event changes are required.
See [event argument types](../../packages/fast-build/docs/template-expressions.md#event-argument-types).

Inside a repeat, the current alias (for example `item.name`) selects the item.
Other paths (for example `title`) select the component source, including nested
repeats. To access an ancestor item, use an explicit `$c.parent` path rather than
an ancestor alias.

Single-brace client-only property bindings such as `:value="{name}"` also
convert to reactive TypeScript property bindings.
By default, data paths tolerate missing or null intermediate values and null
repeat items.
This does not enable authored optional chaining or change event-handler calls.

The Node CLI trusts supplied [CEM-backed component metadata](../../packages/fast-build/docs/component-metadata.md)
and passes only narrow, language-independent type contracts to this crate.
Direct Rust callers opt into receiver refinement by supplying
`ConvertOptions { type_contracts: Some(TypeContracts::from_json(json)?),
trust_type_contracts: true, ..ConvertOptions::default() }`. A known type,
`nullable: false`, and `optional: false` are all required to omit a guard.
Nested objects and repeat items have independent guarantees. Untrusted contracts
retain default output; defaults are initialization metadata, never proofs.
The separate Node CEM adapter does not couple this crate to CEM or component code.

FAST directive names (`f-when`, `f-repeat`, `f-ref`, `f-slotted`, `f-children`)
and directive `value` attributes must be lowercase. Unsupported casing raises
`invalid-directive-casing` rather than silently relying on browser normalization.
Ordinary HTML/SVG names are not normalized by this check.

The `fast-v3-ts` target preserves the existing declarative element filters:

```html
<slot f-slotted="{items filter elements()}"></slot>
<slot f-slotted="{items filter elements(li, p)}"></slot>
<ul f-children="{items filter elements(li)}"></ul>
```

Filtered directives emit `{ property, filter: elements(...) }` options and import
`elements` automatically. Selectors are CSS text without surrounding JavaScript
quotes. Unfiltered directives retain their property-name shorthand; arbitrary
JavaScript filter predicates are not supported.

## Expression subset

`fast-v3-ts` path segments must match `[A-Za-z_$][A-Za-z0-9_$]*`.
`user.name` and `items.length` are supported; `items.0.name`,
`user.display-name`, `items[0]`, and `user?.name` are not. Guarded generated
access does not enable authored optional chaining.

Validation rejects `?.`, `[`, `]`, and `=>` anywhere in an expression, including
inside quoted strings. String delimiter/escape checks are not a complete
JavaScript string-escape validator. These restrictions do not apply to CSS
selector text in node filters. See the
[expression subset guide](../../packages/fast-build/docs/template-expressions.md)
for operators, event calls, repeat contexts, and current semantic limitations.

## CSS resource analysis

`analyze_stylesheet(css)` analyzes resource syntax without opening files or
rewriting CSS. Rust callers receive `CssAnalysis`; the WASM function returns its
JSON representation. The analysis distinguishes ordinary URLs, imports, font
sources, image-set candidates, and custom-property values. URL escapes are
decoded, while token spans refer to the unchanged source using UTF-16 offsets.
Locations are one-based; CRLF counts as one line break.

```rust
use microsoft_fast_convert::analyze_stylesheet;

let analysis = analyze_stylesheet(r#"a { mask: url("./check.svg") }"#).unwrap();
assert_eq!(analysis.references[0].url, "./check.svg");
```

The Node/WASM equivalent is `JSON.parse(convert.analyze_stylesheet(css))`, using
the converter module shown below. This API does not resolve files, inline assets,
flatten imports, or alter the existing `convert_stylesheet` behavior. Malformed
tokens/blocks and nesting beyond 128 levels produce authored CSS diagnostics.

`CssAssetProcessor::new(filename, css)` starts in-memory asset processing.
Call `advance(None)` initially, then fulfill each `CssProcessingStep::Resolve`
with a `CssResourceResponse` identifying a declared file or reporting it missing
or unresolvable. Fulfill `ReadAsset` with a `Content` response containing base64
bytes. `Complete` returns processed CSS and authored diagnostics. The processor
owns MIME selection, preservation rules, caching, and replacements; the caller
owns file loading and the explicit manifest. No filesystem access occurs in Rust.
The WASM `CssAssetProcessor` class accepts the same strings in its constructor;
`advance(response?)` exchanges JSON and `free()` releases the processor.

Use `CssAssetProcessor::with_imports(filename, css, true)` to opt into import
flattening. Fulfill `ReadStylesheet` with loaded UTF-8 CSS in a `Content` response.
The host resolves relative requests against their supplied `filename`, returns
canonical declared-file identities, and reports missing/undeclared files without
reading them. Rust checks active import cycles and semantic constraints, preserves
repeat occurrences, and composes layers/conditions. WASM accepts the import flag
as its constructor's third argument. Diagnostic `importChain` values identify
the original stylesheets rather than generated output.

## Rust usage

```rust
use microsoft_fast_convert::{convert_template, convert_stylesheet};

let source = r#"<f-template name="my-element"><template>{{title}}</template></f-template>"#;
let result = convert_template(source, "fast-v3-ts")?;
let ts = result.output;

let css = ":host { display: block; }";
let styles = convert_stylesheet(css, "fast-v3-ts", "styles")?;
```

`convert_template`/`convert_template_with_options` return
`Result<ConvertOutput, ConvertError>`, where `ConvertOutput { output: String,
warnings: Vec<ConvertWarning> }`. `warnings` reports non-fatal issues — such as a
stripped `f-slotted`/`f-children` directive, produced only by
`webui-framework-prerelease` — that didn't stop conversion;
`webui-prerelease` and `fast-v3-ts` output always have an empty `warnings`
vector, since neither strips anything. `convert_stylesheet` is unaffected and
still returns `Result<String, ConvertError>`.

`convert_stylesheet(stylesheet, syntax, export_name)` converts a CSS source string
into a TypeScript module that imports `css` from `@microsoft/fast-element` and
exports `export_name` as a `css` tagged template. It has no filesystem
requirement and, like `convert_template`, is only supported for the
`fast-v3-ts` syntax. `export_name` must be a valid TypeScript/JavaScript
identifier (no dotted paths).

`fast-v3-ts` output can optionally include an explicit `TSource` generic parameter
(`html<TypeSource>` instead of bare `html`) via `convert_template_with_options` and
`ConvertOptions`:

```rust
use microsoft_fast_convert::{convert_template_with_options, ConvertOptions};

let options = ConvertOptions {
    type_source: Some("MyElement".to_string()),
    type_source_import: Some("./my-element.js".to_string()),
    ..ConvertOptions::default()
};
let ts = convert_template_with_options(source, "fast-v3-ts", &options)?.output;
```

`type_source` must be a dotted TypeScript identifier (e.g. `MyElement` or
`Namespace.MyElement`); `type_source_import`, when provided, also emits a matching
`import type { <root_identifier> } from "<type_source_import>";` statement. `type_source`
is only supported for `fast-v3-ts`; `type_source_import` requires `type_source`.

Syntax metadata is available through `syntax_metadata()`. The metadata includes each
supported syntax name, required output extension, and default output suffix so package
tooling can avoid duplicating target definitions.

### Explicit public export types

Set `ConvertOptions { typed: true, ..ConvertOptions::default() }` for
`fast-v3-ts` template conversion. It emits an `ElementViewTemplate<TSource>`
annotation (or `ElementViewTemplate` when no source type is supplied) and a
type-only FAST import. The default remains byte-compatible unannotated output.
Other syntax targets reject `typed: true`.

`convert_stylesheet_with_options(css, syntax, export_name, &options)` similarly
emits `export const styles: ElementStyles = css...` with a type-only import.
Stylesheet options reject `type_source`/`type_source_import`. Existing
`convert_stylesheet` calls keep their original output. Type imports use the
root of dotted source names; FAST type names are aliased when necessary to
avoid collisions with supplied names.

Typed exports support `isolatedDeclarations`; the converter does not infer a
state interface. Supply a concrete source type for strict property validation.
Native struct literals should use `..ConvertOptions::default()` for unset options.

## WASM usage

When built with `wasm-pack --target nodejs`, the crate exports:

```ts
interface ConvertResult {
    readonly output: string;
    readonly warnings: string[];
}

convert_template(template: string, syntax: string): ConvertResult
convert_template_with_options(
    template: string,
    syntax: string,
    typeSource?: string,
    typeSourceImport?: string,
    typed?: boolean,
    typeContracts?: string,
    trustTypeContracts?: boolean,
): ConvertResult
convert_stylesheet(stylesheet: string, syntax: string, export_name: string, typed?: boolean): string
convert_syntax_metadata(): string
```

`convert_syntax_metadata()` returns JSON metadata for supported syntax targets.
Errors are JavaScript `Error` instances, retaining the `ConvertError` message and
adding `code` plus optional `line`, `column`, `length`, and `templateName`.
Generated declarations export the `FastBuildError extends Error` interface.
Coordinates refer to the complete original input, not the extracted inner
template or rewritten output. They use one-based UTF-16 columns/lines and a UTF-16
error-token highlight length; CRLF is one break and lone CR/LF also break lines.
Options/syntax failures have no HTML coordinates.

Native `ConvertError` provides `code()`, `location() -> Option<ErrorLocation>`,
`template_name()`, and `kind()`; use `kind()` when matching source-wrapped
validation errors. Context fields are now boxed `ErrorContext` values. See the
[migration guidance](../../packages/fast-build/docs/migration.md).

## Error codes

| Code | Failure |
|---|---|
| `unsupported-syntax` | Unknown syntax target |
| `invalid-type-contracts` | Invalid schema/version/shape, or trust without a schema |
| `type-contracts-unsupported-for-syntax` | Binding contract options requested for another target |
| `typed-unsupported-for-syntax` | Typed output requested for non-TypeScript syntax |
| `type-source-unsupported-for-stylesheet` | Source-type options supplied for CSS |
| `stylesheet-unsupported-for-syntax` | CSS requested for a target other than `fast-v3-ts` |
| `invalid-export-name` | Invalid stylesheet export identifier |
| `type-source-unsupported-for-syntax` | Source-type options supplied for a non-TypeScript target |
| `invalid-type-source` | Invalid dotted source-type identifier |
| `type-source-import-requires-type-source` | Import module supplied without a source type |
| `missing-f-template` | No outer wrapper |
| `multiple-f-templates` | Multiple outer wrappers |
| `missing-f-template-name` | Outer wrapper lacks a string name |
| `empty-f-template-name` | Outer wrapper name is blank |
| `missing-inner-template` | No inner template |
| `multiple-inner-templates` | Multiple inner templates |
| `unclosed-element` | No matching closing element |
| `unclosed-tag` | Opening tag has no terminating `>` |
| `missing-value-attribute` | Directive lacks its required value |
| `invalid-directive-casing` | FAST directive names must be lowercase |
| `invalid-directive-value` | Directive value lacks double-brace delimiters |
| `invalid-repeat-expression` | Repeat value is not `item in items` |
| `unclosed-binding` | Binding lacks closing delimiters |
| `empty-binding` | Binding expression is blank |
| `unsupported-f-attribute` | Unsupported FAST attribute |
| `unsupported-f-element` | Unsupported FAST element |
| `unsupported-expression` | Expression is outside the converter grammar |
| `unsupported-event-handler` | Event handler cannot be converted |
| `unsupported-event-context` | FAST context token has no WebUI mapping |
| `conflicting-shadow-root-mode` | Outer and inner shadow-root declarations conflict |
| `unsupported-publisher-attribute` | Outer attribute cannot be transferred |
| `invalid-attribute-value` | Attribute lacks its required braced form |

## Validation

### Composed stylesheet definitions

All targets retain inline `<style>` elements, generated
`data-fast-ssr-style` ownership attributes, and external stylesheet links.
Style bodies are raw text: binding/directive-looking CSS is not converted.
The TypeScript target escapes backticks, `${…}`, backslashes, and CR so the
generated tagged literal retains the original CSS value.

When converting the output of fast-build's
`compose_f_template_styles_with_options`, keep its composition result and map
conversion errors with `map_location(line, column, length, false)` to recover
original HTML/CSS positions. The converter still reports positions in the text
it receives; it neither guesses source provenance nor strips marked fallbacks.
For adopted delivery, convert original HTML and register separately converted
CSS; only the SSR definition needs the identified inline fallback.
See the [composition contract](../../packages/fast-build/README.md#stylesheet-delivery-composition).

The converter validates that the input contains exactly one `<f-template name="…">` with a non-empty name and exactly one inner `<template>`. It validates supported syntax values, `<f-repeat>` and `<f-when>` `value="{{…}}"` expressions, supported `f-*` attributes, and the limited expression grammar used for `fast-v3-ts` output. It also validates that `type_source` is a dotted identifier, that `type_source` is only supplied for `fast-v3-ts`, and that `type_source_import` is only supplied alongside `type_source`.

The `webui-framework-prerelease` target additionally validates that outer `<f-template>` attributes (other than `name`) are `shadowroot`-prefixed (`ConvertError::UnsupportedPublisherAttribute` otherwise), that a `shadowroot`-prefixed outer attribute doesn't conflict with a differently-valued attribute already on the inner `<template>` (`ConvertError::ConflictingShadowRootMode`), that `f-ref` values are single-braced (`ConvertError::InvalidAttributeValue`), and that event arguments don't use FAST's repeat-context tokens such as `$c` (`ConvertError::UnsupportedEventContext`). `f-slotted` and `f-children` are the one exception to this target's otherwise strict validation: rather than erroring, they are stripped from the output and reported via `ConvertOutput::warnings` as a `ConvertWarning::StrippedUnsupportedDirective`.

`convert_stylesheet` validates that `syntax` is `fast-v3-ts` (CSS conversion is not supported for `webui-prerelease`/`webui-framework-prerelease`) and that `export_name` is a valid TypeScript/JavaScript identifier. Stylesheet content is escaped for safe embedding in a TypeScript template literal: backslashes, backticks, literal `${` sequences, and carriage returns are all escaped.
