# Design — microsoft-fast-convert

`microsoft-fast-convert` converts from FAST declarative syntax only. It accepts one FAST `<f-template>` string, validates the supported subset, and emits WebUI prerelease HTML, WebUI Framework prerelease HTML, or FAST v3 TypeScript source. It also converts standalone CSS stylesheet strings into FAST v3 TypeScript `css` modules.

## Pipeline

Source-based Node integrations use the
[shared component-source contract](../../packages/fast-build/docs/component-sources/DESIGN.md)
and exported resolver before calling this crate's filesystem-independent string APIs.
The Rust crate owns syntax metadata, parsing, conversion, and source diagnostics;
configuration-relative paths, module specifiers, and output ownership belong to Node.

```text
convert_template(template, syntax)
        │
        ├─ parse syntax (`webui-prerelease` | `fast-v3-ts` | `webui-framework-prerelease`)
        ├─ validate one outer `<f-template name="…">`
        ├─ extract exactly one inner `<template>` (plus other outer attributes,
        │  for `webui-framework-prerelease`)
        └─ target converter → `ConvertOutput { output, warnings }`

convert_stylesheet(stylesheet, syntax, export_name)
        │
        ├─ parse syntax — only `fast-v3-ts` supports CSS conversion
        ├─ validate `export_name` is a TypeScript/JavaScript identifier
        └─ escape stylesheet content into a `css` tagged template module
```

HTML conversion intentionally uses a small hand scanner instead of an HTML parser.

## CSS resource analysis

`analyze_stylesheet` is an independent, pure CSS analysis API with an internal
tokenizer and no CSS parser dependency. The tokenizer handles CSS names and escapes,
strings and line continuations, comments, numbers/dimensions, URLs, and balanced
blocks/functions while retaining original byte boundaries. Hash and dimension
tokens are consumed whole so their name suffixes cannot become fetching functions.
Analysis classifies fetching declaration references
and reports decoded URLs with complete token spans in UTF-16 coordinates.
Import conditions, font sources, image-set candidates, and custom properties have
distinct contexts. Namespace identifiers, document matchers, selectors, comments,
and ordinary strings are not treated as fetching URLs.

The analyzer records namespace/charset spans and import ordering metadata without
loading files, choosing asset policy, or changing source text. Nesting is limited
to 128 levels. Errors retain authored one-based line/UTF-16 column locations;
WASM exposes the same analysis as JSON and structured `invalid-css` errors.
Existing `convert_stylesheet` remains a literal-to-module conversion and does not
implicitly invoke analysis.
Analysis is not a complete selector, property-value, or browser-support validator.

`CssAssetProcessor` owns resource eligibility, preservation diagnostics, image/font MIME
selection, data-URI construction, request-local payload caching, and source edits.
It advances through typed resolve/read requests fulfilled by a host, keeping
filesystem and module resolution outside Rust without moving transformation policy
into the adapter. Host-provided base64 payloads are validated before CSS emission.
WASM exposes the same request-local processor with JSON requests/responses.
With explicit import flattening enabled, Rust drives depth-first stylesheet loads
through the same protocol. Canonical active frames enforce cycle/depth limits;
each import occurrence retains its own output while encoded asset payloads are
shared only within that processor. Rust owns charset and namespace checks, import
ordering, unresolved-base rejection, condition/layer wrappers, and import-chain
diagnostics. Node supplies loaded UTF-8 CSS but cannot choose composition rules.

The Node conversion CLI additionally exposes `server-native`, a registry-level target
owned by `microsoft-fast-build`. Its structural plans and server expression rules
are not reconstructed through this crate's browser-oriented converters.
`server_syntax_metadata` in the build crate supplies that target's metadata;
the existing syntax metadata below describes this crate's targets only.
This keeps the crate dependency direction unchanged.

Every `convert_template`/`convert_template_with_options` call (for every syntax
target) returns `ConvertOutput { output: String, warnings: Vec<ConvertWarning> }`
rather than a bare string, so the shape is uniform at the API boundary. In
practice only `webui-framework-prerelease` ever produces a non-empty `warnings`
list — see below; `webui-prerelease` and `fast-v3-ts` always return an empty
list. `convert_stylesheet` is unaffected and still returns a plain `String`,
since it has no construct warnings apply to.

## Modules

Style elements are preserved as HTML raw text across all syntax targets. Shared
wrapper discovery/matching skips their bodies so CSS strings cannot create fake
definitions. Target traversal copies complete style elements; TypeScript escapes
the literal (including CR), while HTML targets keep its bytes. Inline identities
and external links require no new target or adoption behavior.

Composition provenance remains owned by fast-build's result. Existing converter
errors refer to the supplied complete document; its caller maps those structured
coordinates through that result. No dependency on the renderer crate, new
converter API, or source-map reconstruction from messages is needed.

| Module | Role |
| --- | --- |
| `lib.rs` | Public Rust API and crate exports |
| `css.rs` | Pure CSS resource analysis and original-source coordinates |
| `wasm.rs` | `wasm-bindgen` exports for Node (`convert_template`, `convert_template_with_options`, `convert_stylesheet`, `convert_syntax_metadata`) |
| `warning.rs` | `ConvertOutput`/`ConvertWarning` — the non-fatal counterpart to `ConvertError` |
| `error.rs` | `ConvertError` variants and context helpers |
| `html.rs` | Tag, attribute, and `<f-template>` scanning utilities |
| `expression.rs` | Limited declarative expression conversion for TypeScript output |
| `type_contracts.rs` | Versioned language-independent binding types, validation, and receiver guarantees |
| `converter.rs` | Syntax selection and dispatch after shared `<f-template>` validation |
| `syntax/mod.rs` | Shared syntax-target helpers and exported syntax metadata |
| `syntax/webui.rs` | `webui-prerelease` conversion pass |
| `syntax/webui_framework_prerelease.rs` | `webui-framework-prerelease` conversion pass |
| `syntax/fast_v3_ts.rs` | `fast-v3-ts` conversion pass (templates and stylesheets) |

Syntax-specific conversion logic lives under `syntax/` so new targets can be added
without growing `converter.rs`. To add a syntax target, create a new module under
`syntax/`, expose a `convert(...) -> Result<ConvertOutput, ConvertError>` function
(or a plain `Result<String, ConvertError>` wrapped with `ConvertOutput::without_warnings`
if the target never produces warnings), add the target's metadata (`name`, output
`extension`, and default `suffix`) in that module, add the accepted syntax value to
`converter.rs`, and route the new `Syntax` variant to the module. The
`@microsoft/fast-build` CLI reads the exported WASM metadata, so syntax names,
output extensions, and default suffixes should be defined in Rust only.

## Type contracts

`ConvertOptions` accepts `type_contracts` and `trust_type_contracts` for
`fast-v3-ts`. WASM appends optional JSON-string and boolean arguments without
changing existing call sites. Serde validates contract version, known fields,
object/array shapes, and bounded nesting, including untrusted contract-only calls.
The 32-level type bound accommodates object/property wrappers within the JSON
parser's default recursion limit; that parser limit remains enabled.
When `trust_type_contracts` is true, the contract is selected by authored template name;
missing entries retain existing null-safe output.

`BindingContext` borrows the component contract and tracks each repeat alias's
item contract. Repeat selectors are resolved before pushing the new alias, so
shadowing does not change lookup. Explicit parent-data paths select enclosing
item contracts or the component root; context traversal guards are preserved.
Every emitted data access independently checks its receiver's known kind,
`nullable: false`, and `optional: false`. Defaults are opaque metadata and
never establish guarantees. Event-handler targets retain their existing call
semantics; argument expressions share data-path lowering.

CEM component metadata normalization belongs to Node, whose CLI
projects only type contracts into this crate and sets trust when a CEM is supplied.
Direct Rust/WASM callers control trust through their existing options. No source
language, component loading, class introspection, or TypeScript compiler is
required by the contracts. Source-type annotations do not supply runtime evidence.

## WebUI prerelease conversion

The `webui-prerelease` target emits source accepted by WebUI's FAST parser
plugin. It unwraps the outer `<f-template>` and preserves the inner `<template>`
element, rewriting only structural FAST directives:

- `<f-repeat value="{{item in items}}">` → `<for each="item in items">`
- `<f-when value="{{condition}}">` → `<if condition="condition">`

Other supported FAST attributes such as `@click`, `:prop`, `?bool`, `f-ref`,
`f-children`, and `f-slotted` are preserved unchanged. Outer `<f-template>`
attributes other than `name` are ignored by this target (no Shadow/Light DOM
merge, no publisher-attribute validation) — see `webui-framework-prerelease`
below for that behavior.

Unknown `f-*` elements and attributes use `ConvertError::UnsupportedFElement`/
`ConvertError::UnsupportedFAttribute`, shared with the other targets.

## WebUI Framework prerelease conversion

The `webui-framework-prerelease` target converts FAST's declarative syntax into
the Microsoft WebUI Framework's own declarative runtime syntax — distinct from,
and independent of, `webui-prerelease`'s output for WebUI's FAST parser plugin.
Note that the target's name reflects the WebUI Framework *project's* own current
prerelease status, not the stability of this target's implementation. Because
the WebUI Framework runtime has no equivalent for some FAST directives, this
target rejects non-isomorphic constructs instead of preserving them — callers
are expected to adapt the FAST source to WebUI Framework idioms before
invoking this target. `webui-prerelease` and `fast-v3-ts` output are
unaffected by this target.

### Publisher wrapper and Shadow/Light DOM

`html::parse_template_document` captures every attribute on the outer
`<f-template>` other than `name` as `ParsedTemplate.publisher_attributes`
(`webui-prerelease` and `fast-v3-ts` ignore this field). The
`webui-framework-prerelease` target uses it to decide the inner `<template>`'s
Shadow/Light DOM policy:

- The outer `<f-template name="…">` wrapper is always removed; only the inner
  `<template>` element remains in the output.
- Any outer attribute whose name starts with `shadowroot` (case-insensitive, e.g.
  `shadowrootmode`, `shadowrootdelegatesfocus`) is moved onto the inner `<template>`.
- If the inner `<template>` already declares the same `shadowroot*` attribute with
  the same value, the outer copy is silently deduplicated. If the inner element
  declares a different value for the same attribute name, the conversion fails with
  `ConvertError::ConflictingShadowRootMode`.
- Any other outer attribute (not `name`, not `shadowroot`-prefixed) is rejected with
  `ConvertError::UnsupportedPublisherAttribute` — the target does not know how to
  transfer arbitrary publisher metadata onto the inner `<template>`.
- When no `shadowroot*` attribute is present at all, the output is a plain Light DOM
  `<template>` with no shadow-root attributes added.

### Directive mappings

Structural directives map the same way as `webui-prerelease`:

- `<f-repeat value="{{item in items}}">` → `<for each="item in items">`
- `<f-when value="{{condition}}">` → `<if condition="condition">`

### `f-ref` and events

- `f-ref="{input}"` → `w-ref="{input}"`. The value must be a single-braced
  expression (`{expr}`); a value that isn't wrapped in single braces is rejected
  with `ConvertError::InvalidAttributeValue`.
- Event handler values such as `@click="{select($e)}"` are preserved as handler
  calls, with FAST's `$e` event argument rewritten to bare `e` (WebUI Framework's
  event parameter name). Ordinary arguments — identifiers, dotted paths, and other
  literals — pass through unchanged.
- `$c` (and any other `$`-prefixed token, including traversals such as
  `$c.parent`) has no WebUI Framework equivalent, since WebUI Framework has no
  concept of FAST's repeat context chain. These are rejected with
  `ConvertError::UnsupportedEventContext`.

### `f-slotted` and `f-children`: stripped with a warning

Unlike every other unsupported construct in this target (unknown `f-*` elements
and attributes, non-braced `f-ref`, `$c` event context, conflicting shadow-root
modes, unsupported publisher attributes — all of which remain hard errors),
`f-slotted` and `f-children` are removed from the output and reported as a
`ConvertWarning::StrippedUnsupportedDirective` instead of aborting conversion.
WebUI Framework has no built-in lifecycle equivalent to FAST's slotted/children
observation, and FAST Convert does not invent lifecycle behavior to emulate one;
treating only these two directives as warnings (rather than every unsupported
construct) lets a batch conversion surface every directive a caller needs to
rewrite in one pass instead of stopping at the first one. A caller that needs
slotted/children behavior should rewrite the directive to a WebUI Framework
idiom — such as a `w-ref` combined with a `@slotchange` handler — in the FAST
source, either before or after conversion.

### Passthrough bindings

Already-native bindings such as `{{title}}`, `?disabled="{{disabled}}"`,
`:config="{{config}}"`, and `@click="{save()}"` pass through largely unchanged.
The target applies light grammar validation only — double-brace bindings must be
non-empty and properly closed — matching the validation already performed for
`webui-prerelease` and `fast-v3-ts`.

Unknown `f-*` elements and attributes continue to use the existing
`UnsupportedFElement`/`UnsupportedFAttribute` errors shared with
`webui-prerelease`.

### Suffix deviation

The target's default output suffix is `.webui-framework.html`, not
`.webui.html`. This deliberately differs from `webui-prerelease`'s
`.webui.html` suffix: if it reused that suffix, converting the same input to
both targets without an explicit `--output` would silently overwrite one
target's output file with the other's.

## FAST v3 TypeScript conversion

The expression module intentionally accepts identifier-only dot segments:
ASCII letters, `_`, or `$` initially, then ASCII alphanumerics, `_`, or `$`.
It does not accept numeric/dashed segments, brackets, or authored optional
chaining. The early unsupported-substring guard is not quote-aware, so `?.`,
`[`, `]`, and `=>` also reject quoted literal text. String-literal checks are
structural, not a complete JavaScript escape parser; generated TypeScript still
requires application compilation. Node-filter selector parsing is independent.

The TypeScript target defaults to `export const template = html\`…\`;` and imports only helpers used by the converted template. It supports text and attribute bindings, `f-repeat`, `f-when`, `f-ref`, `f-children`, `f-slotted`, and event handler calls using `$e`/`$c`. This target never produces warnings; `fast-v3-ts` conversions always return an empty `ConvertOutput::warnings`.

Literal-text scanning advances on UTF-8 character boundaries, including when
non-ASCII text starts immediately after a tag or binding.

Repeat bodies use the same local alias mapping as FAST declarative templates: `{{item.name}}` inside `item in items` becomes `x => x.name`. Event handlers inside repeats map root handlers through FAST's repeat context chain (`c.parent`, `c.parentContext.parent`, and so on).

Event arguments `$e` and `$c.event` are asserted through a private conditional
`DOMEventFor<TMap, TName>` alias, emitted only when used and renamed if the source
type would shadow it. `keyof TMap` selects declared event keys; unknown keys,
including inherited Object property names, resolve to `globalThis.Event`.
Map references are global-qualified to avoid source-type shadowing.
The scanner tracks HTML, SVG and MathML insertion contexts through nested tags,
integration points and transparent repeat/when bodies. Tag/namespace selection
chooses the applicable DOM map, including specialized HTML and SVG root maps;
event-name/type pairs are never maintained in Rust. DOM declaration merging
supplies explicit custom event types.
The assertion is erased by TypeScript; invocation, event identity, return values
and default prevention stay owned by the existing FAST event binding.

Literal template content is escaped for TypeScript template literals by escaping backticks, literal `${` sequences, and backslashes.

Triple-brace content bindings emit a `div` with an `innerHTML` property binding,
matching the declarative runtime. No HTML policy is installed or bypassed by
conversion; applications must authorize their sink.
Triple-brace attributes remain unsupported.
Single-brace property values use the same expression lowering as double-brace
values; unlike event attributes, they produce a data expression rather than a call.

Node-observation values have a dedicated parser shared by `f-slotted` and
`f-children`; `f-ref` remains path-only. A `filter elements()` suffix emits
directive options with an element-only filter, while `filter elements(selector)`
passes the selector as an escaped JavaScript string, not an expression.
The conversion state emits one `elements` import only when needed and aliases
that helper if it would collide with the supplied source type.

Execution-context paths are lowered independently of source aliases: `$c` becomes
the binding context parameter, including parent-context data paths, handler
owners, and `$c.event` arguments. Ordinary host bindings inside repeats use the
same parent-context chain as root event handlers. Current item aliases remain
source-relative; implicit ancestor aliases are rejected.
Data-path emission guards intermediate segments and nullable repeat sources with
optional access. Event arguments share data-path lowering, while handler targets
retain their owner and invocation semantics. Authored optional chaining remains
outside the accepted grammar.
Document validation rejects unsupported casing of FAST structural/node directive
names and structural `value` attributes before target-specific conversion.
The source-preserving check skips comments, raw-text and RCDATA bodies and does
not rewrite ordinary HTML/SVG names.

## CSS stylesheet conversion

`convert_stylesheet(stylesheet, syntax, export_name)` is a separate, filesystem-free
entry point from `convert_template`: it takes a plain CSS string (not an
`<f-template>` document) and an `export_name` rather than reading a name from the
input. Only `fast-v3-ts` is supported — CSS has no equivalent concept in the
`webui-prerelease`/`webui-framework-prerelease` output, so any other syntax value
is rejected with `ConvertError::StylesheetUnsupportedForSyntax`.

`export_name` is validated as a TypeScript/JavaScript identifier
(`syntax::is_valid_identifier`): it must start with an ASCII letter, `_`, or `$`,
followed by any number of ASCII alphanumeric characters, `_`, or `$`. Unlike the
`type_source` dotted-identifier grammar used elsewhere in FAST tooling, dotted
paths are not accepted here because `export_name` names a single `const`
binding, not a type reference.

The generated module is deterministic:

```ts
import { css } from "@microsoft/fast-element/css.js";

export const styles = css`:host { display: block; }`;
```

Stylesheet content is escaped for safe embedding in a TypeScript template
literal by escaping backticks, literal `${` sequences, backslashes, and
carriage returns (`\r`, which may be present from `\r\n` line endings read off
disk). This reuses the same escaping approach as `fast_v3_ts::convert`'s
literal-content escaping, with an added carriage-return case.

### Explicit `TSource` generic

`ConvertOptions` (`convert_template_with_options`) carries optional `type_source` and
`type_source_import` fields, honored only by `fast-v3-ts`:

- `type_source` emits `export const template = html<TypeSource>\`…\`;` instead of the
  untyped `html` call. It must be a dotted identifier (`MyElement`,
  `Namespace.MyElement`); other syntax targets or malformed values are rejected in
  `converter::validate_options` before the template is walked.
- `type_source_import`, when combined with `type_source`, additionally emits
  `import type { <root_identifier> } from "<type_source_import>";` immediately after the
  helper imports. It is rejected on its own, since there is no type name to import.

This exists so `fast convert` output for templates combining multiple
differently-named `ref`/`children`/`slotted` directives (e.g. `packages/fast-build/test/fixtures/convert/supported.html`)
type-checks standalone once a concrete element type is supplied, instead of requiring
callers to hand-add the generic parameter after every conversion.

### Typed exports

`ConvertOptions::typed` defaults to false. For TypeScript templates it adds a
type-only `ElementViewTemplate` import and an explicit export annotation,
retaining the existing source generic and helper selection. Other syntaxes
reject the option rather than ignoring it. Stylesheets use
`convert_stylesheet_with_options` and `ElementStyles`, rejecting irrelevant
template source-type options. Existing entry points retain untyped output.
Imports of dotted source types name their root namespace; generated FAST type
imports are aliased on collisions. No application state type is synthesized.

WASM appends an optional `typed` boolean to the existing template/options and
stylesheet exports, preserving old argument positions. The CLI exposes
`--typed[=true|false]` and a JSON boolean config key; explicit false overrides
configured true. Package tests emit declarations with `isolatedDeclarations`
against the real FAST types, not just string snapshots.

## wasm boundary

`wasm.rs` mirrors the Rust API for Node consumers, with these adaptations:
`convert_template`/`convert_template_with_options` return a `#[wasm_bindgen]`
`ConvertResult` struct (`output: string`, `warnings: string[]` as JS getters)
rather than a bare string, so JS callers can read both the converted output and
any warning messages (each a pre-formatted `ConvertWarning::to_string()`) without
a JSON encode/decode round trip. `convert_stylesheet` and `convert_syntax_metadata`
retain their successful return shapes.

Failures construct actual JavaScript `Error` instances, retaining display text
and adding stable codes and optional authored locations. The generated declarations
expose `FastBuildError`. `ConvertError` uses boxed source contexts on failure,
with `code()`, `location()`, `template_name()`, and `kind()` accessors; validation
variants can be annotated through `Located`. Warnings remain plain message strings
and do not allocate diagnostic source contexts.

`ParsedTemplate` preserves the original inner-template and publisher offsets.
Recursive directive conversions rebase their body ranges. The framework target
maps positions after its rewritten opening tag back by the known header lengths;
errors within that header highlight the original opening tag. Publisher/conflict
errors point at the original outer wrapper. Conversion's top-level boundary then
rebases into the complete HTML input and attaches its template name. UTF-16
coordinates are calculated only on failure, with CRLF and lone CR/LF handling
matching renderer metadata. No messages or expression strings are searched to
recover positions. Syntax/options/CSS-option errors omit HTML coordinates.
