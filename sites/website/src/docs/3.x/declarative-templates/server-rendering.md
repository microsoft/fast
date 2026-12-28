---
id: declarative-server-rendering
title: Rendering and Hydration Reference
layout: 3x
eleventyNavigation:
  key: declarative-server-rendering3x
  parent: server-side-rendering3x
  title: Rendering and Hydration Reference
  order: 4
navigationOptions:
  activeKey: declarative-server-rendering3x
description: Learn how to render declarative FAST templates on the server and hydrate them on the client.
keywords:
  - server-side rendering
  - SSR
  - hydration
  - fast-build
  - declarative shadow DOM
  - prerendering
---

{% raw %}

# Rendering and Hydration Reference

One of the core benefits of FAST's declarative HTML templates is stack-agnostic server-side rendering. Because `<f-template>` markup is standard HTML with binding expressions — not JavaScript — any server technology can render the initial page without running the FAST Element client runtime.

For a runnable example, start with
[Prerender a Page](/docs/3.x/server-side-rendering/prerendering/), then
[convert](/docs/3.x/server-side-rendering/converting-templates/) or
[lazy-load](/docs/3.x/server-side-rendering/lazy-loading/) the browser templates.
Use this reference for request-time rendering, the HTML output contract, and
hydration diagnostics.

The FAST Element client runtime remains browser-only. Servers emit HTML and
hydration markers; the browser `Window` parses Declarative Shadow DOM, defines
custom elements, runs `enableHydration()`, and processes reactive updates with
browser scheduling APIs such as `requestAnimationFrame`.

## Native artifact compilation

If you also convert the templates with `fast-v3-ts`, author expressions within
the [TypeScript conversion subset](https://github.com/microsoft/fast/blob/main/packages/fast-build/docs/template-expressions.md).
Use identifier-based dot paths such as `user.name`; numeric/dashed path segments,
bracket access, and authored optional chaining are not supported by conversion.
Its early validation also rejects `?.`, `[`, `]`, and `=>` inside quoted strings.
These are conversion constraints, not a claim that browser declarative parsing
or native SSR uses the same grammar or comparison semantics.

Converted data bindings are null-safe when no CEM is supplied or configured.
For `fast-v3-ts`, supplying `--cem` opts into refinement using its supported
type guarantees. Receivers need a known type and explicit
non-null/non-optional guarantees; defaults never establish those guarantees.
The reusable `deriveMetadata` adapter in `@microsoft/fast-build/cem.js`
leaves field presence unknown
where standard CEM cannot prove it. See the
[component metadata guide](https://github.com/microsoft/fast/blob/main/packages/fast-build/docs/component-metadata.md)
for CEM, CLI, Rust, and WASM usage. These options do not change SSR output.

Compile trusted templates during the application build:

```js
import { writeServerArtifact } from "@microsoft/fast-build/server.js";

writeServerArtifact(
    "./generated/server.artifact.json",
    {
        entry: '<my-card title="{{title}}"></my-card>',
        templates: { "my-card": "<h2>{{title}}</h2>" },
    },
    { overwrite: true },
);
```

`compileServerArtifact(entry, templates)` returns a fresh `Uint8Array` for
in-memory compilation. `writeServerArtifact` creates parent directories and
persists authored `inputs` and the compiled `program` together in one artifact.
Both are build-time JavaScript APIs backed by the Rust/WASM compiler.
Do not import the compiler into the request dependency graph.

## Native Node execution

Install `@microsoft/fast-build` on the deployment target with optional dependencies
enabled. On supported targets, npm supplies the exact-version prebuilt renderer;
ordinary consumers need no Rust installation, source checkout or addon path.
Requires Node >=22.18.0 and a native-addon-capable Node runtime.

```js
import { readFileSync } from "node:fs";
import { loadNativeHost } from "@microsoft/fast-build/native-host.mjs";

const Program = loadNativeHost();
const program = new Program(readFileSync("./generated/server.artifact.json"), {
    maxOutputBytes: 8 * 1024 * 1024,
    maxSteps: 1_000_000,
});
const bytes = program.renderEntryJson(
    Buffer.from('{"title":"Request-specific state"}', "utf8"),
);
const html = bytes.toString("utf8");
```

The shared Rust executor is required for server rendering. `.node` is Node.js's
standard native-addon extension; `.json` artifacts contain semantic template
data, not machine code. Loading validates the supported artifact schema once.

Prebuilt packages cover macOS arm64/x64, Linux arm64/x64 glibc
(Ubuntu 22.04/glibc 2.35 build baseline), and Windows arm64/x64 MSVC.
Linux musl is not included in the prebuilt matrix.
Other targets are not qualified by this matrix. The addon uses Node-API 8;
release qualification exercises Node 22.18.0, Node 24 and Node 26.
See the [hosting guide](https://github.com/microsoft/fast/blob/main/packages/fast-build/docs/native-node-host.md)
for exact package names, errors and explicit source provisioning from a matching
reviewed revision. Existing `loadNativeHost("/absolute/path/fast-build.node")`
overrides remain available. No runtime download, Cargo invocation or JavaScript/WASM
execution fallback occurs.

Retain the selected optional package, its metadata and `.node` file in server
bundles/deployment traces and preserve package resolution from the facade.
Install target dependencies rather than copying another platform's `node_modules`.
If the optional package is missing, reinstall for the target with optional
dependencies enabled (`npm ci --include=optional`) and inspect lockfile/platform
settings. Native execution is not available in browsers or native-addon-free edge
runtimes.

The four synchronous methods are `renderEntryJson(state)`,
`renderTemplateJson(state)`, `renderHostJson(name, state)` and
`renderShadowJson(name, state)`. State must be an unshared Buffer containing
strict UTF-8 JSON. Each result is an independently owned UTF-8 Buffer.
Use entry-host rules for complete pages, template-context rules for root-host
attributes, named host rendering for a complete component, and shadow rendering
for a DSD fragment with resolved component state.

Options are validated and copied at construction:
`markersV2`, `dsd`, `attributeNameStrategy`, `maxOutputBytes` and `maxSteps`.
Use separate program instances for different policies. Budgets reset on each
request, including after a failure. Strings and arbitrary JavaScript objects
are not request inputs; object validation/serialization belongs to the application.
Every JSON field is validated, including unused values. Numbers must be finite,
Unicode must be well formed, and negative zero is normalized.

See the [artifact and request contract](https://github.com/microsoft/fast/blob/main/packages/fast-build/docs/server-modules.md) for wire data,
state/resource limits, errors, persistence and measurement boundaries.
Rust hosts load the same bytes with `CompiledArtifact::load`; see the
[Rust usage guide](https://github.com/microsoft/fast/blob/main/crates/microsoft-fast-build/README.md).

### Declarative Shadow DOM output

Compiled components use standard `<template shadowrootmode="open">` by default.
Set a nonempty `shadowrootmode` to choose another mode. Other shadow attributes
are preserved. Native browser parsing requires Chrome/Edge 111+, Firefox 123+ or
Safari/iOS 16.4+. Navigation parsing creates shadow roots; `innerHTML` does not.
See the [migration index](https://github.com/microsoft/fast/blob/main/packages/fast-build/docs/migration.md).

### Request-scoped style attributes

Use ordinary style elements:

```html
<style>:host { display: block; }</style>
```

Pass the trusted application request nonce separately from component state:

```js
const bytes = program.renderEntryJson(state, {
    style: { nonce: responseNonce },
});
```

All four render methods accept this optional final request-options argument.
With `style.nonce`, the renderer fills missing nonces on compiled `<style>`
elements, without requiring a custom marker. Existing authored nonces are
preserved, including bound nonces; a binding that omits its nonce can use the
request fallback. Omitting `style.nonce` leaves nonce attributes unchanged.
The renderer emits escaped values during HTML generation, not by rewriting
finished HTML. Nested components and composed adopted-mode SSR fallback styles
receive the same nonce. Invalid used values fail without partial output or affecting subsequent
requests. Hydration binding counts stay unchanged.

Applications generate a fresh nonce and set the matching CSP header; preserved
authored nonces must also be authorized by that policy. These server options do
not configure client-created styles or perform stylesheet adoption/removal.
For adopted delivery, retain the identified authorized SSR fallback until replacement
styling attaches successfully and `$fastController.isHydrated` resolves; retain it
if JavaScript is disabled or attachment fails. Client-only instances need constructed
stylesheets, permitted static external links, or an application style strategy that
sets the trusted document nonce before inserting style elements. The default
style-element strategy does not do this automatically.
Runtime stylesheet URL resolution remains a separate follow-up under `style`.
See the
[complete style contract](https://github.com/microsoft/fast/blob/main/packages/fast-build/README.md#request-scoped-styles)
and [artifact migration index](https://github.com/microsoft/fast/blob/main/packages/fast-build/docs/migration.md).

## The Rendering Contract

A server-side renderer must produce HTML that follows these conventions so the client-side FAST runtime can hydrate it:

1. **Declarative Shadow DOM** — Custom element content is rendered inside a `<template shadowrootmode="open">` element, which the browser expands into a shadow root.
2. **Hydration markers** — Attribute bindings are annotated with `data-fe="N"` attributes on elements (where `N` is the count of attribute bindings on that element). Content bindings are wrapped in `<!--fe:b-->VALUE<!--fe:/b-->` comment markers.
3. **State resolution** — Binding expressions like `{{title}}` are resolved to their initial values from a state object.

**Example:** Given this template and state:

```html
<f-template name="greeting-card">
    <template>
        <h2>{{title}}</h2>
        <button ?disabled="{{!isActive}}" @click="{handleClick($e)}">
            {{buttonLabel}}
        </button>
    </template>
</f-template>
```

```json
{ "title": "Hello", "isActive": true, "buttonLabel": "Click me" }
```

A server renderer produces:

```html
<greeting-card title="Hello" is-active button-label="Click me">
    <template shadowrootmode="open">
        <h2><!--fe:b-->Hello<!--fe:/b--></h2>
        <button data-fe="2">
            <!--fe:b-->Click me<!--fe:/b-->
        </button>
    </template>
</greeting-card>
```

Note that `data-fe="2"` appears on the `<button>` because it has two attribute bindings: the boolean `?disabled` binding and the `@click` event binding. Content bindings (`{{title}}` and `{{buttonLabel}}`) use comment markers instead. Event bindings and attribute directives are client-only — the server strips them but allocates binding slots for hydration.

When the page loads, the FAST declarative runtime finds these markers and attaches reactive bindings to the existing DOM nodes instead of re-rendering.

## Hydration Flow

The end-to-end flow from server to interactive page follows these steps:

1. **Server renders** — The renderer resolves `{{bindings}}` against the state, injects Declarative Shadow DOM `<template>` elements, and adds hydration markers.
2. **Browser loads HTML** — The browser parses the page. Declarative Shadow DOM `<template>` elements are automatically expanded into shadow roots.
3. **JavaScript loads** — The page enables hydration and loads the client-side component definitions.
4. **Template resolution** — Each definition uses a converted TypeScript template or `declarativeTemplate()`, which waits for a matching `<f-template>` publisher and parses its markup.
5. **Hydration** — FAST detects the prerendered shadow DOM, maps existing nodes to bindings using hydration markers, and reconnects reactive observations. Without `enableHydration()`, the element renders client-side instead. By default, hydration stops after the initial batch. For streamed Declarative Shadow DOM or [components that upgrade later](/docs/3.x/server-side-rendering/lazy-loading/), set `stopHydration: StopHydration.never` at startup. In that mode, the global `whenHydrated()` promise stays pending; use the individual element's controller promises instead.
6. **Interactive** — The page is fully interactive. Property changes trigger targeted DOM updates.

Hydration reuses the same SSR nodes. Ordinary sibling-bounded views use pointer
traversal and read native sequential markers directly, avoiding per-view DOM
Range/TreeWalker setup and factory-index arrays. Unusual view boundaries and
potentially mutating marker cleanup retain the live Range traversal. This is an
internal optimization: marker formats, registration order, readiness promises,
and update scheduling are unchanged, including opt-in `markers_v2`.

Call `enableHydration()` before FAST elements are registered with the platform
to also enable pointer-only native `data-fe` cleanup when the registration-time
proof shows the marker unobserved and attribute methods are native. The
observation checks are excluded from client-only `FASTElement` bundles. Elements
registered earlier still hydrate correctly through conservative traversal, as
do unknown registrations, custom marker strategies, observed markers, customized
built-ins, and overridden methods. Marker cleanup remains synchronous and
callback order is unchanged.

:::tip
The controller exposes two properties: `isPrerendered` resolves `true` when the element had a declarative shadow root at connect time, while `isHydrated` resolves `true` only when hydration actually ran successfully. Use these to detect how the element was rendered and when it is fully interactive.
:::

## State Propagation

When the server renders custom elements, attribute values on the host element become the initial state for template bindings inside the shadow DOM.

```html
<greeting-card title="Hello" message="Welcome"></greeting-card>
```

The `title` and `message` attributes become state properties that resolve `{{title}}` and `{{message}}` in the element's template.

### Nested Custom Elements

State flows from parent to child elements. Unbound state keys — values from the parent state that the parent template does not consume — propagate automatically to child custom elements.

```html
<!-- Parent state: { "theme": "dark", "username": "Jane" } -->
<app-header username="{{username}}">
    <!-- theme propagates to user-avatar even though
         app-header's template doesn't use it -->
    <template shadowrootmode="open">
        <user-avatar username="{{username}}"></user-avatar>
    </template>
</app-header>
```

### Special Attribute Handling

The renderer applies special rules for certain HTML attributes:

| Attribute pattern | State property | Example |
|---|---|---|
| `data-*` | `dataset.*` (camelCase) | `data-user-id` → `dataset.userId` |
| `aria-*` | camelCase ARIA property | `aria-label` → `ariaLabel` |
| Boolean (`?attr`) | Truthy/falsy evaluation | `?disabled="{{isOff}}"` → present or absent |

## Composing Component Styles

Build tools can call `compose_f_template_styles_with_options` from
`@microsoft/fast-build/wasm/microsoft_fast_build.js` with either
`{ kind: "inline", css }` or `{ kind: "external", href }`. The result's `html`
contains a first-child style or stylesheet link, preserving authored content.
The caller owns public asset URLs and serving.

An inline `styleId` adds `data-fast-ssr-style` to identify a generated SSR
fallback. It is not a CSP nonce. For adopted stylesheets, use the original HTML
for client conversion and register CSS separately; a runtime integration must
successfully attach replacement styles and coordinate hydration before removing
only matching fallbacks. FAST Build does not perform this handoff. Keep fallbacks
when JavaScript is absent or attachment fails, and account for the different
cascade ordering of constructed stylesheets.

Retain the composition handle to map downstream binding spans and structured
errors back to authored HTML/CSS. Mapping is explicit; passing composed HTML
alone changes the source coordinate space. See the
[stylesheet composition and diagnostics contract](https://github.com/microsoft/fast/blob/main/packages/fast-build/README.md#stylesheet-delivery-composition)
for `map_span`, `map_location`, lifetime, and static-attribute restrictions.

## Host Attribute Propagation

Missing or null attribute bindings omit the attribute, rather than serializing
an empty value. Explicit empty strings stay present. This also applies to
bindings embedded in literal attribute values. Hydration counts still include
omitted attributes, so reactive updates can add them later. Use `?name` for
client/server truthy/falsy boolean bindings; JSON booleans on known HTML boolean
attributes also use presence on the server, while ARIA booleans stay textual.

Build-time plugins compile a native artifact with `compileServerArtifact` and
call `program.renderShadowJson(name, componentStateBytes)` for a complete
DSD `<template>` with resolved component state and no synthesized host/light DOM.
`parse_f_templates` exposes versioned binding descriptions, including lexical
repeat scopes, authored expression spans, and explicit unknown state
types/optionality. Spans use half-open ranges in the complete original HTML input,
with zero-based UTF-16 offsets and one-based lines/UTF-16 columns; CRLF counts as
one line break. Bindings inside HTML comments remain unsupported. Persist the full
record to retain version checks; this metadata does not replace application
state declarations. See the
[FAST Build integration APIs](https://github.com/microsoft/fast/blob/main/packages/fast-build/README.md#apis-for-build-time-plugins)
and [migration guidance](https://github.com/microsoft/fast/blob/main/packages/fast-build/docs/migration.md).

Failed build-time render, conversion, and composition calls throw JavaScript
`Error` objects with their existing `message`, a stable `code` (for example
`unclosed-binding` or `repeat-not-array`), and optional `line`, `column`, `length`,
and `templateName`. Lines/UTF-16 columns are one-based; highlight lengths count
UTF-16 units, and CRLF counts as one break. Entry/conversion locations refer to
authored input, even after preprocessing. A separately supplied component error
instead names its definition and locates that definition's supplied `content`;
do not attribute that location to the entry file. Non-HTML errors omit coordinates.
Both WASM modules export a `FastBuildError` TypeScript interface. See the
[structured-error contract and code lists](https://github.com/microsoft/fast/blob/main/packages/fast-build/README.md#structured-errors).
Binding metadata discovery remains permissive rather than introducing new parse failures.

For authored slot inspection, import the additive `extract_template_slots` export
from `@microsoft/fast-build/wasm/microsoft_fast_build.js`:

```js
import { extract_template_slots } from "@microsoft/fast-build/wasm/microsoft_fast_build.js";

const slots = JSON.parse(extract_template_slots(originalHtml, "greeting-card"));
// [{ name: "title", line: 3, column: 9 }, { name: "", line: 4, column: 9 }]
```

Pass the complete original source before CSS composition or other transformations.
Each declaration has a decoded authored `name` (`""` for the default slot) and
one-based line/UTF-16 column at its opening `<`; duplicates remain in source order.
Discovery uses real HTML elements and namespaces, not slot-like text in comments
or raw-text contexts. It inspects ordinary nested templates and FAST conditional/
repeat bodies once, without state evaluation, but excludes nested component
definitions and templates marked as separate shadow roots. Selection must identify
one named definition and one direct HTML template child; invalid or ambiguous
selection throws `FastBuildError`, while a valid slot-free component returns `[]`.
The generated WASM declarations expose `TemplateSlot`. See the
[slot discovery contract](https://github.com/microsoft/fast/blob/main/packages/fast-build/README.md#authored-slot-declarations)
for namespace, nested-template, parsing, and error details. Rendering and binding
metadata remain unchanged.

Attributes declared on the inner `<template>` element of an `<f-template>` definition are propagated onto the rendered host element's opening tag. This lets a component's declarative template pre-declare host-level attributes — such as `tabindex`, `role`, `aria-*`, or `class` — without requiring the page author to repeat them on every usage.

```html
<f-template name="primary-button">
    <template tabindex="0" role="button" class="primary">
        <slot></slot>
    </template>
</f-template>
```

```html
<!-- Author writes: -->
<primary-button>Click me</primary-button>
```

```html
<!-- Server renders: -->
<primary-button tabindex="0" role="button" class="primary">
    <template shadowrootmode="open">
        <slot></slot>
    </template>
</primary-button>
```

### Supported binding forms

Three forms on the source `<template>` are propagated to the host:

| Form | Behavior on host |
|---|---|
| `name="value"` (static) | Emitted verbatim. |
| `name="{{expression}}"` (dynamic) | Resolved against the same state used to render the shadow root. Primitive values are emitted as-is; `null`, `undefined`, arrays, and objects are stripped. |
| `?name="{{expression}}"` (boolean) | Evaluated as a boolean. The bare `name` is emitted when truthy and omitted when falsy. |

### Client-only attributes are skipped

Attributes intended for the client-side runtime never appear on the rendered host element:

- `@event` — event listener bindings
- `:property` — property bindings
- `f-ref` — element references
- `f-slotted` — slotted content directives
- `f-children` — child node directives

These continue to be handled exclusively by the hydration runtime.

### Author attributes win on conflict

When the page author already supplies an attribute on the host element, that value is preserved and the template's value is ignored. Dedupe is performed on the lowercased attribute name, and `?name="{{expression}}"` is deduped against the bare `name`.

```html
<f-template name="primary-button">
    <template tabindex="0" class="primary">
        <slot></slot>
    </template>
</f-template>

<!-- Author overrides tabindex; class is propagated. -->
<primary-button tabindex="-1">Click me</primary-button>
```

```html
<!-- Server renders: -->
<primary-button tabindex="-1" class="primary">…</primary-button>
```

### Available in `@microsoft/fast-build`

The propagation is implemented by the build-time renderer in `@microsoft/fast-build`. Author-provided host attributes always win, so existing templates that did not previously rely on template-level host attributes continue to render unchanged.

## Using `@microsoft/fast-build`

The `@microsoft/fast-build` package compiles declarative FAST syntax with a
build-time Rust/WASM compiler. Native JSON artifacts and the required shared
Rust executor implement rendering without request-time WASM or HTML parsing.

:::note
[`@microsoft/webui`](https://github.com/microsoft/webui) is a highly performant backend alternative that can render FASTElement using the `fast_v3` plugin.
:::

### Installation

```shell
npm install --save @microsoft/fast-build
```

### CLI Usage

The CLI automatically resolves the installed platform package. For custom
provisioning, set `FAST_NATIVE_ADDON`, configure `native-addon`, or provide
`--native-addon`. Loading does not download or compile a missing binary.

The `fast build` command compiles and renders an entry HTML file with an optional
JSON state file:

Declare exact sources in a `components` array. The same records can be used by
FAST Build, Convert, and Test Harness; SSR requires only `tagName` and `template`
and does not generate client modules. See the
[component-source guide](https://github.com/microsoft/fast/blob/main/packages/fast-build/README.md#resolving-component-sources-in-node)
for file resolution, CSS/type metadata, generated outputs, and integration boundaries.

`template` also accepts public package exports such as
`@example/components/action/template.html`, resolved from the consuming config
using Node's active require-export conditions. Set `sourceTagName` explicitly
when the upstream `<f-template name>` differs from your `tagName`; only the outer
publisher is renamed, never nested elements. A normal `{{styles}}` binding remains
a binding unless `stylePlaceholder: "styles"` explicitly selects one standalone
text placeholder alongside a separately authored `stylesheet`.
Neither option automatically injects library CSS.

Programmatic adapters use `prepareComponentTemplate` from the shared Node entry
point to obtain conversion HTML, registry metadata, and original-file diagnostic
rebasing. The harness exposes that same prepared HTML through the named `template`
export of `virtual:fast-component-template/<tagName>` for custom native SSR entry
points. See the [package-template guide](https://github.com/microsoft/fast/blob/main/packages/fast-build/README.md#package-export-templates)
and [harness SSR example](https://github.com/microsoft/fast/blob/main/packages/fast-test-harness/README.md#prepared-package-template-ssr).
Dependency HTML is read, not modified, and component modules are never executed
just to obtain a template. Rust/WASM preparation remains filesystem-independent.

Node integrations can also normalize exact asset-file manifests with
`resolveAssetSources` from `@microsoft/fast-build/component-sources.js`.
The explicit absolute configuration base determines relative file paths;
resolution returns canonical files and watch aliases without scanning directories,
inlining assets, or changing SSR stylesheet delivery.

For pure CSS inspection, the converter WASM's `analyze_stylesheet(css)` returns
JSON resource metadata with decoded URLs and original UTF-16 coordinates.
It distinguishes import, font, and image-set syntax without loading resources
or changing stylesheet conversion.

For explicit preprocessing, `processStylesheet` from
`@microsoft/fast-build/css-assets.js` accepts an absolute configuration `baseDir`
and an `assets` array of exact file paths. It returns processed CSS, used input
aliases, and original-source diagnostics. Listed local declaration images become
byte-preserving data URIs; unlisted references retain authored behavior.
Image-set candidates retain their order, syntax, and resolution/type hints.
Font-face assets preserve local fallbacks, format/technology hints, and descriptors
without subsetting or transcoding.
Explicit `css: { inlineImports: true }` flattens only declared local stylesheets, preserving
order, layers, conditions, and each file's resource base. Unsafe namespace,
retained-import ordering, or unresolved relative-resource cases fail explicitly.
Use the same returned CSS for client conversion or explicit SSR style composition;
preprocessing does not change delivery or nonce policy. Component TypeScript
conversion also accepts the array in its JSON config. See the
[CSS asset guide](https://github.com/microsoft/fast/blob/main/packages/fast-build/docs/css-assets.md)
for supported formats and conservative suffix/custom-property handling.

The test harness accepts the same top-level `assets` and nested `css.inlineImports` options
alongside `components`. Shared preprocessing covers generated client styles and
served authored CSS, including SSR stylesheet links, without changing delivery.
Asset/import changes participate in regeneration, fixture invalidation, and
missing-file recovery.

```shell
fast build --config=fast-build.config.json
```

| Option | Default | Description |
|---|---|---|
| `--entry` | `index.html` | Entry HTML template to render |
| `--state` | `{}` when omitted | Optional JSON state file; no `state.json` is loaded implicitly. An explicit path must exist. |
| `--native-addon` | `FAST_NATIVE_ADDON`, then platform package | Optional custom Node addon path |
| `--server-artifact` | _(none)_ | Persist authored inputs and compiled native plans in one JSON artifact |
| `--output` | `output.html` | Where to write the rendered HTML |
| `--attribute-name-strategy` | `camelCase` | How to map attribute names to properties |
| `--markers_v2[=true/false]` | `false` | Emit indexed FAST Element 2.x markers instead of default data-free markers |
| `--config` | `fast-build.config.json` | Path to a configuration file |

### Example

**`entry.html`:**

```html
<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>My App</title></head>
<body>
    <greeting-card title="{{title}}" message="{{message}}"></greeting-card>
    <script type="module" src="./main.ts"></script>
</body>
</html>
```

**`state.json`:**

```json
{
    "title": "Hello FAST",
    "message": "Ahead-of-time server rendering"
}
```

**`templates.html`:**

```html
<f-template name="greeting-card">
    <template>
        <h2>{{title}}</h2>
        <p>{{message}}</p>
    </template>
</f-template>
```

Run the build:

```shell
fast build \
    --entry=entry.html \
    --state=state.json \
    --output=index.html \
    --config=fast-build.config.json
```

The output (`index.html`) contains the fully resolved HTML with Declarative Shadow DOM and hydration markers.

### Large build-time renders

FAST Build discovers opening tags and bindings in a forward scan, avoiding
repeated remaining-suffix searches when an entry contains many adjacent custom
elements or plain tags. This optimization preserves rendered bytes and both
the default hydration markers and the opt-in `markers_v2` format; existing
callers need no changes.

`fast build` synchronously compiles and renders complete HTML as a build tool.
Production servers compile native artifacts during their build rather than
parsing templates during requests. Contributors can measure the native backend
with the current
[benchmark guide](https://github.com/microsoft/fast/blob/main/packages/fast-build/docs/server-modules.md#qualification-and-measurements).

### Configuration File

Instead of passing every option on the command line, create a `fast-build.config.json`:

```json
{
    "entry": "entry.html",
    "state": "state.json",
    "output": "index.html",
    "components": [
        {
            "tagName": "greeting-card",
            "template": "./templates.html"
        }
    ]
}
```

The CLI automatically loads `fast-build.config.json` from the current directory when it exists. CLI arguments always take precedence over config file values. File paths in the config are resolved relative to the config file's directory.

### Attribute Name Strategy

The `--attribute-name-strategy` option controls how HTML attribute names on custom elements map to state property names:

| Strategy | Behavior | Example |
|---|---|---|
| `camelCase` (default) | Dashes converted to camelCase | `foo-bar` → `{{fooBar}}` |
| `none` | Dashes preserved | `foo-bar` → `{{foo-bar}}` |

```shell
fast build --attribute-name-strategy=none --config=fast-build.config.json
```

:::important
The attribute name strategy must match between the server-side build and the client-side `attributeMap` configuration. If the build uses `--attribute-name-strategy=none`, import `attributeMap` from `@microsoft/fast-element/attribute-map.js` and configure the client with `attributeMap({ "attribute-name-strategy": "none" })`. Existing declarative imports remain supported.
:::

## Troubleshooting Hydration

Hydration succeeds when the HTML produced by the server matches the template and
data that the client runtime sees during the element's first render. If hydration
does not run, FAST renders client-side. If hydration starts and detects a
recoverable mismatch — empty `render()` view boundaries, or a `repeat()` whose
SSR item count disagrees with the client array — it silently reconciles by
falling back to the client view or by creating/removing the affected items so
the page is correct after first paint. If the mismatch cannot be reconciled
(structural binding-target mismatch, malformed markers, modified DOM) FAST
throws either `HydrationBindingError` or `HydrationTargetElementError`. By
default the thrown error carries a one-line message pointing at the opt-in
`hydrationDebugger()`; install the debugger to get an "Expected … / Received …"
report with the SSR HTML snippet at the mismatch.

### Call `enableHydration()` before elements connect

Hydration is opt-in. Call `enableHydration()` before FAST elements are defined or
connected so the controller can install the hydration hook before the first
render.

```ts
import { enableHydration } from "@microsoft/fast-element/hydration.js";

enableHydration();
await import("./components.js");
```

If a prerendered element connects before `enableHydration()` runs, the existing
shadow root is treated as client-render fallback: `isPrerendered` resolves
`true`, `isHydrated` resolves `false`, and FAST replaces the prerendered content
with a client-rendered view. Calling `enableHydration()` later does not hydrate
elements that already completed their first render.

### Opt in to rich mismatch diagnostics with `hydrationDebugger()`

Pass `hydrationDebugger()` through `enableHydration` to swap the default
one-line "install hydrationDebugger" error message for a rich
"Expected / Received" formatter with the SSR HTML snippet, plus structured
`expected` and `received` fields on `HydrationBindingError` and
`HydrationTargetElementError`. The debugger module is tree-shaken out of
production hydration bundles unless you import it, so the rich diagnostic
helpers only land in builds that opt in.

```ts
import { enableHydration, hydrationDebugger } from "@microsoft/fast-element/hydration.js";

enableHydration({ debugger: hydrationDebugger() });
```

With the debugger installed, an unrecoverable mismatch produces output such as:

```
Hydration mismatch in <my-element>.
  Expected: <span> with content binding
  Received: <span>server</span>
```

Both errors also expose `error.expected` and `error.received` so devtools and
bug-report templates can read the structured description without parsing the
message string.

### Keep renderer and client versions in sync

The renderer and client both rely on the same depth-first binding order and the
same marker syntax. Use compatible releases of `@microsoft/fast-build` and
`@microsoft/fast-element` that support the FAST Element 3.x marker format, and
deploy server and client updates together. Version skew can produce errors such as
`HydrationTargetElementError` or `HydrationBindingError` because the client
expects a different set or order of binding targets than the server emitted.
Use `hydrationDebugger()` (above) to see exactly which binding the renderer and
client disagree on.

### Check hydration markers

FAST markers are intentionally data-free and sequential:

| Marker | Purpose |
|---|---|
| `data-fe="N"` | `N` attribute, boolean, property, event, or directive bindings target the element |
| `<!--fe:b-->...<!--fe:/b-->` | Content binding boundaries |
| `<!--fe:r-->...<!--fe:/r-->` | One repeated item |
| `<!--fe:e-->...<!--fe:/e-->` | Nested custom element boundary |

Do not minify or sanitize away FAST comments or `data-fe` attributes before the
client loads. A missing `fe:/b` marker, an invalid `data-fe` count, or a changed
DOM shape means the hydration walker cannot target the compiled bindings.

### `repeat()` reconciles repeat-count mismatches automatically

Repeated views are hydrated by pairing existing `fe:r` ranges with the client's
initial array items by index. `repeat()` does not require the SSR and client
counts to match for the first bind: it hydrates the overlapping prefix, calls
`template.create()` to fill in missing items past the SSR ranges, and removes
extra SSR ranges past the client item count.

Range discovery is a forward, balanced scan within that repeat's own content
boundary, so adjacent repeats cannot consume one another's ranges. Nested markers
are retained for child hydration, including empty items. Unmatched start or end
markers are malformed SSR and throw even when the client array is empty; they
are not treated as a recoverable item-count mismatch.

```html
<!-- one server-rendered repeat item -->
<!--fe:r--><li>One</li><!--fe:/r-->
```

```ts
// Client may start with more items than the server rendered.
items = ["One", "Two", "Three"];
```

The hydrated DOM ends with `<li>One</li><li>Two</li><li>Three</li>` — the SSR
item is reused, and the extra two items are created client-side. The mirror
case (server rendered more items than the client has) trims the orphan ranges.
After hydration, normal repeat updates can add, remove, or reorder items.

If a non-recoverable repeat-marker problem occurs (missing `fe:r` / `fe:/r`,
unbalanced depth), hydration still throws a structured error pointing at the
offending marker.

### Resolve declarative templates before upgrade

`declarativeTemplate()` waits for one connected `<f-template>` whose `name`
matches the element definition. Template-first and definition-first loading both
work, but custom element registration completes only after the matching template
is available.

```html
<f-template name="user-card">
    <template><p>{{name}}</p></template>
</f-template>
```

```ts
class UserCard extends FASTElement {}

UserCard.define({
    name: "user-card",
    template: declarativeTemplate(),
});
```

If the `<f-template>` is inserted late, renamed, or reconnected later, the define
promise waits until it can publish the template. Keep the prerendered DOM
unchanged while waiting, and avoid duplicate connected `<f-template>` elements
with the same name.

### Understand recovery, fallback, and hydration errors

FAST uses the client-render path when no prerendered shadow root is present,
hydration was not enabled in time, or the template is not hydratable. In this
path the controller clears stale prerendered content before rendering the client
view.

When hydration is enabled and a prerendered element connects, FAST may:

- **Hydrate cleanly** — SSR and client agree; the existing DOM is bound in
  place.
- **Recover silently** — a `render()` directive's SSR view boundary is empty,
  or a `repeat()` directive's SSR item count disagrees with the client array.
  FAST creates / removes the affected views so the final DOM matches the
  client template. No console output is emitted; observe the post-hydration
  DOM (or `isHydrated`) to confirm.
- **Throw a hydration error** — for unrecoverable mismatches: a binding
  factory's target node is missing from the SSR DOM, an attribute binding
  count overflows, or a marker is malformed. Install `hydrationDebugger()`
  (above) to see what the runtime expected and what the SSR DOM produced.

Common causes of unrecoverable errors:

- The server and client templates are not identical.
- FAST markers were removed or corrupted (minifier, sanitizer, intermediate
  HTML processor).
- Script or third-party code modified the shadow DOM before hydration.

### Inspect `isPrerendered` and `isHydrated`

Use the controller promises to distinguish SSR, hydration, and fallback in
diagnostics or tests.

```ts
const controller = element.$fastController;
const [isPrerendered, isHydrated] = await Promise.all([
    controller.isPrerendered,
    controller.isHydrated,
]);

if (isPrerendered && !isHydrated) {
    console.warn("Prerendered content fell back to client rendering.");
}
```

`isPrerendered` resolves `true` when the element had a declarative shadow root at
connect time. `isHydrated` resolves `true` only when FAST successfully reused the
existing DOM.

## Writing Components for SSR

When designing components for server-side rendering, keep these guidelines in mind:

- **Minimize JavaScript-dependent styling.** Prefer CSS-based state (`:host` attributes, CSS custom properties) over `elementInternals` state for initial styles, since the server cannot run JavaScript.
- **Use `@attr` for initial state.** Attributes are visible to the server and can be rendered into the initial HTML. Observable properties set in `connectedCallback` are not available during server rendering.
- **Keep templates self-contained.** Templates should produce meaningful content from attribute values alone without requiring imperative setup.
- **Test both paths.** Verify that components work correctly with both client-side rendering (no pre-rendered content) and server-side rendering (hydration path).

{% endraw %}
