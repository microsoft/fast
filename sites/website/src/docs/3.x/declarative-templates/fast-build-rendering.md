---
id: declarative-fast-build-rendering
title: Using FAST Build
layout: 3x
eleventyNavigation:
  key: declarative-fast-build-rendering3x
  parent: declarative-templates3x
  title: Using FAST Build
navigationOptions:
  activeKey: declarative-fast-build-rendering3x
description: Render Declarative Shadow DOM with FAST Build and convert f-templates into modules for JavaScript bundles.
keywords:
  - fast-build
  - fast-convert
  - declarative shadow DOM
  - server-side rendering
  - hydration
  - bundler
---

FAST Build lets a build tool or bundler plugin use the same component sources
for server-rendered Declarative Shadow DOM (DSD) and a client JavaScript bundle.
The server renders component instances before JavaScript runs. The client
hydrates those instances and can create additional instances using the converted
templates.

This guide walks through the APIs a plugin can orchestrate. For the rendering
contract and hydration behavior, see
[Server-Side Rendering](/docs/3.x/declarative-templates/server-rendering/).
For source syntax, see
[Writing f-templates](/docs/3.x/declarative-templates/f-templates/).

## Separate build-time and request-time work

The plugin prepares two sets of outputs:

| Phase | Input | Output |
| --- | --- | --- |
| Server build | Entry HTML and component definitions | A compiled server artifact |
| Client build | Original component HTML and CSS | TypeScript modules for the JavaScript bundler |
| Server request | Compiled artifact and JSON state | HTML containing DSD and hydration markers |

Compilation and conversion use build-time WebAssembly APIs. Request-time
rendering uses the native Node.js host; it does not compile templates or load
the WebAssembly compiler. The browser receives the bundled component modules,
not the build tools.

Install the packages in a Node.js project using Node 22.18.0 or later:

```shell
npm install @microsoft/fast-element @microsoft/fast-build
```

The server deployment must include the supported native platform package
installed with FAST Build. The client bundler must support TypeScript and
FAST's module imports.

{% raw %}

## Author the component sources

Keep component HTML and CSS separate when the client will use adopted
stylesheets.

`src/build-card.html`:

```html
<f-template name="build-card">
    <template>
        <h2>{{heading}}</h2>
    </template>
</f-template>
```

`src/build-card.css`:

```css
:host {
    display: block;
}

h2 {
    color: rebeccapurple;
}
```

The server needs an inline stylesheet in each rendered shadow root so the page
is styled before client JavaScript runs. The client can instead attach the CSS
through adopted stylesheets. The plugin therefore composes CSS into the
**server definition only**.

## Generate the server artifact and client modules

The following build script demonstrates the operations a plugin performs.
Paths are relative to the application root; run it from that directory.

`scripts/build-fast.mjs`:

```js
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { writeServerArtifact } from "@microsoft/fast-build/server.js";
import {
    compose_f_template_styles_with_options,
} from "@microsoft/fast-build/wasm/microsoft_fast_build.js";
import {
    convert_stylesheet,
    convert_template,
} from "@microsoft/fast-build/wasm/convert/microsoft_fast_convert.js";

const originalHtml = readFileSync("./src/build-card.html", "utf8");
const cssText = readFileSync("./src/build-card.css", "utf8");
const composed = compose_f_template_styles_with_options(originalHtml, {
    kind: "inline",
    css: cssText,
    styleId: "build-card-styles-v1",
});

try {
    writeServerArtifact(
        "./generated/server.artifact.json",
        {
            entry: `<!doctype html>
                <html lang="en">
                    <head>
                        <meta charset="utf-8">
                        <title>FAST Build example</title>
                    </head>
                    <body>
                        <build-card heading="{{heading}}"></build-card>
                        <script type="module" src="/assets/client.js"></script>
                    </body>
                </html>`,
            templateSources: [composed.html],
        },
        { overwrite: true },
    );
} finally {
    composed.free();
}

mkdirSync("./src/generated", { recursive: true });

const converted = convert_template(originalHtml, "fast-v3-ts");
try {
    writeFileSync("./src/generated/build-card.template.ts", converted.output);
} finally {
    converted.free();
}

writeFileSync(
    "./src/generated/build-card.styles.ts",
    convert_stylesheet(cssText, "fast-v3-ts", "styles"),
);
```

Run the build step:

```shell
node scripts/build-fast.mjs
```

`writeServerArtifact` compiles the entry and raw named template sources into an
artifact that can be reused across requests. Include every component definition
required by the entry, including nested components, in `templateSources`.

`convert_template` returns TypeScript source exporting `template`.
`convert_stylesheet` returns TypeScript source exporting the requested name,
`styles` in this example. Conversion does not bundle, execute, or register the
component. Send these generated modules through the application's normal
TypeScript and JavaScript build.

**Convert `originalHtml`, not `composed.html`, for the client.** The converter
preserves `<style>` elements in its input. Converting the composed server
definition would put its inline fallback into the reusable client template,
causing new instances to clone that stylesheet instead of relying only on
separately registered styles.

A bundler plugin can expose the generated TypeScript through virtual modules
instead of writing files. It owns source resolution, dependency watching,
module identifiers, and rebuilding affected outputs. Keep the composition
result available while mapping any server-compilation diagnostics through its
source-location APIs.

## Render DSD on the server

Load the compiled artifact once when the server starts:

```js
import { readFileSync } from "node:fs";
import { loadNativeHost } from "@microsoft/fast-build/native-host.mjs";

const Program = loadNativeHost();
const program = new Program(
    readFileSync("./generated/server.artifact.json"),
);

export function renderPage(heading) {
    const state = Buffer.from(JSON.stringify({ heading }), "utf8");
    return program.renderEntryJson(state).toString("utf8");
}
```

Return the result as an HTML response. The rendered `<build-card>` contains
DSD with the heading, inline component CSS, and hydration markers. The
`heading` host attribute also carries the value that the client component reads.
Serve the bundled client entry at `/assets/client.js`, as referenced by the
entry HTML.

:::note Style nonces
FAST Build 0.24.0 and later support request-scoped style nonces.
If CSP requires one, generate it per response and call
`program.renderEntryJson(state, { style: { nonce: responseNonce } })`.
Authorize that same value in the response's effective style policy. The renderer
adds it to compiled styles without a nonce; authored nonces are preserved.
It is not baked into the artifact or client bundle. Existing DSD styles retain
their nonce during hydration, but the option does not authorize newly created
client styles.
:::

## Bundle and register the client component

Create a client entry that imports the generated modules:

`src/client.ts`:

```ts
import { attr, FASTElement } from "@microsoft/fast-element";
import { enableHydration } from "@microsoft/fast-element/hydration.js";
import { styles } from "./generated/build-card.styles.js";
import { template } from "./generated/build-card.template.js";

enableHydration();

export class BuildCard extends FASTElement {
    @attr heading = "";
}

await BuildCard.define({
    name: "build-card",
    template,
    styles,
});
```

Configure the application's bundler to compile this entry, including legacy
TypeScript decorators (`experimentalDecorators: true` and
`useDefineForClassFields: false`), into `/assets/client.js`. Enable hydration before
registering the components. The default server and client marker formats match;
if the server explicitly uses `markersV2: true`, configure client hydration with
`enableHydration({ markers: markers_v2 })` and import `markers_v2` from the same
hydration entry point.

The component's `@attr` property reads the rendered `heading` attribute and
provides the observable state used by its template. Existing DSD instances
hydrate without replacing their server-rendered content. A new empty
`<build-card heading="Created on the client">` gets a new shadow root and a
view from the converted template.

On browsers supporting adopted stylesheets, FAST's default style strategy
attaches the separately registered CSS through `adoptedStyleSheets`, reusing
compiled stylesheet objects. The reusable template contains no injected
`<style>`, so new instances do not need the server's style nonce for this path.
If an application uses style-element delivery instead, it needs a styling path
permitted by its CSP.

## Coordinate the stylesheet lifecycle

The server-composed style is an SSR fallback, identified in this example by
`data-fast-ssr-style="build-card-styles-v1"`. It keeps the component styled
without JavaScript and while the client initializes.

Keeping the fallback after adopted stylesheets attach is valid, but leaves its
rules active alongside the client stylesheet. If the integration removes it,
wait for both successful replacement stylesheet attachment and hydration
completion, then remove only matching generated fallbacks in that instance's
shadow root. Hydration completion alone does not establish successful style
attachment. Retain the fallback if attachment fails, and leave unrelated
authored styles untouched.

FAST Build and fast-convert do not implement this browser-side handoff. The
plugin or application owns any attachment tracking and optional cleanup.

{% endraw %}
