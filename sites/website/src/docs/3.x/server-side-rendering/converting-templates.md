---
id: ssr-converting-templates
title: Convert Templates
layout: 3x
eleventyNavigation:
  key: ssr-converting-templates3x
  parent: server-side-rendering3x
  title: Convert Templates
  order: 2
navigationOptions:
  activeKey: ssr-converting-templates3x
description: Convert FAST declarative HTML to a browser template module or a native server artifact.
---

# Convert Templates

Start with [Prerender a Page](/docs/3.x/server-side-rendering/prerendering/).
Keep `greeting-card.html` as the source for both prerendering and conversion.

**`greeting-card.html`**

{% raw %}
```html
<f-template name="greeting-card">
    <template>
        <p>Hello, {{recipient}}!</p>
        <button type="button" @click="{greetFast()}">Greet FAST</button>
    </template>
</f-template>
```
{% endraw %}

Use `fast-v3-ts` to generate a browser template that does not need a runtime
`<f-template>` publisher. Use `server-native` to compile named components for a
Node server that renders with request-specific state. You can use either target
on its own, or use both with the same source.

## Generate a browser template

The `components` configuration for this target uses a `.ts` file with a
named export for the component class. Replace the example's `greeting-card.js` with
`greeting-card.ts` in the project root. Keep the class unregistered here.

**`greeting-card.ts`**

```ts
import { FASTElement } from "@microsoft/fast-element";

export class GreetingCard extends FASTElement {
    declare recipient?: string;

    greetFast() {
        this.recipient = "FAST";
    }
}
```

The `declare` field supplies a type without emitting a runtime field.
The element definition will still make `recipient` an observable attribute.

With `@microsoft/fast-build` 0.23.0 or later, create
`fast-convert.config.json` in the project root.

**`fast-convert.config.json`**

```json
{
    "syntax": "fast-v3-ts",
    "components": [
        {
            "tagName": "greeting-card",
            "template": "./greeting-card.html",
            "clientModule": "./greeting-card.ts",
            "className": "GreetingCard",
            "generated": "./generated"
        }
    ]
}
```

Paths in `components` are relative to the config file. `tagName` must match
the name of the single `<f-template>` in `template`. `clientModule` and
`className` identify the type the converter imports; it does not execute the
component module. `generated` is an output directory, and the template
filename comes from `tagName`.

Run this command from the project root:

```sh
npx fast convert --config=fast-convert.config.json
```

The converter creates `./generated/greeting-card.template.ts` with a named
`template` export. If you configure a separate `stylesheet` input, it also
emits a `.styles.ts` module. On regeneration, pass `--overwrite` or set
`"overwrite": true` in the config to replace existing output files. By default,
the converter refuses to replace them.

Replace `main.js`, which the prerendered `index.html` already imports.

**`main.js`**

```js
import { enableHydration } from "@microsoft/fast-element/hydration.js";
import { GreetingCard } from "./greeting-card.ts";
import { template } from "./generated/greeting-card.template.ts";

enableHydration();

GreetingCard.define({
    name: "greeting-card",
    template,
    attributes: ["recipient"],
});
```

Pass the generated `template` directly rather than calling
`declarativeTemplate()`. The browser does not need the `<f-template>`
publisher or the authored template file, but the generated `index.html` still
needs its server-rendered shadow DOM and hydration markers. Enable hydration
before defining the element so FAST can reuse the existing DOM. Serve the page
with `npx vite` and click **Greet FAST** to see the text change to **Hello, FAST!**

Vite can import the `.ts` files directly and transpile them for the browser.
It does not type-check them. Use a separate TypeScript check, such as
`tsc --noEmit` in a configured TypeScript project, to check the generated
template against the class. If you emit JavaScript before serving the page,
import the emitted `.js` files instead: `./greeting-card.js` and
`./generated/greeting-card.template.js` with the same directory layout.

Conversion supports a restricted expression grammar, not arbitrary JavaScript.
For example, use identifier-based paths such as `user.name`, not bracket access
or optional chaining. See the
[TypeScript conversion expression subset](https://github.com/microsoft/fast/blob/main/packages/fast-build/docs/template-expressions.md).

## Compile named components for Node

The prerendered `index.html` is already ready to serve. Compile a native
artifact instead when you need to render a component with different state for
each request. Reuse `fast-convert.config.json` and override its syntax on the
command line:

```sh
npx fast convert --config=fast-convert.config.json --syntax=server-native --output=./server/greeting-card.artifact.json
```

The native target accepts the same component record but does not generate or
use browser modules. A native-only record needs just `tagName` and `template`.
This command writes one JSON artifact containing the named component registry
with an empty page entry. It does not generate HTML or change `index.html`.

On the deployment target, use Node 22.18.0 or later and install
`@microsoft/fast-build` with optional dependencies enabled so the package can
load its platform-specific native renderer. Keep the artifact out of the browser
bundle and public assets.

**`server/render-greeting.mjs`**

```js
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { loadNativeHost } from "@microsoft/fast-build/native-host.mjs";

const Program = loadNativeHost();
const program = new Program(
    readFileSync(new URL("./greeting-card.artifact.json", import.meta.url)),
);

function renderGreeting(recipient) {
    const state = Buffer.from(JSON.stringify({ recipient }), "utf8");
    return program.renderHostJson("greeting-card", state).toString("utf8");
}

console.log(renderGreeting("World"));
console.log(renderGreeting("Renée"));
```

Run `node server/render-greeting.mjs` from the project root. Each call produces
a complete `<greeting-card>` host with Declarative Shadow DOM and its own
greeting. In a server, load the artifact once at startup and reuse the program
for requests. The request path does not need the compiler.

`renderHostJson` does not automatically turn state into host attributes. If
you hydrate this output, also supply the initial `recipient` on the host so
the browser can read it.

For request-time rendering of a full page, compile an artifact with a page
entry and follow the [native Node execution reference](/docs/3.x/declarative-templates/server-rendering/#native-node-execution).

Next, [lazy-load the browser template](/docs/3.x/server-side-rendering/lazy-loading/)
to defer loading and registering the component.
