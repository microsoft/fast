# Change Log - @microsoft/fast-build

<!-- This log was last generated on Wed, 16 Dec 2026 18:00:42 GMT and should not be manually modified. -->

<!-- Start content -->

## 0.26.0

Wed, 16 Dec 2026 18:00:42 GMT

### Minor changes

- Process explicitly declared local CSS image assets with original-source diagnostics and shared client/server output. (7559015+janechu@users.noreply.github.com)
- Expose filesystem-independent CSS resource analysis with authored source locations. (7559015+janechu@users.noreply.github.com)
- Process declared font-face assets with correct MIME types while preserving source fallbacks and font descriptors. (7559015+janechu@users.noreply.github.com)
- Support package-export HTML inputs with explicit publisher mapping, opt-in style placeholders, and shared prepared templates for conversion and SSR. (7559015+janechu@users.noreply.github.com)
- Add explicit asset manifest resolution with canonical paths and output protection. (7559015+janechu@users.noreply.github.com)
- Process declared image-set assets while preserving candidate syntax, hints, and browser selection. (7559015+janechu@users.noreply.github.com)
- Flatten explicitly declared local CSS imports with preserved conditions, resource bases, and actionable safety diagnostics. (7559015+janechu@users.noreply.github.com)

## 0.25.0

Mon, 14 Dec 2026 18:02:21 GMT

### Minor changes

- Add CEM-backed component metadata with type-contract refinement to FAST Convert. (7559015+janechu@users.noreply.github.com)

### Patches

- Preserve DOM event types and handler compatibility in converted TypeScript bindings. (7559015+janechu@users.noreply.github.com)

## 0.24.1

Sun, 13 Dec 2026 03:28:09 GMT

### Patches

- Resolve explicit execution-context parent paths during server rendering and template conversion. (7559015+janechu@users.noreply.github.com)
- Convert host-source bindings inside declarative repeats and preserve leading Unicode text. (7559015+janechu@users.noreply.github.com)
- Preserve client-only property bindings during server rendering and TypeScript conversion. (7559015+janechu@users.noreply.github.com)
- Support triple-brace content bindings in TypeScript template conversion. (7559015+janechu@users.noreply.github.com)
- Forward resolved composite attributes into child server state. (7559015+janechu@users.noreply.github.com)
- Preserve null-safe declarative data lookup in converted templates. (7559015+janechu@users.noreply.github.com)
- Reject unsupported FAST directive casing with authored diagnostics. (7559015+janechu@users.noreply.github.com)
- Preserve declarative element filters when converting slotted and children directives to TypeScript. (7559015+janechu@users.noreply.github.com)

## 0.24.0

Tue, 08 Dec 2026 23:41:36 GMT

### Minor changes

- Add per-render style context for request-scoped nonces throughout compiled native rendering. (7559015+janechu@users.noreply.github.com)

## 0.23.1

Mon, 30 Nov 2026 21:44:27 GMT

### Patches

- Reduce native plan allocations by sharing identical attribute variants. (7559015+janechu@users.noreply.github.com)
- Reduce repeated scanning of quote-free composite-attribute literals during native rendering. (7559015+janechu@users.noreply.github.com)

## 0.23.0

Wed, 25 Nov 2026 06:23:44 GMT

### Minor changes

- Add shared component-source resolution and explicit component configuration for build and conversion. (7559015+janechu@users.noreply.github.com)

### Patches

- Accelerate long escape-free text and attribute values during native rendering. (7559015+janechu@users.noreply.github.com)
- Avoid repeated large shadow allocations during native component assembly. (7559015+janechu@users.noreply.github.com)
- Avoid redundant output-budget checks when appending preflighted hydration markers. (7559015+janechu@users.noreply.github.com)
- Avoid a redundant validation traversal for unique-key native JSON state. (7559015+janechu@users.noreply.github.com)
- Reuse shared component property prefixes during native rendering. (7559015+janechu@users.noreply.github.com)
- Size native component scopes using bounded distinct property-root counts. (7559015+janechu@users.noreply.github.com)
- Reuse shared path prefixes when rendering native composite attributes. (7559015+janechu@users.noreply.github.com)
- Avoid duplicate object-root lookups when resolving native render bindings. (7559015+janechu@users.noreply.github.com)
- Reuse resolved composite attribute bindings during native server rendering. (7559015+janechu@users.noreply.github.com)
- Reduce per-component allocations during native server rendering. (7559015+janechu@users.noreply.github.com)

## 0.22.0

Thu, 19 Nov 2026 03:56:48 GMT

### Minor changes

- Supply prebuilt native renderers with automatic platform loading and explicit source-build overrides. (7559015+janechu@users.noreply.github.com)

## 0.21.0

Wed, 18 Nov 2026 06:21:31 GMT

### Minor changes

- Require native server rendering with source-built Node hosting, single-file JSON artifacts containing authored inputs and compiled plans, and Buffer-only requests with constructor-fixed options. (7559015+janechu@users.noreply.github.com)
- Omit redundant legacy shadowroot aliases in newly compiled standard DSD output while preserving all other markup and retained artifact bytes. (7559015+janechu@users.noreply.github.com)

### Patches

- Avoid temporary hydration-marker strings during bounded native rendering without changing HTML or error behavior. (7559015+janechu@users.noreply.github.com)
- Decode native artifacts directly into validated typed execution plans. (7559015+janechu@users.noreply.github.com)
- Avoid redundant native condition evaluation and static operand copies, and share component shadow tags. (7559015+janechu@users.noreply.github.com)
- Avoid preparing unreachable native artifact bodies and remove redundant compiler collections and ownership wrappers. (7559015+janechu@users.noreply.github.com)

## 0.20.0

Tue, 17 Nov 2026 07:11:45 GMT

### Minor changes

- Reuse persistent entry modules during CLI builds before parsing unchanged ordered authored sources, retaining caller-owned module bytes independently of request state and rendering options. (7559015+janechu@users.noreply.github.com)
- Add explicit fresh JSON render methods with full-graph validation to semantic server modules while preserving object and prepared-state APIs. (7559015+janechu@users.noreply.github.com)
- Prepare component assignments and composite attributes at module load to avoid per-render intermediates while preserving existing server assets. (7559015+janechu@users.noreply.github.com)
- Prepare immutable typed native operations and numeric references while preserving existing artifact schemas, rendering APIs and managed asset reuse. (7559015+janechu@users.noreply.github.com)
- Borrow native repeat and component state and add fully validated fresh JSON rendering without redundant state copies. (7559015+janechu@users.noreply.github.com)

## 0.19.0

Mon, 16 Nov 2026 04:58:49 GMT

### Minor changes

- Render stable semantic template plans with named operation fields and single component template references in fast-server-js and fast-server-native formats, and reuse persisted server assets until authored template inputs change. (7559015+janechu@users.noreply.github.com)
- Write native attribute and scalar values directly into bounded request-local output while preserving exact HTML and recoverable errors. (7559015+janechu@users.noreply.github.com)

## 0.18.0

Sat, 14 Nov 2026 05:37:38 GMT

### Minor changes

- Add immutable prepared-state snapshots for repeated JavaScript and native Rust rendering. (7559015+janechu@users.noreply.github.com)

### Patches

- Reduce server rendering allocations when escaping HTML output. (7559015+janechu@users.noreply.github.com)
- Compile path and lexical alias access plans and reuse request-local repeat frames. (7559015+janechu@users.noreply.github.com)
- Reduce generated code and rendering work for static template markup. (7559015+janechu@users.noreply.github.com)
- Reduce generated server code for repeated component shapes with instance-specific attributes. (7559015+janechu@users.noreply.github.com)

## 0.17.0

Thu, 12 Nov 2026 07:56:25 GMT

### Minor changes

- Introduce an API-breaking prerelease migration to shared server instructions for JavaScript and native Rust: replace source-rendering and prepared APIs, require JSON-shaped state, and regenerate artifacts with the deployed compiler. (7559015+janechu@users.noreply.github.com)

## 0.16.0

Tue, 10 Nov 2026 21:34:48 GMT

### Minor changes

- Add reusable render plans and portable, storage-neutral prepared templates with incremental preparation, bounded shared caching, snapshot retirement, selective DSD loading, and shadow fragments. (7559015+janechu@users.noreply.github.com)

### Patches

- Reduce rendering allocations by borrowing inherited component state and repeat values. (7559015+janechu@users.noreply.github.com)

## 0.15.0

Fri, 23 Oct 2026 03:53:29 GMT

### Minor changes

- Add inline and external stylesheet composition with generated fallback identities and original-source mapping, and preserve CSS as raw text. (7559015+janechu@users.noreply.github.com)
- Expose authored slot declarations and original source locations through native and WebAssembly APIs. (7559015+janechu@users.noreply.github.com)

## 0.14.0

Tue, 20 Oct 2026 19:01:10 GMT

### Minor changes

- Add structured error codes and authored HTML locations to build and conversion failures. (7559015+janechu@users.noreply.github.com)
- Expose authored UTF-16 source spans for each binding occurrence in parsed template metadata. (7559015+janechu@users.noreply.github.com)

## 0.13.0

Wed, 14 Oct 2026 02:56:20 GMT

### Minor changes

- Add nullable and boolean attribute semantics, typed converter exports, shadow-root fragments, and versioned binding metadata for plugin integrations. (7559015+janechu@users.noreply.github.com)

### Patches

- Improve renderer discovery performance for adjacent elements while preserving rendered HTML and hydration markers. (7559015+janechu@users.noreply.github.com)

## 0.12.0

Fri, 09 Oct 2026 21:33:43 GMT

### Minor changes

- Add fast convert --syntax=webui-framework-prerelease, which converts FAST's declarative syntax into the Microsoft WebUI Framework's own declarative runtime syntax: it transfers Shadow/Light DOM attributes from the outer <f-template> onto the inner <template>, requires a braced f-ref (converted to w-ref), and rewrites FAST's $e event argument to e. Unsupported f-slotted/f-children directives are stripped from the output with a printed warning instead of being preserved verbatim, and $c event context errors. convert_template/convert_template_with_options (Rust, WASM, and the fast convert CLI) now also report these warnings alongside the converted output. The existing webui-prerelease and fast-v3-ts targets are unchanged. (7559015+janechu@users.noreply.github.com)
- Add a markers_v2 option for emitting FAST Element 2.x indexed hydration markers. (7559015+janechu@users.noreply.github.com)

## 0.11.0

Thu, 01 Oct 2026 05:10:34 GMT

### Minor changes

- Add compose_f_template_styles for in-memory CSS composition into f-template definitions (7559015+janechu@users.noreply.github.com)
- Add optional template typing to client conversion. (7559015+janechu@users.noreply.github.com)
- Bundle microsoft-fast-convert's new convert_stylesheet API (CSS to FAST v3 TypeScript conversion). (7559015+janechu@users.noreply.github.com)
- Add batch template conversion and automatic creation of missing output directories. (7559015+janechu@users.noreply.github.com)

## 0.10.0

Wed, 29 Jul 2026 19:34:55 GMT

### Minor changes

- Add FAST declarative template conversion to the fast CLI. (7559015+janechu@users.noreply.github.com)

## 0.9.0

Thu, 25 Jun 2026 05:31:59 GMT

### Minor changes

- Add simulated streaming output for fast-build. (7559015+janechu@users.noreply.github.com)

### Patches

- Handle browser-valid whitespace in f-template wrapper tags. (7559015+janechu@users.noreply.github.com)

## 0.8.0

Wed, 24 Jun 2026 20:34:51 GMT

### Minor changes

- feat: auto-escape code samples inside `<code>` elements during SSR — braces (`{`/`}`) everywhere and the angle brackets of FAST directive tags (`<f-when>`, `<f-repeat>`) — so literal binding-like text and directive syntax render correctly while real HTML/custom elements inside `<code>` remain live DOM elements. Also exposes a new `escape_code_samples(html)` WASM export so build-time tooling can apply the same escape to author HTML that is injected into a rendered page outside the normal render pipeline. (7559015+janechu@users.noreply.github.com)

## 0.7.0

Thu, 21 May 2026 00:04:58 GMT

### Minor changes

- feat: propagate host attributes from inner <template> of <f-template> onto the rendered host element opening tag during SSR (static, {{expr}}, and ?name="{{expr}}" bindings; author-provided host attributes win on conflict; client-only attribute prefixes @, :, f-ref, f-slotted, f-children are skipped) (7559015+janechu@users.noreply.github.com)

## 0.6.0

Fri, 01 May 2026 00:15:38 GMT

### Minor changes

- feat: propagate shadowroot attributes (7559015+janechu@users.noreply.github.com)
- feat: allow fast-build rendering without state; omitted CLI state no longer probes state.json (7559015+janechu@users.noreply.github.com)

## 0.5.0

Thu, 30 Apr 2026 17:21:11 GMT

### Minor changes

- feat: change default attribute-name-strategy from none to camelCase (7559015+janechu@users.noreply.github.com)

## 0.4.0

Fri, 17 Apr 2026 00:26:37 GMT

### Minor changes

- feat: add --config option for loading build options from a JSON configuration file (7559015+janechu@users.noreply.github.com)
- feat: add attribute-name-strategy configuration option to the CLI and WASM renderer (7559015+janechu@users.noreply.github.com)

## 0.3.2

Fri, 10 Apr 2026 00:21:15 GMT

### Patches

- docs: update fast-build README to match fast-element style and clarify testing purpose (7559015+janechu@users.noreply.github.com)

## 0.3.1

Thu, 09 Apr 2026 00:05:34 GMT

### Patches

- fix: support .length property access on arrays in template expressions (7559015+janechu@users.noreply.github.com)
- fix: parse JSON array and object literals in HTML attribute values (7559015+janechu@users.noreply.github.com)

## 0.3.0

Wed, 08 Apr 2026 00:19:56 GMT

### Minor changes

- feat: root custom elements receive full entry-level state via render_entry_with_locator (7559015+janechu@users.noreply.github.com)
- feat: strip state-passing {{binding}} attributes from root custom element opening tags when rendering entry HTML (7559015+janechu@users.noreply.github.com)

## 0.2.0

Tue, 07 Apr 2026 00:50:48 GMT

### Minor changes

- feat: convert dataset.X attribute names to data-X in SSR renderer (7559015+janechu@users.noreply.github.com)

### Patches

- fix: support .length property access on arrays in template expressions (7559015+janechu@users.noreply.github.com)
- fix: strip @event binding attributes from rendered HTML; attribute values are always strings unless a {{binding}} expression is used; property binding keys preserve their original casing (7559015+janechu@users.noreply.github.com)

## 0.1.2

Sat, 04 Apr 2026 00:22:26 GMT

### Patches

- fix: account for tags without attributes (7559015+janechu@users.noreply.github.com)

## 0.1.1

Fri, 03 Apr 2026 00:07:06 GMT

### Patches

- Parse f-template name attribute in JS locator; add DESIGN.md to @microsoft/fast-build (7559015+janechu@users.noreply.github.com)
