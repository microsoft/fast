---
id: ssr-lazy-loading
title: Lazy-Load Templates
layout: 3x
eleventyNavigation:
  key: ssr-lazy-loading3x
  parent: server-side-rendering3x
  title: Lazy-Load Templates
  order: 3
navigationOptions:
  activeKey: ssr-lazy-loading3x
description: Hydrate prerendered FAST elements on demand by loading a converted module or fetching an authored template.
---

{% raw %}

# Lazy-Load Templates

You can display a prerendered component immediately and defer its template
request and registration until the component is near the viewport or the user
asks to interact. Until registration, the server-rendered greeting is visible,
but its **Greet FAST** button has no client event handler.

Start with [Prerender a Page](/docs/3.x/server-side-rendering/prerendering/).
Keep the `greeting-card` host in the rendered `index.html` and keep the
`./main.js` module script. The examples below are alternative replacements for
`main.js`, not two definitions to run together. In both cases, import the
unregistered `GreetingCard` class, leave the prerendered nodes and hydration
markers intact, and keep the same initial `recipient` on the server and client.

## Import a converted template near the viewport

Follow [Convert Templates](/docs/3.x/server-side-rendering/converting-templates/)
to generate `./generated/greeting-card.template.ts`. Replace `main.js` with:

```js
import { enableHydration, StopHydration } from "@microsoft/fast-element/hydration.js";
import { GreetingCard } from "./greeting-card.ts";

enableHydration({ stopHydration: StopHydration.never });

const card = document.querySelector("greeting-card");
const serverButton = card.shadowRoot.querySelector("button");
let definition;

function loadGreetingCard() {
    return (definition ??= import("./generated/greeting-card.template.ts").then(
        ({ template }) =>
            GreetingCard.define({
                name: "greeting-card",
                attributes: ["recipient"],
                template,
            }),
    ));
}

async function activateGreetingCard() {
    try {
        await loadGreetingCard();
        console.log("Hydrated:", await card.$fastController.isHydrated);
        console.log(
            "Reused server button:",
            card.shadowRoot.querySelector("button") === serverButton,
        );
    } catch (error) {
        console.error("Could not load the greeting card. Reload to try again.", error);
    }
}

const observer = new IntersectionObserver(
    entries => {
        if (entries.some(entry => entry.isIntersecting)) {
            observer.disconnect();
            void activateGreetingCard();
        }
    },
    { rootMargin: "200px" },
);
observer.observe(card);
```

Vite can import the TypeScript source directly. If you compile the TypeScript
to JavaScript and serve the emitted ES modules directly, import the emitted
`./greeting-card.js` and use
`import("./generated/greeting-card.template.js")`.

To try this with an initially offscreen card, insert
`<div aria-hidden="true" style="height: 150vh"></div>` before the host in
`entry.html`. From the project root, rebuild the page and preview the production
bundle so Vite's development dependency optimization doesn't interfere with the
network check:

```sh
npx fast build --config=fast-build.config.json
npx vite build
npx vite preview
```

In DevTools, disable the cache and reload at the top of the page. The Network
panel should show no request for the `greeting-card.template` chunk until you
scroll within 200 pixels of the card. The console should then report
`Hydrated: true` and `Reused server button: true`. Click **Greet FAST** and check
that `Hello, Ada!` changes to `Hello, FAST!`.

## Fetch an authored template on click

Use this option if you want to ship the original HTML instead of a converted
module. The `greeting-card.html` from the prerendering guide contains a template
publisher, not a rendered page or a rendered component:

```html
<f-template name="greeting-card">
    <template>
        <p>Hello, {{recipient}}!</p>
        <button type="button" @click="{greetFast()}">Greet FAST</button>
    </template>
</f-template>
```

Copy that trusted, authored file to Vite's public directory from your project
root. Vite serves it as `templates/greeting-card.html` under the configured
base path and copies it to the same relative location in the production output.
Refresh the copy whenever the authored template changes so it matches the
prerendered markup. Do not copy the rendered `index.html` or its shadow DOM here.

```sh
mkdir -p public/templates
cp greeting-card.html public/templates/greeting-card.html
```

Add this control to `entry.html` after the `greeting-card` host and before the
`./main.js` script. Keep it outside the host so it can be used before the card
upgrades. Rebuild `index.html` with `npx fast build --config=fast-build.config.json`.

```html
<button type="button" id="load-greeting-card" hidden>Enable greeting card</button>
<p id="greeting-card-status" role="status"></p>
```

Replace `main.js` with this version. It assumes the original `greeting-card.js`;
if you renamed the class file for conversion, use `./greeting-card.ts` in Vite.

```js
import { declarativeTemplate } from "@microsoft/fast-element/declarative.js";
import { enableHydration, StopHydration } from "@microsoft/fast-element/hydration.js";
import { GreetingCard } from "./greeting-card.js";

enableHydration({ stopHydration: StopHydration.never });

const card = document.querySelector("greeting-card");
const serverButton = card.shadowRoot.querySelector("button");
const loadButton = document.querySelector("#load-greeting-card");
const status = document.querySelector("#greeting-card-status");
let definition;

function loadGreetingCard() {
    return (definition ??= (async () => {
        const url = `${import.meta.env.BASE_URL}templates/greeting-card.html`;
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`Template request failed: ${response.status}`);
        }

        const parsed = document.createElement("template");
        parsed.innerHTML = await response.text();
        const publisher = parsed.content.firstElementChild;
        if (
            parsed.content.children.length !== 1 ||
            !publisher?.matches('f-template[name="greeting-card"]') ||
            !publisher.querySelector(":scope > template")
        ) {
            throw new Error("Expected the authored greeting-card template publisher.");
        }

        const defined = GreetingCard.define({
            name: "greeting-card",
            attributes: ["recipient"],
            template: declarativeTemplate(),
        });
        document.body.append(publisher);
        return defined;
    })());
}

loadButton.addEventListener("click", async () => {
    loadButton.disabled = true;
    status.textContent = "Loading…";

    try {
        await loadGreetingCard();
        const hydrated = await card.$fastController.isHydrated;
        status.textContent = hydrated
            ? "Greeting card ready."
            : "Greeting card did not hydrate.";
        console.log("Hydrated:", hydrated);
        console.log(
            "Reused server button:",
            card.shadowRoot.querySelector("button") === serverButton,
        );
    } catch (error) {
        status.textContent = "Could not load the greeting card. Reload to try again.";
        console.error(error);
    }
});
loadButton.hidden = false;
```

Do not await `GreetingCard.define()` before appending the publisher. The
definition promise waits for a connected `<f-template>` with the matching
name. Append the publisher to the document, then wait for the definition.
For route-triggered loading, call the same `loadGreetingCard()` from your route
activation code instead of the click handler.

Run `npx vite` and reload with the DevTools cache disabled. The Network panel
should show no `templates/greeting-card.html` request until you click
**Enable greeting card**. After the request, check for **Greeting card ready.**
and both `true` values in the console. Then click **Greet FAST** to see
`Hello, FAST!`. Without JavaScript the activation control stays hidden and
the prerendered greeting remains readable.

## Keep later hydration enabled

Call `enableHydration({ stopHydration: StopHydration.never })` before defining
any prerendered FAST elements so that later hosts can still hydrate after the
initial batch. In this mode, the global `whenHydrated()` intentionally stays
pending. Await the target host's `$fastController.isHydrated` after registration
instead; it resolves to `true` for successful hydration, not just a successful
module import or template download.

A tag can only be registered once per custom element registry. Both examples
cache one promise for loading and defining the tag. That registration upgrades
all connected instances of the tag in that registry, not just the observed or
activated card. If loading fails, fix the error and reload to retry; the examples
do not attempt to register the tag again on the same page.

## Inserting server-rendered fragments

On a full page navigation, the browser parses `<template shadowrootmode="open">`
as Declarative Shadow DOM (DSD). To insert a server-rendered fragment into an
existing page, use a DSD-aware parser such as `Element.setHTMLUnsafe()` in
supporting browsers, and only pass trusted HTML. `innerHTML` does not create
declarative shadow roots. The detached `<template>` parser in the fetch example
is appropriate for a trusted raw publisher because it uses an ordinary
`<template>` and does not contain a rendered shadow root.

{% endraw %}
