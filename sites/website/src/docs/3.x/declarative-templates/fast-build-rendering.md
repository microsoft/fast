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

FAST Build uses the same component sources for server-rendered Declarative
Shadow DOM (DSD) and a client JavaScript bundle.
The server renders component instances before JavaScript runs. The client
hydrates those instances and can create additional instances using the converted
templates.

This guide configures the `fast build` and `fast convert` commands. For the rendering
contract and hydration behavior, see
[Server-Side Rendering](/docs/3.x/declarative-templates/server-rendering/).
For source syntax, see
[Writing f-templates](/docs/3.x/declarative-templates/f-templates/).

## Separate build-time and request-time work

Keep server preparation separate from the client bundle:

| Phase | Input | Output |
| --- | --- | --- |
| Server build | Entry HTML, component HTML and CSS, JSON state | Rendered HTML and a reusable server artifact |
| Client build | Original component HTML and separate CSS | TypeScript modules for the JavaScript bundler |
| Server request | Compiled artifact and JSON state | HTML containing DSD and hydration markers |

The CLI handles compilation and conversion. Request-time rendering uses the
native Node.js host without recompiling templates. The browser receives the
bundled component modules, not the build tools.

Install the packages in a Node.js project using Node 22.18.0 or later:

```shell
npm install @microsoft/fast-element @microsoft/fast-build
```

Run the following commands from the application root, using `npx fast` for the
installed CLI. The server deployment must include the supported native platform
package installed with FAST Build. The client bundler must support TypeScript
and FAST's module imports.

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

`src/entry.html`:

```html
<!doctype html>
<html lang="en">
    <head>
        <meta charset="utf-8">
        <title>FAST Build example</title>
    </head>
    <body>
        <build-card heading="{{heading}}"></build-card>
        <script type="module" src="/assets/client.js"></script>
    </body>
</html>
```

`src/state.json`:

```json
{
    "heading": "Rendered on the server"
}
```

The entry's `/assets/client.js` is a browser URL, not a component source path.
Configure the application's bundler and web server to publish the client bundle
at that URL; FAST Build does not create or host it.

## Configure and render the page

`fast-build.config.json`:

```json
{
    "entry": "./src/entry.html",
    "state": "./src/state.json",
    "output": "./dist/index.html",
    "server-artifact": "./generated/page.artifact.json",
    "components": [
        {
            "tagName": "build-card",
            "template": "./src/build-card.html",
            "stylesheet": "./src/build-card.css"
        }
    ]
}
```

```shell
npx fast build --config=fast-build.config.json
```

This writes `dist/index.html` with DSD, rendered state, inline component CSS,
and hydration markers. The existing `components[].stylesheet` field supplies
the CSS that FAST Build composes into the **server definition only**. No
additional composition configuration or build script is needed. The source HTML
and CSS remain unchanged.

List every required component explicitly in `components`, including nested
components. Each `template` file must contain exactly one `<f-template>` whose
`name` matches `tagName`; unlisted files are ignored.

`generated/page.artifact.json` caches the compiled page entry and component
registry. Subsequent builds reuse matching compiled inputs while rendering with
fresh state and options; changed template or stylesheet inputs replace the
cached artifact. Keep it in a trusted build cache, separate from authored inputs
and HTML output. Build rewrites the HTML output on each run.

All filesystem paths in a config resolve relative to that config file, including
component paths and generated outputs. CLI paths resolve relative to the working
directory, and CLI options override config values. Without `--config`, each
command looks for its own default config filename in the working directory.

## Convert f-templates for the client bundle

The client uses the original HTML template and separately registered CSS, rather
than cloning the server's inline stylesheet into new instances.

First create the class referenced by conversion. Keep registration out of this
module so importing it cannot register the component before hydration is enabled.

`src/build-card.ts`:

```ts
import { attr, FASTElement } from "@microsoft/fast-element";

export class BuildCard extends FASTElement {
    @attr heading = "";
}
```

`fast-convert.config.json`:

```json
{
    "syntax": "fast-v3-ts",
    "components": [
        {
            "tagName": "build-card",
            "template": "./src/build-card.html",
            "stylesheet": "./src/build-card.css",
            "clientModule": "./src/build-card.ts",
            "className": "BuildCard",
            "generated": "./src/generated/"
        }
    ]
}
```

Run conversion before the application's TypeScript/bundler build:

```shell
npx fast convert --config=fast-convert.config.json --overwrite
```

This generates:

- `src/generated/build-card.template.ts`, exporting `template`.
- `src/generated/build-card.styles.ts`, exporting `styles`.

Output names use `tagName`, not the source filename. TypeScript conversion
requires `clientModule`, its named `className` export, and a `generated`
directory. Generated templates use type-only class imports; conversion does not
execute the class, transpile TypeScript, bundle modules, or register elements.
The application's TypeScript build checks the class and binding properties.

Conversion creates missing output directories but refuses existing files unless
`--overwrite` or `"overwrite": true` is supplied. Stale outputs are not removed.
Keep generated directories separate from component inputs.

For `fast-v3-ts`, `stylesheet` produces a separate styles module; it is **not**
injected into the converted template. Authored `<style>` elements in source HTML
are preserved, so keep CSS separate when using this adopted-stylesheet setup.

## Bundle and register the client component

Create a bootstrap module that enables hydration before registration:

`src/client.ts`:

```ts
import { enableHydration } from "@microsoft/fast-element/hydration.js";
import { BuildCard } from "./build-card.js";
import { styles } from "./generated/build-card.styles.js";
import { template } from "./generated/build-card.template.js";

enableHydration();

await BuildCard.define({
    name: "build-card",
    template,
    styles,
});
```

Configure the application's bundler to transpile `src/client.ts` and the generated
modules, including legacy TypeScript decorators (`experimentalDecorators: true`
and `useDefineForClassFields: false`). Publish the resulting bundle at
`/assets/client.js`. The default server and client hydration marker formats match;
this example uses both defaults.

The component's `@attr` property reads the rendered `heading` attribute and
provides the observable state used by its template. Existing DSD instances
hydrate without replacing their server-rendered content. A new empty
`<build-card heading="Created on the client">` gets a new shadow root and a
view from the converted template.

On browsers supporting adopted stylesheets, FAST's default style strategy
attaches the separately registered CSS through `adoptedStyleSheets`. The server
inline stylesheet keeps DSD styled without JavaScript and during initialization.
Keeping it is valid. Optional application-owned cleanup must wait for successful
replacement style attachment **and** hydration completion, remove only identified
generated fallbacks, and preserve authored styles. Retain the fallback if
attachment fails.

## Optionally render per request

Instead of serving the build's `dist/index.html`, load the cached page artifact
once at server startup and render request-specific state:

```js
import { readFileSync } from "node:fs";
import { loadNativeHost } from "@microsoft/fast-build/native-host.mjs";

const Program = loadNativeHost();
const program = new Program(readFileSync("./generated/page.artifact.json"));

export function renderPage(heading) {
    const state = Buffer.from(JSON.stringify({ heading }), "utf8");
    return program.renderEntryJson(state).toString("utf8");
}
```

Return the result as an HTML response and serve the same client bundle.

:::note Style nonces
If CSP requires a fresh style nonce, pass
`program.renderEntryJson(state, { style: { nonce: responseNonce } })`
and authorize it in the response's style policy. Authored nonces are preserved.
This request option is not a config field and does not authorize client-created
styles; those need their own CSP-permitted delivery path.
:::

### Component-only server registry

If a host application owns page rendering and needs only component output, the
same component configuration can generate a separate native registry:

```shell
npx fast convert --config=fast-convert.config.json --syntax=server-native --output=./generated/components.artifact.json --overwrite
```

This also composes the configured stylesheet for SSR, but emits an empty page
entry and no client modules. Load `generated/components.artifact.json` with the
native host and use `renderHostJson("build-card", state)` for a complete component
host, or `renderShadowJson("build-card", state)` for its DSD fragment.
`renderEntryJson` renders a page entry; use the **build-produced**
`generated/page.artifact.json` for the page shown above. The native registry
does not use the TypeScript `clientModule`, `className`, or `generated` metadata.

{% endraw %}
