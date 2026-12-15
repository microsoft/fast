# Design - microsoft-fast-build

## Compilation pipeline

Node tools locate authored files with the
[shared component-source contract](../../packages/fast-build/docs/component-sources/DESIGN.md).
Filesystem discovery and output paths stay outside this crate's string/locator APIs.

Trusted authored HTML and a finite named `Locator` registry are build inputs.
`server_ir::lower` preprocesses code samples, scans structural instructions and
eagerly lowers every body. `compile_server_artifact` serializes UTF-8 JSON
`fast-server-native` semantic schema 3 and validates it through the native loader.
The wire representation is separate from private lowering and execution.
One compiler and one Rust executor serve native Rust and Node hosts.

`node.rs` is the synchronous Buffer-only JSON Node-API transport, enabled by
`node-host` on non-WASM targets. It delegates to fresh JSON methods without
re-converting state or duplicating execution. Programs own fixed constructor
policy; optional per-call style values remain request-local. Counters reset per
request and napi-rs owns output Buffer finalization.
Rust-only/WASM builds do not enable the feature. The npm repository build also
builds the local Node addon. The npm facade resolves exact-version optional
platform packages by default, with explicit addon paths for custom provisioning.
Distribution and source-build details live in the
[Node hosting guide](../../packages/fast-build/docs/native-node-host.md).

## Modules

| Module | Responsibility |
|---|---|
| `server_ir.rs` | Shared lowering: executable bodies, resolved attributes, paths, condition opcodes and symbolic component references |
| `server_ir/styles.rs` | Isolated style-tag nonce lowering and literal-context exclusion |
| `server_plan.rs` | Stable tagged wire encoding |
| `native.rs` | Validated immutable artifact loading, native request execution, typed options and errors |
| `native/plan.rs` | Validated wire-to-execution decoding, numeric reference resolution and typed native operations |
| `native/context.rs` | Explicit execution-context traversal and parent-source data lookup |
| `plan.rs` | Structural cursor, source ranges, parsed tags/conditions/repeats |
| `directive.rs` | Forward event scanner, repeat grammar, static DSD serialization |
| `expression.rs` | Operator scanning for compile-time condition lowering |
| `attribute.rs` | HTML attribute parsing, stripping, binding counts and naming |
| `attribute_lookup.rs` | ARIA/global attribute-to-property mapping tables |
| `content.rs` | Compile-time HTML escaping |
| `locator.rs` | Authored/escaped definitions, metadata and glob scanning |
| `json.rs` | Build-time template metadata and static JSON literal parsing |
| `code_escape.rs` | Literal code-sample preprocessing and source rebasing |
| `binding_metadata.rs` | Descriptive bindings, scopes and UTF-16 source spans |
| `f_template.rs` | In-memory stylesheet composition and provenance |
| `template_input.rs` | Whole-publisher selection, explicit identity/placeholder edits, UTF-16 provenance |
| `template_slots.rs` | Authored slot discovery |
| `error.rs` | Structured compiler/tooling diagnostics |
| `wasm.rs` | Compiler, parsing, composition, escaping and slot tooling exports |

`prepare_template_input` uses the existing HTML tokenizer and code-sample masking
to select a complete publisher without interpreting attributes, comments, raw
text, or code samples as stylesheet placeholders. It validates source identity
before applying only an explicit outer-name mapping and optional unique standalone
text-binding deletion. Unselected bindings and descendant names remain literal.
`PreparedTemplateInput::map_location` uses the selected source offset, original
UTF-16 edit ranges, and shared locator content offset to rebase conversion and
registry-content diagnostics inside Rust. It shares coordinate validation with
stylesheet composition. The WASM mapping function repeats pure preparation only
on the error path, avoiding a retained WASM handle or a separate JS mapping engine.
Filesystem/package resolution and stylesheet delivery remain outside the crate.

## Lowering and emission

Definitions and all nested bodies compile eagerly, including unused definitions
and skipped branches. Errors retain authored UTF-16 locations and definition
names through nested lowering and code-sample preprocessing.
Structural nesting is limited to 128. Symbolic registry references permit finite
conditional cycles without recursive code expansion. Shared lowered bodies are
interned and encoded once with opaque deterministic names.
Lowering consumes structural cursor instructions directly. The locator owns its
private definitions directly and caches each definition's DSD markup in place.

The wire contains literal writes, segmented paths, typed values, conditions,
repeats and template/component references. Literal markup is output data, never
reparsed; repeat expression text is diagnostic-only.
Adjacent invariant tags/literals coalesce only when hydrated output is identical.
Dynamic attributes, whitespace differences, host semantics and marker counts
retain executable operations.

The style-specific lowering hook lives in `server_ir/styles.rs`, separate from
ordinary attribute lowering, component host/default resolution and DSD generation.
It consumes ordinary tag recipes and source context, never component resolution.
Build-time composition in `f_template.rs` injects CSS before compilation or
conversion; it does not supply request nonces. Converter output and DSD metadata
need no nonce-specific resolution path. The per-render style context explicitly
opts into nonce emission without adding a separate compiler configuration.
The style hook excludes comments, code samples, raw-text and RCDATA content,
including `iframe`, `xmp`, `noembed` and `noframes`. `plaintext` excludes the entire
remaining source, including apparent closing tags. These exclusions affect only
nonce lowering, not the shared scanner's existing binding behavior.

Style elements lower to schema-3 request-attribute
operations. Style tags retain optional nonce emission rather than coalescing into
invariant literal writes. A supplied request nonce fills missing nonce attributes;
existing emitted nonces remain unchanged, including bound values. Omitted bound
nonce attributes can use the request fallback. Without a request nonce, existing
serialization stays unchanged. Nonce operations do not add hydration bindings.
Execution resolves `NativeRenderOptions.style.nonce` separately from component
state, escaping values through bounded writes. Invalid used values fail with
`invalid-options`; no request values enter immutable artifact storage.
Dynamic authored nonce recipes remain at their original attribute positions,
wrapped in `style-nonce` operations. The attribute-list executor records whether
they emitted bytes, then skips the trailing request nonce operation if so.
Recipes run once; this neither parses serialized attributes nor rewrites output.
Nonce values are nonempty without controls.
Trusted nonce generation, CSP headers and browser style attachment/handoff remain
application responsibilities. Composed inline SSR fallback styles follow the same
nonce path as authored styles across the component tree.
The loader supports schemas 1, 2 and 3, with request attributes restricted to 3.

Components reference a complete DSD template with optional ordered host-default
metadata. The native loader derives host wrappers and resolves symbolic names
into private indices. Metadata expansion is bounded to 64 MiB.
The shared DSD serializer uses nonempty authored `shadowrootmode`, defaulting
to `"open"`; other attributes retain their original serialization.
Only semantic wire changes require a schema revision, not compiler builds or
private execution-layout changes.

### Native artifact execution

`CompiledArtifact::load` parses the artifact envelope, not authored HTML. It
requires a supported format/schema,
then decodes semantic wire fields directly into typed execution operations while
validating every opcode, operand shape, static value, component reference and
body index, including unreachable bodies. It does not reconstruct an intermediate
JSON IR or traverse that graph in a separate validation pass. Unknown fields/opcodes
and invalid references fail. JSON nesting is bounded by the deserializer; semantic
decoding also bounds condition/static-value nesting, derived bodies/operations and
metadata expansion. The compiler checks emitted native artifacts through this
loader before returning them.

After complete eager decoding and validation, `native/plan.rs` walks typed body
references iteratively from the entry and every publicly selectable component
host/shadow root. It retains only reachable bodies and compacts their numeric
indices. Calls, conditional/repeat bodies and element light DOM retain their
references regardless of request state or DSD selection. Complete component DSD
templates are retained only when executable references reach them; otherwise the
derived shadow interiors suffice. Malformed unreachable data still fails full
validation before pruning.

Prepared operations, attributes, conditions and operands use immutable enums.
Tag plain/hydrated attributes and host entry/ordinary attributes retain one decoded
list when their wire values are identical. The primary is fully validated before
comparison; differing alternatives are decoded independently. An absent alternate
borrows the primary slice during execution, including synthesized public hosts.
This sharing is local to each pair, without interning or reference-counted lists.
Body references remain numeric;
symbolic element references resolve once to component vector indices. Public
named-host/shadow calls use a lookup map whose names share `Arc<str>` storage with
the component table. Paths retain their exact object keys plus predecoded optional
array indices; repeat aliases remain prepared string prefixes for the existing
request-local loop machinery. Request-time dispatch does not inspect JSON fields
or decode static values. Large enum variants are boxed to avoid inflating literal
and body records. Elements reuse their resolved component's DSD opening and
canonical closing tags rather than formatting a closing tag per rendered host.

The parsed JSON graph is dropped after preparation. Decoded static `JsonValue`
operands borrow immutable artifact storage during evaluation. Loaded native
artifacts are execution-only.
Native plans retain no emission-only static numeric spellings.
Load peak memory includes transient wire JSON and typed bodies before pruning. Retained
memory includes vectors/boxes, prepared paths, static values and the component-name
lookup, not raw-plus-typed instruction graphs. These tradeoffs require measurement;
no dispatch speedup or memory saving is assumed. Supported `fast-server-native`
semantic schemas 1 and 2 load with no compiler-build key. Schema 2 contains
canonical authored `inputs` plus a compiled `program`. Loading validates the build
metadata shape, discards it before program decoding and retains only execution data.
Build metadata increases artifact/read/parse size and peak loading memory, not
request-time dispatch. Schema 1 uses the same program decoder.

Artifacts are immutable owned `Arc` storage (`Send + Sync`), independent of input
bytes and compiler/locator lifetime. Request-local native frames, repeat aliases,
DSD selection and hydration counters never enter the artifact. Typed `JsonValue`
input is validated/normalized and copied per ordinary request; this is not a zero-copy
memory claim. Parent overlays retain own-property masking, nulls and dataset
siblings. Comparison, decimal number display and hydration-marker semantics preserve frozen output contracts.
All four APIs return owned complete strings or recoverable `NativeRenderError`.
No JavaScript engine or HTML/expression parsing is involved in loading/rendering.

`PreparedState::new` uses that same normalizer once; `from_json` reuses the bounded
JSON parser. Private `Arc<JsonValue>` storage owns the immutable result and is
`Send + Sync`, cloneable and artifact-independent. Four `render_*_prepared`
methods borrow its root through the existing executor. Normal calls still
normalize/copy before execution. State depth/node checks happen during
preparation; body depth, step and output budgets reset and apply on every render.
Dropping the last snapshot clone frees it; no serialization or cross-version
handle interchange is provided.

Native lookups return `Cow<JsonValue>`: existing values borrow request storage;
synthetic array lengths need owned values, while static operands borrow artifact storage.
Object-root lookup probes the first key once, then traverses its value. A present
root key masks parent fallback even when a descendant is missing or null;
only absent root keys continue to enclosing frames.
`$c.parent` selects the immediate enclosing repeat source; `parentContext` walks
execution contexts rather than JSON keys. Host parent-data paths preserve own
overrides and null masking without materializing host objects. Context paths bypass
ordinary JSON-prefix reuse. Positioning fields match the default non-positioning
declarative repeat contexts; event objects and whole execution contexts remain
client-only.
Compilation validates FAST directive casing before source scanning/lowering,
including registered template bodies. Validation preserves ordinary HTML/SVG
names and skips comments, raw-text and RCDATA bodies; it reports authored
locations instead of normalizing spelling.
String display borrows strings. Repeats borrow collections/items and link
stack-local alias/index frames to their enclosing frame, reusing the artifact's
alias path without copying names or outer loop payloads. Recursive scopes are
bounded by the existing body-depth limit; no reference escapes execution.
Component frames borrow their parent base and direct property operands. Up to four
property overrides use fixed inline storage; larger scopes use a lazily allocated
request-local map. Repeated names replace earlier values in either representation.
Validated elements prepare distinct property-root counts independently for both
name strategies, using bounded stack storage. Counts saturate at 16. Grouped
dataset fields and colliding names count once, so up to four roots remain inline
regardless of the number of authored properties. Larger scopes reserve the bounded
count only on first insertion; further distinct roots grow the map normally.
Own-null properties, including missing bound operands, mask parent fallback.
Client-only single-brace property paths are omitted during lowering, rather than
becoming literal child-state overrides. Double-brace property operands and
existing static JSON operands retain their server-state behavior.
Composite property values have a separate validated interpolation recipe. They
resolve against the incoming frame and loop aliases before child scopes reset;
the resulting string is escaped only when its child sink renders. Missing/null
segments mask the property, and intermediate allocation obeys the output budget.
Elements also prepare a byte-sized common-prefix length for their path operands;
static operands do not participate. Execution resolves a reusable prefix once
against the incoming frame and uses its borrowed value for each property suffix.
All enclosing loop aliases are checked: longer overlapping aliases and prefixes
outside the byte range retain independent full-path resolution. Any owned
synthetic prefix value lives through the child frame's shadow/default rendering.
Property step charges and own-null overrides remain unchanged.
Override names borrow immutable artifact metadata rather than copying per host.
Dataset transformations use copy-on-write for the merged object only; they never
mutate borrowed request values. Shadows/defaults reset loop scope; caller light
DOM keeps its original scope. Artifact storage is not changed by this mechanism.

Logical conditions short-circuit pure operand evaluation. Complete state/artifact
validation still precedes execution, and skipped condition operands do not alter
execution-step accounting or body evaluation/error ordering.

Four `render_*_json` methods parse fresh owned request state and pass it directly
to that same executor. A serde visitor builds `JsonValue` directly, normalizing
finite binary64 numbers with exact round trips and normalizing negative zero, without an intermediate `serde_json::Value`,
map conversion, normalized clone or `Arc` snapshot. Active visitors accumulate
fixed-size depth/value metadata, saturating just beyond the state limits.
Unique-key requests check that aggregate only after complete parsing, avoiding a
second tree traversal. Any decoded duplicate key, including in a nested object,
uses the nonallocating final-tree validator instead. Replacement is detected from
the existing map insertion result without another key probe. This preserves
retained-tree budgets for overwritten subtrees and parse-error precedence,
including invalid unused/overwritten Unicode and numbers. Shape metadata is not
retained in request values or snapshots. Typed-input copying and prepared snapshot
ownership remain unchanged. JSON input and results/errors are independently
owned; no request-key hashing/cache, unsafe code or retained scope arena is used.

Escaping shares a fallible UTF-8 span writer with the infallible string helpers.
For inputs of at least 64 bytes, a portable eight-byte filter skips an initial
escape-free prefix. Possible matches, including harmless `#` false positives,
return to scalar matching for the remaining input. Only actual ASCII matches
split UTF-8 spans; sink call order and failure boundaries remain unchanged.
Text and attribute bindings append unchanged spans and exact entity spellings
directly to the executor's bounded output string, without display/escaped strings.
Finite numbers format through its fallible `fmt::Write` implementation; boolean,
null and container display values use fixed strings. Composite attributes resolve
their binding values first so a later missing/null value suppresses the entire
attribute before any output-budget check. Up to four resolved operands stay in
fixed stack storage for the output pass.
Further operands are resolved again without cloning payloads. Cached values borrow
immutable request storage or own small synthetic array lengths; none persist after
the attribute call.
Loading derives a byte-sized common-prefix length after validating every quoted
part. Execution resolves that prefix once and borrows its value for the segment
lookups in the current attribute. Longer overlapping loop aliases disable prefix
reuse because they can select different data for individual paths. Prefixes that
exceed the metadata's byte range retain independent resolution.
Authored composite literals only replace
quotes, preserving their existing entities; dynamic parts use full HTML escaping.
Loading distinguishes literals that contain quotes from quote-free literals.
Execution appends quote-free literals directly instead of rescanning them on every
request. Quote-containing literals retain the existing fallible span sequence;
no expanded literal copy or additional retained scratch is stored.
Each span uses the existing output-byte check; escaping adds no execution steps.
Errors discard the private partial buffer rather than exposing truncated HTML.
Hydration markers append literal spans and stack-formatted integer fields directly
to bounded output without allocating a temporary string for each marker.
Checked whole-marker length preflight precedes its spans, preserving the existing
output-limit boundary and error order. The output buffer reserves the checked
total before span emission so its capacity growth matches one bulk append.
After that checked reservation, marker spans append directly without repeating
the output-budget check for each span. Ordinary output writes remain checked.
Numeric scratch has a fixed stack bound
independent of marker count and is never retained between requests.
Component shadows render before host attributes to preserve first-error order.
Shadows of at most 4 KiB retain the split/append path, bounding its temporary copy
while avoiding reordering overhead for short components. Larger shadows stay in
the output String, with the host/DSD opening appended after them.
A request-local physical ceiling temporarily excludes the pending shadow
from host-opening budget charges; the combined length is checked at the original
shadow-append point and the ordinary ceiling is restored before later output.
Safe String operations reorder the two spans by moving the smaller side.
Moves of at most 256 bytes use fixed stack scratch; larger moves copy only the
smaller span to temporary owned storage. Empty shadows require no move.
The output remains a UTF-8 String throughout, without a whole-output conversion.
No output buffer, capacity hint or request-sized scratch storage is retained
between calls.

State is limited to 64 nesting levels and one million values. Execution has a
hard 128-body-call depth bound, with configurable default one-million-step and
64 MiB output limits. Finite conditional component cycles are supported through
resolved numeric references; unbounded request expansion returns `render-limit`, not
stack overflow or truncated success. Failed requests cannot mutate later calls.
See the [deployment/error contract](../../packages/fast-build/docs/server-modules.md#native-rust-artifact-target).
Artifacts are trusted build/deployment inputs, not executable-source sandboxes.
Compiler build identity does not invalidate supported artifacts. Loading uses
explicitly supported schema decoders; unsupported formats fail rather than being
reinterpreted.

Native API contracts include borrowed request inputs, independently owned complete
output/errors, artifact `Send + Sync`, request isolation and rendering semantics.
Limits and state normalization/rejection are also public contracts. Load replacements before application-owned activation and
retain old handles/workers for in-flight requests rather than reinterpreting
artifacts from another compiler/library build.

Native Rust is supported now. A stable C ABI, .NET bindings, cross-language memory
ownership and C# hosting are deferred; this change supplies none of those APIs.
There is no independent C# implementation of rendering semantics.

## Plugin integration boundaries

Rust `render_shadow_json` and Node `renderShadowJson` render just the DSD
template for resolved component state. Host/light-DOM ownership stays with callers.
All contexts share native operations and request-local hydration scopes.

`binding_metadata.rs` reuses render-event discovery, tag attributes, directive
body extraction, repeat parsing, and code escaping to describe bindings.
Metadata retains expressions and lexical repeat frames rather than inventing
root paths or state declarations. `name` is absent for compound expressions;
`paths` are lexical references, not a JavaScript type checker. `optional` is
unknown, and types are unknown except for repeat collections' array requirement.
The permissive template parser remains descriptive, not full syntax validation.

Each binding carries a half-open `SourceSpan` over its trimmed expression in the
complete original `parse_f_templates` input. Source positions use zero-based
UTF-16 offsets and one-based lines/UTF-16 columns; CRLF is a single line break,
as are lone CR and LF. Tabs count as one column and non-BMP characters as two.
Repeat spans cover only the iterable, matching existing expression metadata.
Attribute values remain raw rather than entity-decoded.

Extraction retains byte ranges before trimming. Attribute parsing records value
starts, and directive extraction exposes shared expression/body range helpers.
Metadata recursion borrows source windows instead of copying directive bodies.
Code-sample discovery shares the renderer's existing traversal but masks code
bodies with equal-byte-length spaces for metadata; it does not scan an expanded,
entity-escaped string. Thus bindings after code samples retain their authored
byte positions, while code-sample bindings remain excluded.

A single forward source cursor converts these internal byte positions to public
UTF-16 coordinates across all templates in one input. It advances in binding
source order, avoiding per-binding rescans of the document prefix or a per-byte
position map. This does not claim all existing metadata discovery is linear.
UTF-16 coordinate tracking runs only during metadata parsing, not rendering or
the FAST Element client runtime.
Bindings and directives inside HTML comments remain unsupported.

Public `FTemplate` records carry `TEMPLATE_FORMAT_VERSION` and binding metadata.
`Locator::from_metadata` validates native versions/names/duplicates; WASM compiler
exports validate explicit per-definition `formatVersion` before constructing
the locator. Unversioned string/metadata maps remain compatible. The CLI retains
metadata fields when mapping parsed definitions, and WASM custom declarations
describe the JSON interfaces without adding a runtime serialization dependency.
The new spans are additive under format version 1; rendering does not require or
validate them, so older version-1 records remain renderable.

### Authored slot analysis

`extract_template_slots` is additive and separate from `parse_f_templates`.
Only this analysis path constructs a DOM: `html5gum` tokenizes with byte-position
tracking, `html5ever` supplies HTML tree construction and tokenizer-state/namespace
feedback, and `markup5ever_rcdom` stores the result. This avoids a second
hand-written HTML parser and handles comments, raw text, RCDATA, decoded
attributes, and SVG/MathML integration points without running a browser.

`LocatedEmitter` forwards the tokenizer interface while retaining each opening
tag's byte offset. `LocatedDom` delegates tree operations to RcDom and associates
authored HTML definition/template/slot nodes with that offset. Declarative shadow
attachment is disabled so marked templates remain inspectable authored scope
boundaries. Scripting is enabled only as a parsing mode (`noscript` is raw text);
scripts are never executed. HTML parse-error recovery is allowed, not reported
as a separate document-validation API.

Selection matches decoded names case-sensitively, rejects empty/missing/duplicate
matches, and requires one direct inner HTML template. Iterative traversal includes
ordinary nested templates and conditional/repeated bodies once, but stops at
nested component definitions or templates marked `shadowrootmode`.
Only HTML slot elements count. The result is sorted by original byte position,
not DOM order, because HTML recovery can reparent nodes (for example, foster
parenting around tables).

The shared `SourceLocations` cursor converts sorted offsets in one forward pass
to one-based lines/UTF-16 columns at the opening `<`. Duplicate names retain
individual locations. Input is never trimmed, composed, or code-escaped. Callers
must supply original authored HTML before transformations; the API cannot map an
arbitrary transformed string back to its original source. Selection errors reuse
`RenderError` codes and authored opening-tag context; a valid no-slot component
alone returns an empty collection. Neither rendering nor existing binding
metadata is routed through the standards parser.


## In-memory `<f-template>` CSS composition — `f_template.rs`

`compose_f_template_styles_with_options` shares the existing selection checks and
insertion path, accepting `Stylesheet::Inline { css, style_id }` or
`Stylesheet::External { href }`. The string-only API is a convenience over the
same implementation, not a second composer. URLs/identities are static,
attribute-escaped values; control characters and braces are rejected to prevent
binding interpretation. An inline identity adds `data-fast-ssr-style`, with no
CSP nonce or runtime lifecycle semantics.

`ComposedTemplate` retains the original HTML, optional original CSS, composed
HTML, and insertion/CSS/content byte offsets. Its mapping helpers validate public
UTF-16 ranges, translate unchanged regions or CSS back to their original input,
and reuse `SourceLocations` for line/column conversion. Generated wrapper and
attribute text maps explicitly to `Generated` without an authored span. Ranges
crossing source boundaries error rather than synthesizing a location. Mapping
is opt-in: binding spans and converter/document errors use complete-document
coordinates; locator errors for this definition use trimmed-content coordinates.
Maps are not attached to the renderer metadata or serialized into HTML.

The WASM result owns a native composition and exposes `.html`, versioned
`.source_map` JSON, and JSON-returning mapping methods. Options are a typed
JavaScript discriminated union serialized at the boundary and validated in Rust.
No JavaScript parser or coordinate arithmetic duplicates native logic.

CSS bodies are skipped as raw text by shared plain-tag handling and metadata
discovery, wrapper tag lookup, directive-body matching, and code-sample
preprocessing. This prevents stylesheet strings from creating bindings, fake
definitions, or altered hydration counts. Converter scanners similarly retain
raw style elements; the TypeScript target escapes their literal representation,
including CR, without interpreting CSS as FAST syntax. CSS validation failures
now retain their separate CSS coordinates rather than claiming HTML positions.

`compose_f_template_styles(template_html, css)` inserts `<style>{css}</style>` as the first child of the inner `<template>` element of a single `<f-template>` definition, entirely in memory — no filesystem access, no `Locator` construction.

### Validation

1. `find_style_terminator(css)` rejects `css` containing a case-insensitive `</style` raw-text terminator sequence — the same HTML tag-name-boundary check used elsewhere in this crate (reusing `locator::is_html_tag_name_boundary` / `locator::starts_with_ascii_case_insensitive`), so that safe CSS content such as `content: "</stylesheet>"` is **not** falsely rejected. A match is only a real terminator when the byte after `style` is end-of-string, ASCII whitespace, `/`, or `>`.
2. `require_single_tag` (a small local helper built on `locator::find_html_start_tag`) verifies `template_html` contains exactly one `<f-template>` element — zero → `RenderError::MissingFTemplate`, more than one → `RenderError::MultipleFTemplates { count }`.
3. The same helper, bounded to the region between the outer tag's `>` and its matching `</f-template>` (found via `locator::find_html_end_tag`), verifies exactly one inner `<template>` element — zero → `RenderError::MissingInnerTemplate`, more than one → `RenderError::MultipleInnerTemplates { count }`.

### Composition

Once validated, the function locates the byte offset of the inner `<template>` tag's closing `>` (via `attribute::find_tag_end`) and builds the output by string concatenation: `template_html[..inner_tag_end]` + `"<style>"` + `css` + `"</style>"` + `template_html[inner_tag_end..]`. No re-serialization occurs, so the outer wrapper's attributes, the inner `<template>`'s attributes, any existing inner content, and any surrounding document content are preserved byte-for-byte.

The resulting string is valid `<f-template>` source: it can be written to a file and discovered by `Locator::from_patterns`, or fed directly to `locator::parse_f_templates`, and compiled through the shared lowering like any other template definition.

---


## Coverage and performance

Existing Rust rendering assertions compare typed, prepared and fresh-JSON
native requests, requiring byte-identical results before checking the
original literal assertions. Dedicated `native_artifacts.rs` tests qualify all
render targets, both marker formats, DSD selection, state/ownership/errors,
recursive graphs and malformed artifacts. These adapters are test-only.
Node tests enforce compiled output contracts and the shared performance corpus
baseline. Loaders reject unsupported schemas.
Browser fixtures hydrate native output. `bench:server` measures the Node native host;
its unique-host workload varies indexes, dataset values and inline styles to
exercise component plans rather than only byte-identical hosts.
Its CPU, memory and size measurement boundaries are documented in the package's
server-modules.md.

The separate Node [lifecycle workflow](../../packages/fast-build/docs/native-profiling.md#measure-reusable-handle-lifecycles)
measures artifact loading, first use and changing fresh-JSON requests against one
immutable handle, independently for Buffer and string delivery. It is measurement
coverage, not a new native API or demonstrated renderer speedup.

The `native-shadow-benchmark` example separately measures complete owned Rust
results through fresh-JSON and prepared-state boundaries. Its PowerShell runners
compare isolated source snapshots, alternate execution order and keep allocation
diagnostics separate from latency samples. Allocation requests are not copied-byte
or process-RSS measurements.
Its `load` pass separately times independent artifact construction from resident
bytes, excluding verification rendering and artifact destruction. Authored-host,
public-registry and reusable-repeat fixtures separate retained-plan size from
rendered output size.
Component-repeat workloads vary row count, property count and inline-style size.
Composite-style workloads exercise nested paths with one, four and five bindings,
including the fixed operand-reuse boundary.
Row-scoped and overlapping-alias variants qualify prefix reuse and its fallback.
Property-prefix workloads exercise four and twelve forwarded properties from
global or row-local palettes, overlapping aliases and 10,000-component scaling.
Optional-binding workloads distinguish absent root keys, missing descendants,
null roots and present values.
State-validation workloads render a small header while qualifying full parsing
of nested, wide and scalar payloads, with a decoded duplicate-key fallback.
The `-markers-v2` workload suffix selects the second hydration marker format.
Process-loop CPU includes verification and output destruction; render-call wall
time excludes them.
