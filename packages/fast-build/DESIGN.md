# Design - @microsoft/fast-build

**Dependency policy:** FAST packages must remain free of regular npm dependencies.
Development, peer and optional dependencies are separate.

## Build and execution ownership

Node source integrations use the exported resolver and
[canonical component-source contract](./docs/component-sources/DESIGN.md).
Build and Convert consume the same explicit `components` array as Test Harness;
operation-specific requirements do not create another discovery schema.

Package template resolution uses config-anchored Node `createRequire().resolve`,
respecting public exports and active require conditions. Existing bare local
files retain precedence. Package metadata is located through Node's API and
reported with selected HTML as dependencies, without executing component modules.
`prepareComponentTemplate` delegates publisher selection, explicit outer-name
mapping, and opt-in standalone style-placeholder removal to pure Rust/WASM.
It returns conversion HTML and registry definitions together with original-file
diagnostic rebasing. Build, native artifact generation, and source-first adapters
consume that same preparation; CSS delivery remains a separate decision.

The same module exposes `resolveAssetSources` for exact, config-relative asset
manifests. It retains canonical/lexical aliases, validates regular files and
optional output-tree exclusions, and performs no content processing or discovery.

Pure CSS resource analysis is exported by the converter WASM as
`analyze_stylesheet`. The Rust implementation uses an internal tokenizer and owns token
decoding, construct classification, import conditions, and UTF-16 provenance.
Node integrations own manifest selection and file loading; analysis does not
change the literal CSS-to-TypeScript conversion path.

`css-assets.js` fulfills the Rust `CssAssetProcessor` resolve/read requests using
Node-owned manifest validation, canonical URL matching, and byte-preserving
base64 transport. Rust owns MIME selection, preservation policy, diagnostics,
request-local payload caching, data-URI construction, and source replacements.
The adapter tracks used lexical/canonical files without choosing SSR delivery.
Component conversion preflights the complete output batch and protects asset
inputs before any generated file replacement.
Image-set candidates reuse the same replacement path while preserving string
versus URL syntax and all surrounding selection metadata.
Font-face references select font-specific MIME types through that same path;
source order, local fallbacks, hints, and descriptors are untouched.
Explicit `css.inlineImports` processing is driven by Rust-owned canonical frames;
Node fulfills their asynchronous stylesheet reads and retains one resolved manifest.
Rust uses active chains rather than global import deduplication and shares encoded
asset payloads within one processor. Imported UTF-8 charset declarations are removed;
layer wrappers remain outside supports/media wrappers. Namespace scope changes,
retained-import ordering changes, and unresolved imported relative URL bases
fail rather than silently changing CSS semantics.

Browser conversion accepts CEM-backed component metadata through `--cem`, without
changing the component-source identity contract. The reusable `deriveMetadata`
adapter from `cem.js` normalizes a manifest once into `ComponentMetadata` entries
keyed by tag name.
Only type contracts have a consumer; attributes, events, slots and CSS do not
gain behavior here. The CLI projects narrow language-independent `TypeContracts`
into Rust, which owns validation and per-receiver path refinement.
CEM is the CLI's only component metadata input and is protected from output
replacement. Supplying or configuring `cem` opts into trusting its supported
type guarantees; without CEM, output remains null-safe. The adapter reads a conservative
type-text subset and local class references without loading modules.
Standard CEM lacks field requiredness, so unknown presence guarantees retain
guards. Defaults never prove nullability/presence; source-type
imports remain annotations only. See the [component metadata guide](./docs/component-metadata.md).

Native event argument typing belongs to the Rust TypeScript converter. It selects
DOM event maps from element tags and namespaces and emits an erased conditional
lookup with an `Event` fallback.

`server.js` exposes build-time `compileServerArtifact` and
`writeServerArtifact`. Compiler WASM delegates HTML parsing, metadata validation,
expression lowering and artifact serialization to Rust. The resulting UTF-8 JSON
is `fast-server-native` semantic schema 3, normally persisted as `server.artifact.json`.
It contains literal writes, named templates, typed operands and symbolic component
references, not source to evaluate. There is one compiler and one native executor.

`native-host.mjs` resolves an installed platform Node-API addon by default;
an optional caller-supplied path selects a custom addon.
The required Node execution backend delegates to the crate's fresh-JSON methods;
it has no compiler/WASM, browser or template-parser request dependency.
The parent npm package includes the facade, types and source-build script, not
crate sources. Exact-version optional dependencies provide platform binaries.
The six targets cover macOS and Windows x64/arm64, plus Linux glibc x64/arm64.
Native package names use `@microsoft/fast-build-<platform>-<architecture>`.
Resolution distinguishes OS, architecture and Linux libc, validates package/build
identity, and uses Node package resolution rather than the working directory.
Unsupported hosts, missing packages and incompatible addons fail closed.
Loading performs no network download, Cargo invocation or backend fallback.
The repository package build builds WASM and the local addon. Rust-only/WASM
compilation does not enable the `node-host` Cargo transport feature.

The facade accepts only unshared Buffers, checking their intrinsic backing store
before native reads. Proxies and shared artifact/state bytes are rejected.
Constructor options are validated without invoking accessors and copied once.
The immutable program retains decoded native operations and fixed render policy.
Each request directly parses owned JSON state, validates the complete graph,
executes with fresh scopes/budgets, and returns independently owned UTF-8 bytes.
An optional final `NativeRequestOptions` argument carries `style: { nonce }`.
The facade validates nested own data properties without application
getters/serializers; the addon creates per-call native options without retaining
request values on the program. Constructor policy stays fixed.
Unique-key JSON requests accumulate bounded depth/value counts on the active
parser stack and check them after complete parsing instead of traversing again.
Any duplicate decoded key selects final retained-tree validation, preserving
replacement semantics and parse-error precedence. No shape metadata persists in
the request graph or prepared snapshots.
napi-rs transfers output ownership and handles finalization; no handwritten unsafe
buffer transfer or shared request scratch is used.
See the [host contract](./docs/native-node-host.md).

## Native plans and requests

Native compilation and conversion reject unsupported FAST directive casing with
authored diagnostics, rather than normalizing HTML spellings. Compiler/CLI
negative fixtures cover rejected source; the existing shared declarative browser
fixtures retain lowercase directives in both template modes.

Explicit `$c` paths are resolved by the native execution-context module instead
of JSON-key lookup. Host parent-data paths retain frame overrides without
materializing host objects; synthetic context prefixes do not participate in JSON-prefix
reuse. Event and context objects are client-only.

The stable wire schema is independent of private execution layout and compiler
fingerprints. Components refer to complete DSD templates; optional host-default
metadata derives host wrappers without duplicating shared content. Loading
validates wire fields as it decodes them directly into typed execution operations,
resolves names to private body and component indices, and decodes operands and
paths. Even unreachable operations are validated. No intermediate JSON IR or
separate IR-validation traversal is constructed; the transient wire JSON is dropped.
Artifact storage is immutable and Rust `Send + Sync`.
After complete decoding and validation, preparation retains only bodies reachable
from the entry and every public component host/shadow root, including skipped control-flow
branches and directly referenced complete DSD templates. Private indices are
compacted without changing execution budgets or wire names.

Identical plain/hydrated tag attributes and entry/ordinary host attributes share
one decoded list within each operation. The primary is validated before comparison;
differing alternatives are decoded independently. Execution borrows the primary
when no alternate is retained. Synthesized public hosts use the same representation,
without global interning, reference-counted lists or request-state caching.
The [attribute-sharing measurements](./docs/native-attribute-sharing-benchmark.md)
qualify retained-plan savings and constructor/request trade-offs separately.

Static lowering coalesces adjacent literal writes and invariant tags only when
hydration cannot change their bytes. Dynamic attributes, host defaults, DSD
selection and hydration counts retain executable boundaries. The standard
DSD serializer selects nonempty authored `shadowrootmode`, defaulting to
`"open"`; other forwarded attributes retain their serialization.

Style composition runs before template compilation/conversion. A dedicated
`server_ir/styles.rs` lowering hook handles style tags without adding style policy
to ordinary attributes, component resolution or DSD serialization. Request nonce
emission is explicitly selected by the per-call `style` context; composition and
conversion never embed its request value.

Compiled style opening tags retain optional nonce operations even without state
bindings. A request nonce fills only missing nonce attributes; emitted authored
nonces remain unchanged. When a bound nonce is omitted, the request nonce can
supply the fallback. Without a request nonce, existing serialization is preserved.
Schema-3 attribute operations resolve the nonce through the shared
Rust executor without adding hydration bindings.
Invalid used request values fail with `invalid-options`. Attribute escaping
and output limits use the existing bounded writer; literal HTML is never reparsed.
Composed inline styles, including identified adopted-delivery SSR fallbacks,
use the same operations throughout nested component execution. Browser replacement
attachment, hydration ordering and fallback retention are application-owned.

Request paths preserve lexical alias precedence, own-null masking, array lookup,
dataset replacement and parent fallback. Shadows/defaults reset repeat scope;
caller light DOM retains it. Borrowed native operands and copy-on-write dataset
overlays avoid cloning input graphs and immutable artifact literals.
Object-root resolution probes the first key once; a present key masks fallback
even when a later segment is missing or null. Conditions
short-circuit after complete state/artifact validation, without changing step
accounting. Elements reuse their resolved component's DSD opening and canonical
closing tags.
Component scopes keep up to four property overrides inline; larger scopes use a
request-local map. Single-brace client-only property paths do not contribute
overrides; double-brace properties still forward server state. Both representations
borrow names and values where possible and release their storage before returning.
Composite attribute values prepare validated interpolation parts for child-state
forwarding. Native execution resolves these before constructing child overrides,
without including them in the direct-path prefix optimization.
Prepared counts distinguish property roots for each name strategy, including
grouped datasets and name collisions. Counts are capped at 16 and larger scopes
reserve that bounded hint lazily, avoiding repeated early map growth.
Validated elements prepare common prefixes across their path-valued properties,
excluding static values. Reusable prefixes resolve once against incoming state;
suffixes borrow the resolved value through shadow/default rendering. All enclosing
loop aliases participate in the overlap guard, and overlong prefixes retain
independent lookup. Missing operands still insert own-null overrides, property
step charges stay unchanged, and dataset target initialization retains its
independent incoming-state lookup.
Escaping writes spans directly to bounded output. Inputs of at least 64 bytes
skip escape-free prefix words with a portable filter, then retain scalar matching
from the first possible match. UTF-8 span and sink-error boundaries are unchanged;
short inputs retain scalar scanning, without scratch allocations.
Composite-attribute literals are classified during native loading: quote-free
literals append directly, while literals containing quotes retain span-wise quote
replacement. Existing entities, output limits and late-binding suppression are
unchanged, and no expanded literals or request-local caches are retained.
Finite JSON numbers preserve
binary64 round trips and decimal output
spelling; negative zero normalizes to zero.
Composite attributes preflight every binding before writing output. Their first
four resolved operands are reused from bounded stack storage; further operands
are resolved again. This preserves late-null suppression and exact output limits
without cloning input graphs or retaining request scratch.
Validated plans also prepare a common-prefix length for composite bindings.
Execution borrows that prefix once per attribute; overlapping longer aliases
retain full-path resolution to preserve lexical precedence.
Hydration markers likewise append literals and stack-formatted indices directly.
Whole-marker byte-budget preflight preserves failure boundaries without a
per-marker temporary string or retained request scratch. Reserving the checked
total before span emission gives the output buffer bulk-append capacity growth.
Those preflighted spans append directly to the reserved buffer; other output
writes retain their individual budget checks.
Component shadows are evaluated before host attributes. Shadows of at most 4 KiB
retain a bounded split/append path; larger shadows are reordered with the
host/DSD opening in the same UTF-8 output String. Temporary budget accounting
charges the pending shadow at its original append point, preserving error order
and byte limits. Reordering moves the smaller span, using 256-byte stack scratch
or a temporary heap copy for larger spans; empty shadows require no move.
No output capacity or scratch storage persists between requests.

Native state is limited to depth 64 and one million values. Execution permits
128 nested body calls, with default one-million-step and 64 MiB output budgets.
Invalid state, missing definitions and budget failures return recoverable codes,
without partial output or changing later requests. Budgets reset per request.
Applications own ingress/concurrency limits, addon deployment, artifact activation
and in-flight lifetimes.

Rust hosts additionally expose typed `JsonValue` and immutable `PreparedState`
entry/template/host/shadow methods on the same executor. Typed calls validate and
normalize a copy; fresh JSON calls deserialize directly into owned request storage;
prepared calls borrow a validated `Arc` snapshot. Node uses the fresh JSON boundary.

## Persistent artifact writer

`writeServerArtifact` persists one envelope containing canonical `inputs` and a
compiled `program`, without a compiler hash or encoded output copy. Raw source
texts are sorted with duplicate texts retained; definitions are parsed only on
misses. Structured metadata excludes derived binding/source-location data.
Unchanged embedded inputs retain artifact bytes/timestamps without loading WASM.
Missing artifacts recompile. Changed inputs require overwrite permission; malformed
envelopes and unsupported versions fail closed. Input comparison is not an
independent check that a valid program was generated from those inputs.

Exclusive output locks and flushed sibling staging files protect publication
through one atomic rename. Failure before publication leaves the previous artifact
untouched. `includeBytes` returns owned bytes captured under the lock so callers
never reopen a path after another writer can replace it.

## CLI

`fast build` uses automatic platform-package resolution unless `--native-addon`,
configured `native-addon`, or `FAST_NATIVE_ADDON` selects a custom addon.
It compiles or reuses a native artifact, passes original
state-file bytes to native validation, renders complete HTML and writes the result.
Omitted state becomes UTF-8 `{}`; supplied state must exist. Unknown build options
fail. Config paths are relative to the config file and CLI paths to CWD.

`--server-artifact=generated/page.json` retains entry/registry preparation
independently of state, HTML output and rendering options. Managed artifact,
and lock paths must not overwrite authored input or output HTML.
Each build renders the writer-owned snapshot, not a reopened shared path.

`fast convert --syntax=server-native` compiles a named registry into one JSON
artifact, defaulting to `server.artifact.json`. Its entry is empty; consumers select a
named host or shadow. Empty/duplicate registries, wildcard output paths and
browser TypeScript options fail. Browser conversion remains in the independent
converter crate.

## Files and measurement

| File | Role |
|---|---|
| `server.js` / `server.d.ts` | Native artifact compilation, persistence and build-time types |
| `native-host.mjs` / `native-host.d.ts` | Platform-package/custom Node addon loading and Buffer-only request boundary |
| `build-native-host.mjs` | Source-build, Cargo receipt selection and standard `.node` addon copy |
| `bin/fast.js` | CLI/configuration, explicit component adapters and file I/O |
| `build-wasm.cjs` / `wasm/` | Build-time compiler/converter bindings |
| `test/` | Frozen HTML, CLI/cache, native ownership, worker and deployment contracts |
| `test/performance/` | Fresh-process native execution measurements and output checks |

Benchmark report version 3 separates compiler loading, compilation, input setup,
artifact reading, addon/program loading, first rendering, warmup and warm rendering.
Primary warm samples include JSON Buffer validation/parsing, native execution and
owned Buffer output. String-delivery samples include decoding inside each timed
request. Output verification and file writing are outside render timers.
Reports include CPU, observed warm-loop GC, memory and source artifact sizes.
Child compile caches are disabled; optional CPU profiles persist outside temporary
inputs. `--workloads` selects exact workload names without changing their definitions.
Reports identify the source checkout, addon hash and per-workload artifact hashes;
checkout identity alone is not proof of how an external addon was built.

The separate `test/performance/native-lifecycle.mjs` runner accepts precompiled
artifacts and ordered state/expected-output files without importing the compiler.
`prepare-native-lifecycle.mjs` measures source reading, compiler loading,
compilation and artifact writing separately, without rendering.
Each sample and output boundary gets a fresh process and one program handle;
first use precedes warm requests that cycle through distinct state bytes.
Buffer and complete-string delivery warm independently. This lifecycle coverage
does not redefine report-version-3 benchmark workloads or establish a renderer
speedup. See the [lifecycle workflow](./docs/native-profiling.md#measure-reusable-handle-lifecycles).

The crate's shadow-output microbenchmark complements these Node measurements with
fresh-JSON and prepared-state complete-owned-String boundaries. Isolated source
comparisons alternate execution order and separate allocator diagnostics from
timing; requested live heap bytes do not measure RSS or bytes copied.
Its component-repeat cases vary row count, property count and inline-style size;
the Node `componentRepeats` workload exercises the same wide-component shape
through owned Buffer and string delivery.
The `compositeStyles` workload measures repeated nested-path bindings in inline
styles; corresponding Rust cases cover one, four and five bindings. See the
[operand-reuse benchmark](./docs/composite-attribute-benchmark.md) for measured
comparisons.
The [prefix-lookup benchmark](./docs/native-prefix-lookup-benchmark.md) qualifies
shared-prefix reuse, row-scoped bindings and overlapping-alias fallback.
The `optionalBindings` workload exercises absent optional root keys; corresponding
Rust cases also cover missing descendants, null roots and present values. See the
[root-lookup benchmark](./docs/native-root-lookup-benchmark.md) for comparisons.
The [marker-append benchmark](./docs/native-marker-append-benchmark.md) qualifies
whole-marker preflight with direct span appends across both marker formats.
The `deepShadows`, `staticShadows` and `bindingShadows` workloads match the Rust
nested-shadow fixtures. `shadowOpening*` varies the smaller-side stack/heap path
and empty shadows; see the [assembly benchmark](./docs/native-shadow-assembly-benchmark.md).
The `componentScope*` and `componentDataset*` workloads exercise inline roots,
bounded map sizing and grouped fields; the
[scope-sizing benchmark](./docs/native-scope-sizing-benchmark.md) records comparisons.
The `propertyPrefixGlobal*`, `propertyPrefixRow*` and
`propertyPrefixAliasFallback*` workloads qualify shared component-property
prefixes at inline and map-backed scope sizes; the
[property-prefix benchmark](./docs/native-property-prefix-benchmark.md) records
four-boundary comparisons and scaling.
The `stateValidation*` workloads qualify unique-key parsing and decoded
duplicate-key fallback for nested, wide and scalar state; see the
[state-validation benchmark](./docs/native-state-validation-benchmark.md).
The `escapePrefix*` workloads vary long escape-free ASCII/Unicode prefixes,
late escapes, early/dense escapes and conservative-filter fallback; see the
[escape-prefix benchmark](./docs/native-escape-prefix-benchmark.md).

`profile:server` runs additional instrumented diagnostic passes after ordinary
measurements, with separate load, Buffer, string and fixed-buffer decode profiles.
V8 Inspector captures each phase independently. Optional macOS `sample` or Linux
`perf` subprocesses sample only the current worker PID and must exit successfully;
missing tools and permission failures propagate rather than silently falling back.
Load diagnostics repeat file reads and program construction, with explicit GC every
16 constructions to bound unreported native class allocations. They are not cold
filesystem-cache measurements. Phase reports include CPU, process memory, output
hashes and paths to retained profiles. Process RSS includes allocator-held pages,
and native samplers can include setup/tail activity. These are diagnostics, not
assumed universal performance guarantees; the [profiling guide](./docs/native-profiling.md)
defines their interpretation.

## Template loading — `parseFTemplates`

Parsed definitions now include versioned binding metadata. The JavaScript layer
retains these fields while removing only `name` to form the keyed render map;
binding discovery and version validation remain Rust-owned. Each generated
definition has `formatVersion: 1`; renderer entry points reject explicit
incompatible versions while accepting legacy unversioned definitions.
`bindings` describe syntax/lexical scopes with explicit unknown state types
and optionality, not an inferred application schema.

Every binding occurrence now includes an authored `span` with inclusive `start`
and exclusive `end` positions. Offsets are zero-based UTF-16 code units; lines
and UTF-16 columns are one-based. CRLF counts as one break, while lone CR and LF
also start a new line. Spans cover trimmed expressions (the iterable for repeats)
in the complete input to `parse_f_templates`, including document prefixes, rather
than the returned trimmed content. Existing lexical scopes and raw attribute
entity spelling are preserved.

Location discovery remains Rust-owned. The CLI retains spans with the rest of
the binding metadata; no expression search or JavaScript coordinate conversion
is needed. Format version 1 remains compatible: renderers do not consume spans
and continue accepting older records without them. Authored diagnostics require
metadata carrying spans.

Plugins compile native artifacts and call `renderShadowJson` on a loaded
program for resolved component-state JSON. The owned UTF-8 fragment includes
DSD but does not synthesize caller-owned host/light DOM.

The additive `extract_template_slots(html, templateName)` export returns JSON
`TemplateSlot` records (`name`, `line`, `column`) from the original complete HTML,
without composing CSS, escaping code samples, or rendering. Rust owns HTML
tokenization, tree construction, namespaces, entity decoding, selection, and
coordinate conversion; JavaScript has no duplicate parser. Only this analysis
path uses the standards parser; `parse_f_templates` and rendering keep their
existing scanners and format-version behavior.

Selection requires one case-sensitive decoded definition name and one direct
HTML template child. Slots retain authored order/duplicates and one-based
line/UTF-16-column locations at `<`. Ordinary nested templates and FAST
conditional/repeated bodies are inspected once without state evaluation.
Nested definitions and templates marked with `shadowrootmode`
are excluded as separate authored scopes. HTML integration points are traversed,
but foreign-namespace slots are excluded. HTML error recovery is permitted;
scripts never run, and `noscript` uses scripting-enabled tokenization.

Invalid or ambiguous selection throws the existing structured errors rather
than returning `[]`; only a valid slot-free component returns an empty array.
Plugins pass original source before style composition or other transformations
and retain its file association. The API cannot infer original coordinates from
already-transformed input. See the package README for the complete discovery
and failure contract.

The CLI loads only declared component HTML files and uses Rust metadata to
verify that each contains exactly one definition matching its `tagName`:

```html
<f-template name="my-button">
    <template>
        <button>{{label}}</button>
    </template>
</f-template>
```

- The `name` attribute value becomes the element name key in the templates map.
- The inner content of the `<template>` child element becomes the raw template string sent to the compiler.
- Authored `shadowroot`-prefixed attributes on `<f-template>` become `shadowrootAttributes` metadata applied to the emitted Declarative Shadow DOM `<template>`.
- Any attributes declared on the inner `<template>` element become `hostAttributes` metadata (parallel to `shadowrootAttributes`). The compiler merges these onto the rendered host element opening tag, with author host attributes winning on conflicts. See the [`microsoft-fast-build` DESIGN.md](../../crates/microsoft-fast-build/DESIGN.md) for the full propagation rules (client-only attrs are skipped, `{{expr}}` / `?name="{{expr}}"` are resolved against the element's child state, etc.).
- The Rust parser follows browser tag boundaries for the `<f-template>` and inner `<template>` wrappers, including ASCII whitespace before `>` in opening and closing tags.

### Helpers

| Function | Role |
|----------|------|
| `readComponentTemplate(component)` | Calls `wasm.parse_f_templates` and validates the explicit identity while retaining authored source and complete definition metadata. |

The `<f-template>` parsing logic lives exclusively in the Rust crate (`locator::parse_f_templates`) and is exposed via the `wasm.parse_f_templates` WASM export. The JS layer only handles warnings and file I/O; it contains no duplicate parsing logic.

---

## Browser converter output rules

The Rust expression parser defines the TypeScript target's restricted grammar.
Node does not normalize or expand paths. Numeric/dashed segments, brackets,
and authored optional chaining remain unsupported; substring validation also
applies inside quoted literals. Consumer restrictions are documented in the
[expression subset guide](./docs/template-expressions.md).

`fast convert` accepts target `syntax` and explicit `components`. The resolver
validates paths and derives output filenames from tag names. TypeScript output
imports the configured class with a derived type-only module specifier and
annotates template/style exports with FAST types.

Rust's TypeScript target lowers `f-slotted` and `f-children` element filters into
node-observation options and imports `elements` only when used. Node passes
authored directive values through without parsing or evaluating filter text.

| Syntax | Output extension | Default suffix |
|--------|------------------|----------------|
| `webui-prerelease` | `.html` | `.webui.html` |
| `webui-framework-prerelease` | `.html` | `.webui-framework.html` |
| `fast-v3-ts` | `.ts` | `.template.ts` |

Rust's metadata supplies HTML target suffixes. TypeScript generation also
converts configured CSS into `<tagName>.styles.ts`. Native registry conversion
instead writes one artifact and treats generation fields as metadata.

Before conversion, the CLI validates that:

- The selected syntax is supported.
- At least one component is provided.
- The output extension matches the selected syntax.
- The output path is not a directory.
- An existing output file is only replaced when `--overwrite` is present or
  config contains `"overwrite": true`.

The output parent directory is created automatically. Canonical path checks
repeat after creation to detect newly materialized aliases. Conversion and
overwrite checks finish across the entire batch before publication through
sibling temporary files and renames. Symlink/non-regular outputs are rejected;
stale outputs are not removed.

The converter WASM exposes `convert_template(template: string, syntax: string)`
and `convert_template_with_options(template: string, syntax: string,
typeSource?: string, typeSourceImport?: string, typed?: boolean)`. Both return
a `ConvertResult` with `output: string` and `warnings: string[]` getters.
`convert_syntax_metadata(): string` supplies target metadata. Component conversion
passes `className`, the derived import, and explicit typing to
`convert_template_with_options`; conversion results are freed after copying output
and warnings. Rust owns syntax validation and conversion. Node owns configuration,
source association, resolution, and publication, never a duplicate HTML parser.

---

## Node test modules

Node tests use explicit ES modules named `*.test.mjs`. The `test:node` script
passes a quoted recursive glob to Node, so new tests are discovered without
editing a filename list and shell expansion does not vary across platforms.
CommonJS preload and WASM adapter helpers retain `.cjs`; published entry points
keep their existing module formats.

## Converter fixture validation

Converter fixture inputs live under `test/fixtures/convert/`. Each fixture
directory includes a committed `fast-convert.config.json`, and the fixture tests
run `fast convert` from those directories without `--config` to verify default
config discovery. The fixture configs write generated output to
`test/.fixture-output/`, which is created and removed by the fixture test so
converted `.html` and `.ts` outputs are not checked in. The
`test:fixtures:convert` package script runs the fixture-only validation, and
`test:node` includes it so CI validates both `webui-prerelease` and
`fast-v3-ts` through the real `fast convert` CLI. CLI-level coverage of
`webui-framework-prerelease` (including its strip-with-warning behavior for
`f-slotted`/`f-children`) lives in `test/config.test.mjs` rather than the shared
fixture, since it exercises a stricter grammar than `supported.html` is written
against.

Companion TypeScript checking covers `supported.html`, which combines multiple
differently-named `f-ref`/`f-children`/`f-slotted` directives — the exact shape
that broke standalone type-checking once a real `TSource` is supplied (see
[`microsoft-fast-convert` DESIGN.md](../../crates/microsoft-fast-convert/DESIGN.md#explicit-tsource-generic)).
It writes a companion `fixture-card.ts` element type and type-checks the
generated `.template.ts` output against it with the TypeScript compiler API
(`typescript.createProgram` / `getPreEmitDiagnostics`), asserting zero
diagnostics, plus a negative case asserting a mismatched directive property name
does fail to type-check. This test uses its own `test/.fixture-output-type-source/`
directory, separate from `test/.fixture-output/`, because Node's test runner
runs test files concurrently and `convert-fixtures.test.mjs` clears the shared
`.fixture-output/` directory between its own tests.

---


## Diagnostics and qualification

Compile failures preserve structured codes, authored UTF-16 coordinates and
template names. Malformed skipped bodies fail during compilation.
Runtime invalid state/options return native error codes; a present non-array repeat
throws `repeat-not-array`. Runtime value errors need not carry source coordinates.
Build-tool composition mappings remain independent of request execution.

Frozen output hashes provide regression contracts. Rust rendering assertions run
on typed, prepared and fresh-JSON native requests through test-only adapters,
retaining their original expected bytes.
Dedicated native tests cover immutable cross-thread reuse, all render APIs,
DSD/marker selection, recursive definitions, state and malformed-artifact failures. Vite integration builds and
relocates native JSON, then renders without authored inputs or compilation.
The benchmark reports addon/program loading, first rendering, warm CPU/wall time, process
memory/GC, source bytes and output hashes. Its unique-host workload varies static
instance attributes to exercise component plans. See server-modules.md for the current
benchmark command and measurement boundaries.
