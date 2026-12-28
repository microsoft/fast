---
id: ssr-prerendering
title: Prerender a Page
layout: 3x
eleventyNavigation:
  key: ssr-prerendering3x
  parent: server-side-rendering3x
  title: Prerender a Page
  order: 1
navigationOptions:
  activeKey: ssr-prerendering3x
description: Use FAST Build to generate a static HTML page and FAST Element to hydrate it in the browser.
---

{% raw %}

# Prerender a Page

Build a greeting card that shows **Hello, Ada!** before JavaScript runs and
changes to **Hello, FAST!** when you click a button. FAST Build turns a page
template and JSON data into an `index.html` file with rendered content. FAST
Element then makes that content interactive in the browser without replacing
the card's shadow DOM.

## 1. Set up the project

Use Node.js 22.18.0 or later and a current browser with Declarative Shadow DOM
support. This example uses FAST Element 3.x and the `components` configuration
available in FAST Build 0.23 and later. Vite serves the generated page and
resolves its npm imports in the browser.

```sh
mkdir fast-prerender-demo
cd fast-prerender-demo
npm init -y
npm install @microsoft/fast-element@3
npm install --save-dev --include=optional "@microsoft/fast-build@>=0.23.0 <1" vite@7
```

Create the following files in `fast-prerender-demo`, alongside `package.json`.

## 2. Write the page and component template

**`entry.html`**

```html
<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Prerender a FAST page</title>
</head>
<body>
    <greeting-card recipient="{{recipient}}"></greeting-card>
    <script type="module" src="./main.js"></script>
</body>
</html>
```

**`state.json`**

```json
{
    "recipient": "Ada"
}
```

**`greeting-card.html`**

```html
<f-template name="greeting-card">
    <template>
        <p>Hello, {{recipient}}!</p>
        <button type="button" @click="{greetFast()}">Greet FAST</button>
    </template>
</f-template>
```

**`fast-build.config.json`**

```json
{
    "entry": "entry.html",
    "state": "state.json",
    "output": "index.html",
    "components": [
        {
            "tagName": "greeting-card",
            "template": "./greeting-card.html"
        }
    ]
}
```

Each `components` entry tells FAST Build which source file to use for a tag in
the page. The file must contain exactly one named `<f-template>` matching
`tagName`. Paths in this config are relative to the config file.

The `{{recipient}}` binding in `entry.html` reads the page state from
`state.json`. FAST Build writes `recipient="Ada"` on the host and uses that
value for `{{recipient}}` inside the card's shadow template. The build does not
run `greetFast()` or load the component class; the `@click` binding runs only
in the browser.

## 3. Add the browser code

**`greeting-card.js`**

```js
import { FASTElement } from "@microsoft/fast-element";

export class GreetingCard extends FASTElement {
    greetFast() {
        this.recipient = "FAST";
    }
}
```

**`main.js`**

```js
import { declarativeTemplate } from "@microsoft/fast-element/declarative.js";
import { enableHydration } from "@microsoft/fast-element/hydration.js";
import publisherHtml from "./greeting-card.html?raw";
import { GreetingCard } from "./greeting-card.js";

enableHydration();

const publisher = document.createElement("template");
publisher.innerHTML = publisherHtml;
document.body.append(publisher.content);

await GreetingCard.define({
    name: "greeting-card",
    attributes: ["recipient"],
    template: declarativeTemplate(),
});
```

Call `enableHydration()` before defining the element so FAST can reuse the
prerendered nodes when the element upgrades. Vite's `?raw` import loads the same
authored template as text. The detached `<template>` parses this trusted project
file, and appending its content connects the `<f-template>` publisher so
`declarativeTemplate()` can find it by name. Do not use this pattern to insert
user-supplied HTML.

The `attributes` option maps the host's `recipient` attribute to a reactive
property. FAST reads the initial value from the host, so the browser does not
need to load `state.json`. After hydration, `greetFast()` updates the property on
that instance; it does not change `state.json` or the generated page.

## 4. Build and verify

From the project directory, run:

```sh
npx fast build --config=fast-build.config.json
npx vite
```

FAST Build reads `entry.html` and writes `index.html`, which is the page Vite
serves at its root URL. In the generated file, the relevant markup looks like
this (formatted for readability):

```html
<greeting-card recipient="Ada">
    <template shadowrootmode="open">
        <p>Hello, <!--fe:b-->Ada<!--fe:/b-->!</p>
        <button type="button" data-fe="1">Greet FAST</button>
    </template>
</greeting-card>
```

The browser turns `<template shadowrootmode="open">` into a shadow root as it
parses the page. The `fe:b` and `fe:/b` comments mark the bound text, and
`data-fe="1"` marks the button's event binding. FAST uses those markers to find
the existing nodes during hydration. If you minify or otherwise process the
generated HTML, preserve the Declarative Shadow DOM markup, FAST comments, and
`data-fe` attributes.

1. Open the local URL printed by Vite. Disable JavaScript and reload. You should
   see **Hello, Ada!** and the **Greet FAST** button, but clicking the button
   won't change the greeting.
2. Re-enable JavaScript and reload. To confirm that FAST reused the prerendered
   content, run `await document.querySelector("greeting-card").$fastController.isHydrated`
   in the browser console; it should resolve to `true`.
3. Click **Greet FAST**. The greeting should change to **Hello, FAST!**.

Rerun FAST Build whenever you change `entry.html`, `state.json`, or
`greeting-card.html` to keep the generated HTML in sync. For a production build,
run `npx vite build` after FAST Build and deploy the `dist/` directory to a
static host.

## Next steps

- [Convert Templates](/docs/3.x/server-side-rendering/converting-templates/) to
  use a compiled browser template instead of publishing raw HTML.
- [Lazy-Load Templates](/docs/3.x/server-side-rendering/lazy-loading/) to load
  the card's template and register the component only when needed.
- See the [Rendering and Hydration Reference](/docs/3.x/declarative-templates/server-rendering/)
  for request-time rendering, the output format, and troubleshooting.

{% endraw %}
