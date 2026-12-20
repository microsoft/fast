# Design — @microsoft/fast-test-harness

This document describes the internal architecture of the `@microsoft/fast-test-harness` package — a Playwright testing harness for FAST Element web components with CSR and SSR support.

Authored-source configuration follows the
[canonical component-source contract](../fast-build/docs/component-sources/DESIGN.md).
The opt-in plugin uses FAST Build's synchronous validator and asynchronous resolver;
default configurations do not load the optional peer or compiler.

Optional top-level `assets` and nested `css.inlineImports` are consumed before Vite
config merging; other `css` settings remain available to Vite. The source plugin
delegates CSS analysis/loading to FAST Build's shared
processor, caches successful component CSS per generation, and serves the same
bytes from its pre-load hook for CSS and raw CSS modules. Existing SSR links
remain links. The generation queue publishes CSS/cache/dependency updates only
after batch validation and owned output replacement.

Explicit manifest aliases are watched before processing so missing-file failures
retain recovery paths. Successful generations refresh used dependency aliases
and stylesheet caches; source events invalidate module graphs and SSR fixture
caches before reloading. The plugin does not unwatch paths owned by Vite.

---

## Table of Contents

1. [High-Level Overview](#high-level-overview)
2. [Module Map](#module-map)
3. [Fixture System](#fixture-system)
   - [FixtureOptions](#fixtureoptions)
   - [CSRFixture](#csrfixture)
   - [SSRFixture](#ssrfixture)
4. [Custom Assertions](#custom-assertions)
5. [Server](#server)
   - [CSR Request Flow](#csr-request-flow)
   - [SSR Request Flow](#ssr-request-flow)
   - [Caching and Deduplication](#caching-and-deduplication)
6. [SSR Rendering](#ssr-rendering)
7. [Configuration Files](#configuration-files)
   - [Playwright Configuration](#playwright-configuration)
   - [Vite Configuration](#vite-configuration)
8. [Exports](#exports)

---

## High-Level Overview

`@microsoft/fast-test-harness` provides a turnkey Playwright testing setup for FAST web components. It extends Playwright's `test` and `expect` with a `fastPage` fixture that manages page setup, template injection, and element stability checks. The harness supports two rendering modes:

- **CSR (Client-Side Rendering)** — navigates to a Vite-served `index.html`, then injects component HTML into the page body via `page.evaluate`.
- **SSR (Server-Side Rendering)** — posts template configuration to a `/generate-fixture` endpoint, which uses Vite's SSR module loading to render a complete HTML page with Declarative Shadow DOM, then navigates to the generated page.

The mode is selected per test via `test.use({ ssr: true })` or globally via the `PLAYWRIGHT_TEST_SSR=true` environment variable.

```ts
test("renders element", async ({ fastPage }) => {
    await fastPage.setTemplate({ attributes: { label: "Hello" } });
    await expect(fastPage.element).toBeVisible();
});
```

Both modes use the same test API. The fixture handles routing internally:

```mermaid
flowchart TD
    A["setTemplate(options)"] --> B{ssr?}
    B -- CSR --> C["page.goto('/')"]
    C --> D["page.evaluate() — inject HTML into body"]
    D --> E["waitForCustomElement()"]
    E --> F["waitForStability()"]
    B -- SSR --> G["POST /generate-fixture"]
    G --> H["Server: vite.ssrLoadModule('entry-server.js')"]
    H --> I["Server: await render(queryObj)"]
    I --> J["Server: assemble ssr.html, cache in memory"]
    J --> K["page.goto('/ssr-testId.html')"]
    K --> F
```

---

## Module Map

| File | Role |
| ------ | ------ |
| `src/index.ts` | Package barrel — re-exports fixtures, assertions, build utilities, and SSR renderer |
| `src/fixtures/index.ts` | Extends Playwright's `test` with `fastPage` fixture and `expect` with custom assertions |
| `src/fixtures/csr-fixture.ts` | `CSRFixture` class — client-side rendering fixture |
| `src/fixtures/ssr-fixture.ts` | `SSRFixture` class — server-side rendering fixture (extends `CSRFixture`) |
| `src/fixtures/assertions.ts` | Custom Playwright assertion `toHaveCustomState` |
| `src/build/dom-shim.ts` | Minimal DOM shim for running FAST Element's `css` and `html` tagged templates in Node.js |
| `src/ssr/render.ts` | `createSSRRenderer` factory — scans component artifacts, compiles native fixture artifacts with build-time WASM and executes them through FAST Build's native Node addon loader |
| `src/ssr/entry-client.ts` | SSR client entrypoint that enables FAST Element hydration |
| `server.mjs` | Node.js HTTP server with Vite middleware — serves CSR pages and handles SSR fixture generation |
| `start.mjs` | CLI entry point (`fast-test-harness` bin), with Vite serving flags via `node:util` `parseArgs` |
| `playwright.config.mjs` | Shared Playwright configuration (browsers, web server, test matching) |
| `vite.config.mjs` | Shared Vite configuration (port, resolve conditions, build settings) |
| `source-generation.mjs` | Opt-in Vite plugin that converts authored HTML/CSS to owned TypeScript modules and synchronizes source changes with page/module/fixture invalidation |
| `public/styles.css` | Base CSS reset served as a Vite public asset |

---

## Fixture System

### FixtureOptions

The `test.extend` call in `src/fixtures/index.ts` adds five configurable options to every test:

| Option | Type | Default | Description |
| -------- | ------ | --------- | ------------- |
| `base` | `string` | `"/"` | Base path for the test page and fixture generation endpoint, it must end in "/" |
| `tagName` | `string` | `""` | Custom element tag name used to build the default template and locate the element |
| `innerHTML` | `string` | `""` | Default inner HTML inserted into the element |
| `waitFor` | `string[]` | `[]` | Additional custom element tag names to wait for before the test runs |
| `ssr` | `boolean` | `false` (or `true` if `PLAYWRIGHT_TEST_SSR=true`) | Selects SSR mode |

These are configured per test suite with `test.use()`:

```ts
test.use({ base: "/button/", tagName: "my-button", innerHTML: "Click me" });
```

The `fastPage` fixture factory reads these options and instantiates either `CSRFixture` or `SSRFixture`. For CSR, it navigates to `base`, emulates reduced motion, and waits for custom element definitions before handing control to the test.

### CSRFixture

`CSRFixture` is the base class for interacting with a component on a Playwright page.

| Method | Description |
| -------- | ------------- |
| `goto(url)` | Navigates to a URL (defaults to the fixture `base`) |
| `setTemplate(templateOrOptions?)` | Injects HTML into `<body>`. Accepts a raw HTML string, an options object (`{ attributes, innerHTML }`), or no argument (uses defaults from `tagName`/`innerHTML`). Waits for stability after injection. |
| `updateTemplate(locator, options)` | Modifies attributes and/or innerHTML of an already-rendered element in place. Boolean `true` sets the attribute, `false` removes it, strings set the value. |
| `waitForCustomElement(...tagNames)` | Blocks until all specified elements are defined in `customElements` |
| `applyTokens(tokens)` | Sets CSS custom properties on `<body>` for design token theming |
| `addStyleTag(options)` | Delegates to `page.addStyleTag()` |

**Template generation** (`defaultTemplate`): When `setTemplate` receives an options object (or no argument), it builds an HTML string from the `tagName`, serialized attributes, and `innerHTML`. Boolean `true` attributes render as bare attributes (`disabled`), string values render as `key="value"`.

**Stability waiting** (`waitForStability`): After injecting HTML, the fixture waits for (1) all matching elements to be attached, (2) custom element definitions to be registered, and (3) the `<body>` to reach a "stable" state via Playwright's `waitForElementState("stable")`.

### SSRFixture

`SSRFixture` extends `CSRFixture` and overrides `setTemplate` and `addStyleTag` to work with server-side rendering.

| Override | Description |
|----------|-------------|
| `addStyleTag` | Buffers style options into `pendingStyles` until `setTemplate` is called. Only `{ content }` options are preserved — the content strings are serialized into the SSR generation request. Style options using `path` or `url` are not included in the SSR output. After `setTemplate`, calls pass through to the page directly. |
| `setTemplate` | Builds a request body from the template options, posts it to `<base>/generate-fixture`, navigates to the returned URL, and waits for stability. |

| Property | Description |
|----------|-------------|
| `url` | Read-only getter exposing the generated SSR fixture URL after `setTemplate` resolves (e.g. `/button/ssr-<testId>.html`). `undefined` before the first `setTemplate` call. |

**SSR request body construction**: The `setTemplate` override constructs a JSON body with these fields:

| Field | Source |
| ------- | -------- |
| `testId` | Derived from `testInfo.titlePath` — sanitized to `[a-z0-9_-]` |
| `testTitle` | Formatted from the test title path |
| `tagName` | From fixture options (when not using raw HTML) |
| `innerHTML` | From the template options or fixture default |
| `attributes` | JSON-stringified attribute map |
| `html` | Raw HTML string (when `templateOrOptions` is a string) |
| `styles` | JSON-stringified array of CSS content strings from buffered `addStyleTag` calls |

All string values are whitespace-collapsed before sending.

**Test title formatting** (`formatTestTitle`): Converts sanitized test IDs back into human-readable titles. If the ID matches the pattern `<filepath>-<sections>`, it splits sections by `-` and words by `_`, capitalizing each word, joining sections with ` › `, and appending the source file path in parentheses (e.g., `Section One › Section Two (path/to/file.ts)`). IDs that don't match the pattern are split on `_` and capitalized.

---

## Custom Assertions

The `toHaveCustomState` assertion checks whether an element matches the CSS `:state(<name>)` pseudo-class, which tests `ElementInternals` custom states:

```ts
await expect(element).toHaveCustomState("checked");
```

The assertion evaluates `el.matches(`:state(${state})`)` in the browser via `locator.evaluate` and returns a matcher result compatible with Playwright's `expect.extend` API. It supports `.not` negation.

> **Note:** This is a one-shot evaluation, not a polling/auto-retrying Playwright matcher. The `:state()` check runs once and returns the result immediately. If the state may be set asynchronously, wait for the expected condition before asserting.

---

## Server

The server (`server.mjs`) is a plain Node.js HTTP server (using `node:http`) with Vite running in middleware mode. It handles both CSR page serving and SSR fixture generation.

### Consumer-Owned SSR Contract

The harness does **not** contain the SSR entry files itself — they live in the consuming project's test directory. By default, `startServer` looks for files under `<cwd>/test/`:

| File | Owner | Purpose |
| ------ | ------- | --------- |
| `test/index.html` | Consumer | CSR entry page — loads the component registration script |
| `test/ssr.html` | Consumer | SSR template with comment placeholders (`<!--fixture-->`, `<!--templates-->`, etc.) |
| `test/src/entry-server.ts` | Consumer | Exports `render(queryObj)`, returning `{ template, fixture, preloadLinks }` or a promise of that result; the server awaits either |
| `test/src/entry-client.ts` | Consumer | Registers components for DSD hydration in the browser |
| `test/vite.config.ts` | Consumer | Vite configuration (can import the shared one from this package) |

The `startServer(cwd, root, configFile)` function accepts overrides for each path:

| Parameter | Default | Description |
| ----------- | --------- | ------------- |
| `cwd` | `process.cwd()` | Static file serving root |
| `root` | `<cwd>/test` | Vite root (contains `index.html`, `ssr.html`) |
| `configFile` | Vite auto-discovery | Vite config path |

### Startup

`startServer(cwd, root, configFile, options)` accepts `port`, `base`, `debug`, and `routes`. The environment variables `PORT`, `BASE`, and `FAST_DEBUG` provide defaults. Each route maps a URL base to a test root. Without `routes`, the server creates one route from `base` and `root`.

1. One Vite dev server in middleware mode for all routes
2. Route-scoped CSR shells, SSR endpoints, and `entry-server.ts` modules
3. A `temp/` directory under each route root when `debug` is enabled

The server listens on `port` (default `3278`).

### CSR Request Flow

After Vite's middleware processes module transforms and HMR, a fallback handler serves the Vite-transformed `index.html` for navigation requests (those with `Accept: text/html`). The transformed HTML is cached after the first request. Non-HTML requests that Vite doesn't handle receive a 404.

```
Browser GET <base>/
    → catch-all handler
    → fs.readFile("<route root>/index.html")
    → vite.transformIndexHtml(url, html)
    → cache by base path and respond with 200
```

### SSR Request Flow

The `<base>/generate-fixture` POST endpoint handles SSR fixture generation:

```mermaid
sequenceDiagram
    participant B as Browser
    participant S as Server
    participant V as Vite
    participant E as entry-server.ts

    B->>S: POST &lt;base&gt;/generate-fixture { testId, tagName, … }
    S->>S: Validate testId, parse attributes & styles
    S->>S: Check pendingGenerations (dedup)
    S->>S: Read ssr.html template
    S->>V: ssrLoadModule("&lt;base&gt;/src/entry-server.js")
    V-->>S: entry-server module
    S->>E: await render(body)
    E-->>S: { template, fixture, preloadLinks }
    S->>S: Replace placeholders in ssr.html
    S->>V: transformIndexHtml(url, assembled)
    V-->>S: Transformed HTML
    S->>S: Cache in fixtureCache
    S-->>B: { url: "&lt;base&gt;/ssr-testId.html" }
    B->>S: GET &lt;base&gt;/ssr-testId.html
    S-->>B: Cached fixture HTML
```

When `debug` is enabled, the server also writes fixtures to `temp/ssr-<testId>.html` for post-failure inspection.

### Caching and Deduplication

| Cache | Purpose |
| ------- | --------- |
| `cachedIndexHtml` | Caches one transformed `index.html` per base path |
| `fixtureCache` | Maps route-scoped SSR fixture URLs to rendered HTML |
| `pendingGenerations` | Deduplicates concurrent SSR generation requests by route-scoped fixture URL |

---

## SSR Rendering

The `src/ssr/render.ts` module exports `createSSRRenderer`, a factory that scans for component build artifacts (f-templates, stylesheets) and returns `{ render }` compatible with the server's `entry-server.ts` contract. The asynchronous render function compiles native fixture artifacts with build-time WASM and executes them through FAST Build's native Node addon loader. This supports dynamically authored development fixtures; production servers compile during their build.

### createSSRRenderer

`createSSRRenderer(options: SSRRendererOptions)` returns `{ render(queryObj) => Promise<RenderResult> }`.

**Options:**

| Option | Type | Default | Description |
| -------- | ------ | --------- | ------------- |
| `tagPrefix` | `string` | — | Tag name prefix for custom elements (e.g., `"fluent"`, `"contoso"`) |
| `packageName` | `string?` | — | Monolithic package name — scans subdirectories for component artifacts. Mutually exclusive with `components`. |
| `components` | `ComponentRegistration[]?` | — | Explicit list of per-component packages. Mutually exclusive with `packageName`. |
| `distDir` | `string?` | `"dist/esm"` | Artifact directory relative to the package root. Only used with `packageName`. |
| `themeStylesheet` | `string?` | — | Stylesheet URL or server-relative path for a global theme stylesheet included in every SSR fixture. Used directly as the `<link>` tag's `href`. |

**Supported layouts:**

- **Monolithic package** (`packageName`): Scans `<packageRoot>/<distDir>` for `**/*.template.html` files, treating each parent directory as a component name. Resolves `<packageName>/<componentDir>/template.html` and `<packageName>/<componentDir>/styles.css` via the package's exports map.
- **Per-component packages** (`components`): Uses an explicit `ComponentRegistration[]` array. Each entry maps a component name to an npm package, and resolves `<packageName>/template.html` and `<packageName>/styles.css`.

**Initialization flow:**

1. Validates that `packageName` and `components` are not both provided (throws if so).
2. Loads the `@microsoft/fast-build` WASM module (throws if not installed).
3. Collects f-template and stylesheet artifacts for all components.
4. Injects stylesheet `<link>` tags into f-templates (replaces `{{styles}}` placeholder or strips the marker when styles URL is empty).
5. Parses f-templates into the compiler's templates map (`tagName → inner template content`), including wrappers with ASCII whitespace before `>` in opening and closing tags.
6. Resolves the native artifact compiler and calls FAST Build's `loadNativeHost()` to discover the installed platform addon.
7. Concatenates all styled f-templates for client hydration.
8. Builds theme/component stylesheet preload links.

**Per-request `render(queryObj)` flow:**

1. Builds entry HTML from `queryObj` — either raw HTML (`queryObj.html`) or a constructed element (`queryObj.tagName`, `queryObj.attributes`, `queryObj.innerHTML`). Attributes with `false`, `null`, or `undefined` values are omitted; other values are HTML-escaped.
2. Builds JSON-shaped state from attributes (including hyphen-stripped variants for camelCase bindings).
3. Compiles the fixture with `compileServerArtifact`, constructs a native program, and calls `renderEntryJson` with UTF-8 JSON state bytes; the owned result is decoded to HTML.
4. Extracts `<body>` content from the rendered document.
5. Returns `{ template, fixture, preloadLinks }`.

Initialization requires the compiler package and a compatible native addon.
FAST Build discovers the installed platform addon. The loader does not download
or build binaries. Native loading and compilation/rendering failures propagate;
raw entry HTML is not a backend fallback.

Repository tests expose the source-built addon and its package identity through
test-only Node module hooks in `test/native-addon.mjs`, without modifying installed
platform packages.

**Shadow root attributes:** When parsing f-templates, the WASM `parse_f_templates` output may include `shadowrootAttributes` (e.g. `shadowrootdelegatesfocus`) sourced from the template generation step. If any non-default attributes are present beyond `shadowrootmode`, the `templatesMap` entry for that tag uses the object form `{ content, shadowrootAttributes }` so the renderer can propagate them onto the emitted `<template shadowroot...>` element. Tags with only the default `shadowrootmode` use the bare string form.

---

## Configuration Files

### Playwright Configuration

`playwright.config.ts` provides a shared Playwright configuration for consumers:

| Setting | Value |
| --------- | ------- |
| `retries` | `3` in CI, `1` locally |
| `timeout` | `10_000` in CI, `5_000` locally |
| `fullyParallel` | `true` locally, `false` in CI |
| `use.contextOptions.reducedMotion` | `"reduce"` |
| `testMatch` | `**/*.pw.spec.ts` |
| `reporter` | `"list"` |
| `webServer.command` | `fast-test-harness` |
| `webServer.port` | `3278` (configurable via `PORT` env var) |
| `projects` | Chromium, Firefox, WebKit (Safari with `deviceScaleFactor: 1`) |

### Vite Configuration

`vite.config.mjs` provides a shared Vite configuration:

| Setting | Value |
| --------- | ------- |
| `clearScreen` | `false` |
| `resolve.conditions` | `["test"]` — enables the `test` condition in `package.json` exports maps, allowing packages to expose source files (`.ts`) directly to Vite instead of compiled output |
| `server.port` | `3278` (from `PORT` env var) |
| `server.strictPort` | `true` |
| `build.minify` | `false` |
| `build.sourcemap` | `true` |

The named `createHarnessConfig(options)` export merges ordinary Vite settings with
these defaults. Its optional `components` setting accepts only an array.
Each component supplies `tagName`,
an exact `template` path, an optional `stylesheet` path, `clientModule`, and
`className`, and a `generated` output directory. Paths resolve
from the config file's directory, or Vite's root for inline configurations.
There is no input glob expansion or class discovery. The plugin derives a relative
type-only import from each generated template to its component's client module,
rewriting TypeScript extensions to emitted JavaScript extensions. `className`
provides the template source generic for normal TypeScript binding checks.
`tagName` names the generated modules; output filenames must be unique within
each generated directory.
Generation does not evaluate client modules, register elements, or replace SSR
renderer configuration. Unadapted filesystem inputs retain authored HTML
identities. Package inputs and explicit `sourceTagName`/`stylePlaceholder` options
use FAST Build's shared `prepareComponentTemplate` before conversion. Publisher
adaptation changes only the outer name; standalone style-placeholder deletion
requires explicit opt-in and a stylesheet. Package loading uses the consuming
config directory and Node require-export conditions, independently of Vite
conditions. No dependency component module is loaded to obtain HTML.
Omission or an empty array keeps source generation disabled without installing
the source-generation plugin. Non-array values are rejected.

The source-generation plugin lazily loads FAST Build's conversion WASM and emits
typed `fast-v3-ts` template and stylesheet modules before Vite resolves imports.
All components share one plugin, converter, generation queue, and readiness gate.
Components sharing a canonical generated directory are grouped internally, including
symlink aliases; nested output directories and duplicate output files are rejected.
No output may contain any configured input file. Outputs alongside sources are
excluded from conversion and source-change handling.
The plugin emits `<tagName>.template.ts` and optional `<tagName>.styles.ts`
files and writes only files bearing the output directory's
ownership header. Conversions and ownership checks across all components complete
before output replacement; individual files are replaced through same-directory
temporary files and rename. Cleanup only removes owned outputs with no remaining
component within each still-configured generated directory, including across restarts.
Unreferenced generated directories are left untouched. Missing configured inputs
fail generation rather than silently dropping components. Removing a component or
stylesheet from configuration removes its stale owned output. Output replacement
refuses symbolic-link files.

The Vite watcher explicitly tracks configured component files and serializes
generation after their HTML/CSS changes and source
TypeScript edits. Source mode defaults to write-stability watching so rapid edits
are coalesced rather than dropped by backend change throttling; explicit Vite
watch settings are retained. Unchanged outputs are not rewritten. Source changes
invalidate Vite's module graph, clear cached CSR shells and SSR fixtures, and trigger a page
reload. Requests and source module loads await the latest generation; conversion
failures reject stale module loads while leaving Vite's reload client available
for recovery. Error pages report their source revision over Vite's WebSocket after
connecting, so repairs completed during navigation still trigger a reload.
Vite transpiles source TypeScript without a separate build process.
Explicit package files inside `node_modules` use narrowly scoped `watchFile`
listeners because Vite ignores that directory even for explicit watcher additions.
Listeners are owned and removed individually on shutdown. Export-map/condition
changes require a process restart because Node caches package resolution.
The server retains SSR fixture request inputs in this mode and regenerates an
invalidated fixture when its URL is visited again. A source revision guards
asynchronous shell and fixture generation against repopulating caches with an
outdated result. Synchronization is reattached after Vite configuration restarts.
SSR rendering continues to consume the configured renderer's authored artifacts.
Explicit `components` registrations can resolve authored HTML/CSS package exports
without a consumer `dist` tree; monolithic auto-discovery retains its configured
`distDir` and filename conventions. Source-generation integration tests exercise
native fixture rendering, DSD hydration with DOM identity preserved, and live
HTML/CSS edits using those authored exports.

`virtual:fast-component-template/<tagName>` exposes the same prepared publisher
as a named `template` string after the generation readiness gate. Tags duplicated
across generated directories are ambiguous for this virtual API and rejected.
Ordinary filesystem inputs are identity-validated when this prepared-source API
is requested. Custom SSR entry points can compose styles, compile native artifacts,
and return the prepared publisher for hydration without independently resolving
or renaming a dependency. The existing artifact-oriented SSR helper remains
separate. Package-template regression coverage checks native DSD before hydration,
DOM reuse, consumer class bindings, separate CSS, and dependency HTML updates.

---

## Exports

| Specifier | Contents |
| ----------- | ---------- |
| `@microsoft/fast-test-harness` | `test`, `expect`, `CSRFixture`, `SSRFixture`, `createSSRRenderer`, `ComponentRegistration`, `RenderResult`, `SSRRendererOptions`, `installDomShim` |
| `@microsoft/fast-test-harness/server.mjs` | `startServer` |
| `@microsoft/fast-test-harness/ssr/render.js` | `createSSRRenderer`, `ComponentRegistration`, `RenderResult`, `SSRRendererOptions`, `renderTemplate`, `buildEntryHtml`, `buildState`, `parseDefaultValue` |
| `@microsoft/fast-test-harness/build/dom-shim.js` | `installDomShim` |
| `@microsoft/fast-test-harness/playwright.config.mjs` | Shared Playwright configuration |
| `@microsoft/fast-test-harness/vite.config.mjs` | Default shared Vite configuration; `createHarnessConfig`, `HarnessConfig`, `SourceComponent` |
| `@microsoft/fast-test-harness/public/*` | Static assets (base CSS reset) |

The SSR fixture generator returns `Promise<RenderResult>`; call `await render(queryObj)`.
It compiles arbitrary test HTML on demand as development tooling. Production
servers compile during the build and import generated modules or load native artifacts.
