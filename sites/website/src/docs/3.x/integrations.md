---
id: integrations
title: Integrations
layout: 3x
eleventyNavigation:
  key: integrations3x
  title: Integrations
navigationOptions:
  activeKey: integrations3x
keywords:
  - integrations
  - angular
  - asp.net
  - aurelia 2
  - ember
  - jest
  - react
  - rollup
  - svelte
  - vite
  - vitest
  - vue
  - webpack
  - web components
---

# Integrations

If your project includes one of the popular frameworks below, we've included some helpful tips.

Natively supported, no additional configuration needed:

- ASP.NET
- Ember
- Svelte
- Vite
- Vue
- Webpack

## Angular

[Angular](https://angular.io/) works well with web components, 

To work with typings within Angular, check out their documentation on [custom typings](https://angular.io/guide/elements#typings-for-custom-elements).

## Aurelia 2

FAST works flawlessly with Aurelia 2, with full integration into the binding engine and component model.

### Enabling two-way bindings

Aurelia knows by default how to listen for changes in native elements. Now we need to teach it how to listen for changes in FAST elements. You can do so by [extending its templating syntax](https://docs.aurelia.io/examples/integration/ms-fast). 

You can either use a [wrapper](https://www.npmjs.com/package/aurelia-fast-adapter) developed by the community or teach Aurelia manually:

### Import and register `aurelia-fast-adapter`

Start by installing the adapter

```ts
npm install aurelia-fast-adapter
```

and then simply register it from your `src/main.ts`:

```ts
// src/main.ts

import { FASTAdapter } from 'aurelia-fast-adapter';

Aurelia
  .register(FASTAdapter) // add this line
  // other registrations...
  .start();
```

If you use FAST in its default configuration that's all you need to do. But if you changed the prefix of your components to something else, you can customize the adapter as such:

```ts
// src/main.ts

import { FASTAdapter } from 'aurelia-fast-adapter';

Aurelia
  .register(FASTAdapter.customize({withPrefix: 'my-custom-prefix'}) // customized with prefix
  .start();
```

Also, in case you have local components that require two-way binding, you can adjust the adapter before to register it as such:

```ts
// src/main.ts

import { FASTAdapter } from 'aurelia-fast-adapter';

// this line will tell the adapter that it must use two-way binding on the <my-custom-prefix-date-field> component and use this two-way binding on the `value` property. It's possible to add several properties at once if necessary
FASTAdapter.tags['DATE-FIELD'] = ['value'];

Aurelia
  .register(FASTAdapter.customize({withPrefix: 'my-custom-prefix'})
  .start();
```

Congratulations! You're now set up to use FAST and Aurelia 2!

### Manually teach Aurelia 2 about two-way binding:

If the example doesn't seem obvious, the following prerequisite reads are recommended:

* [extending Aurelia templating syntax](https://docs.aurelia.io/app-basics/extending-templating-syntax)

The following is a code example of how to teach Aurelia to work seamlessly with Microsoft FAST.

```typescript
import { AppTask, IContainer, IAttrMapper, NodeObserverLocator } from 'aurelia';

Aurelia.register(AppTask.beforeCreate(IContainer, container => {
  const attrMapper = container.get(IAttrMapper);
  const nodeObserverLocator = container.get(NodeObserverLocator);
  attrMapper.useTwoWay((el, property) => {
    switch (el.tagName) {
      case 'FAST-SLIDER':
      case 'FAST-TEXT-FIELD':
      case 'FAST-TEXT-AREA':
        return property === 'value';
      case 'FAST-CHECKBOX':
      case 'FAST-RADIO':
      case 'FAST-RADIO-GROUP':
      case 'FAST-SWITCH':
        return property === 'checked';
      case 'FAST-TABS':
        return property === 'activeid';
      default:
        return false;
    }
  });

  // Teach Aurelia what events to use to observe properties of elements.
  // Because FAST components all use a single change event to notify,
  // we can use a single common object
  const valuePropertyConfig = { events: ['input', 'change'] };
  nodeObserverLocator.useConfig({
    'FAST-CHECKBOX': {
      checked: valuePropertyConfig
    },
    'FAST-RADIO': {
      checked: valuePropertyConfig
    },
    'FAST-RADIO-GROUP': {
      value: valuePropertyConfig
    },
    'FAST-SLIDER': {
      value: valuePropertyConfig
    },
    'FAST-SWITCH': {
      checked: valuePropertyConfig
    },
    'FAST-TABS': {
      activeid: valuePropertyConfig
    },
    'FAST-TEXT-FIELD': {
      value: valuePropertyConfig
    },
    'FAST-TEXT-AREA': {
      value: valuePropertyConfig
    }
  });
}))
```

## Jest (CommonJS)

Jest normally skips transforms in `node_modules`. FAST Element is published
as ESM. For CommonJS tests using Babel, the configuration below transforms
its JavaScript to CommonJS and makes an exception for the package. Newer
Jest and Node versions can also load some ESM modules directly; consult
[Jest's ESM guide](https://jestjs.io/docs/ecmascript-modules#require-of-esm)
for the requirements.

For a JavaScript CommonJS project using npm, install FAST Element and the
Jest dependencies. Keep `babel-jest` and `jest-environment-jsdom` on the
same major version as Jest. Babel 7 is used here for compatibility with
Jest 29's `babel-jest` peer dependency.

```sh
npm install @microsoft/fast-element
npm install --save-dev jest babel-jest jest-environment-jsdom @babel/core@7 @babel/plugin-transform-modules-commonjs@7
```

In `jest.config.cjs`:

```js
module.exports = {
  testEnvironment: "node",
  transform: {
    "^.+\\.js$": ["babel-jest", {
      plugins: ["@babel/plugin-transform-modules-commonjs"]
    }]
  },
  transformIgnorePatterns: ["/node_modules/(?!@microsoft/fast-element/)"]
};
```

This JavaScript-only example transforms `.js` files. Jest's default Babel
pattern also matches `.jsx`, `.ts`, and `.tsx`, but those languages may
need additional presets or transformers. If your project uses `ts-jest`,
keep its TypeScript transformer and add the JavaScript Babel transform
separately, together with the FAST Element exception. See
[ts-jest's presets](https://kulshekhar.github.io/ts-jest/docs/getting-started/presets)
and [Jest's code transformation guide](https://jestjs.io/docs/code-transformation).

This example requires no additional FAST Element runtime package
exceptions. Add exceptions for other ESM-only packages imported directly
or transitively as needed. Preserve unrelated ignore patterns in your
existing configuration. The example uses npm's layout; for pnpm or other
layouts, see [Jest's transformIgnorePatterns documentation](https://jestjs.io/docs/configuration#transformignorepatterns-arraystring).

FAST Element accesses browser DOM APIs during module initialization.
Tests that import it (directly or indirectly) need a DOM environment
before importing it. Use jsdom for component tests, for example in
`greeting.test.js`:

```js
/** @jest-environment jsdom */
const { FASTElement, html, css } = require("@microsoft/fast-element");

test("renders styled FAST element", async () => {
  class Greeting extends FASTElement {}
  await Greeting.define({
    name: "test-greeting",
    template: html`<span>Hello</span>`,
    styles: css`span { color: red; }`
  });
  const element = document.createElement("test-greeting");
  try {
    document.body.append(element);
    expect(element.shadowRoot.querySelector("span").textContent).toBe("Hello");
  } finally {
    element.remove();
  }
});
```

Assert the intended element's text rather than the entire shadow root,
which can include style text. jsdom is useful for DOM and component
behavior. Use a real browser for visual rendering, layout, accessibility,
and native Declarative Shadow DOM parsing or SSR hydration. For FAST
component testing in a browser, see the Playwright-based
[FAST Test Harness](https://github.com/microsoft/fast/tree/main/packages/fast-test-harness#readme).
Register a custom element name only once per registry.

If you also use FAST Build for compilation or server-side rendering,
install it separately. See the [FAST Build README](https://github.com/microsoft/fast/tree/main/packages/fast-build#readme)
for Node.js requirements and module interoperability.

```sh
npm install @microsoft/fast-build
```

For build-time tests, use Jest's Node environment. The public
`@microsoft/fast-build/server.js` entry point and the WASM wrapper it
loads are CommonJS and do not need an exception in
`transformIgnorePatterns`. For example, in `build.test.js`:

```js
const { compileServerArtifact } = require("@microsoft/fast-build/server.js");

test("compiles public server artifact", () => {
  const bytes = compileServerArtifact("<p>Hello</p>");
  expect(bytes.byteLength).toBeGreaterThan(0);
});
```

Run the tests with `npx jest`.

The CommonJS configuration does not cover the ESM
`@microsoft/fast-build/native-host.mjs` entry point. For native ESM
tests, see [Jest's ECMAScript Modules guide](https://jestjs.io/docs/ecmascript-modules).

## React

See the [React documentation](https://react.dev/reference/react-dom/components#custom-html-elements) on including custom elements.

## Rollup

In your `rollup.config.js` file in the root of your project folder can look something like this:

```js
import transformTaggedTemplate from 'rollup-plugin-transform-tagged-template';
import typescript from '@rollup/plugin-typescript';
import resolve from '@rollup/plugin-node-resolve';
import cleaner from 'rollup-plugin-cleaner';
import copy from 'rollup-plugin-copy';
import serve from 'rollup-plugin-serve';
import terser from '@rollup/plugin-terser';

export default {
  input: 'src/main.ts',
  output: {
    file: 'dist/bundle.js',
    name: 'bundle',
    format: 'umd',
    sourcemap: true
  },
  plugins: [
    transformTaggedTemplate({
      tagsToProcess: ['html','css'],
      parserOptions: {
        sourceType: "module",
        plugins: [
            "typescript",
            [
                "decorators",
                { decoratorsBeforeExport: true }
            ]
        ]
      },
      transformer(data) {
          data = data.replace(/\s([{}()>~+=^$:!;])\s/gm, '$1');
          data = data.replace(/([",[]])\s+/gm, '$1');
          data = data.replace(/\s{2,}/gm, ' ');
          return data.trim();
      }
    }),
    typescript(),
    resolve(),
    cleaner({
      targets: [
      'dist'
      ]
    }),
    copy({
      targets: [
        { src: 'index.html', dest: 'dist' },
      ]
    }),
    serve({
      open: true,
      contentBase: 'dist'
    }),
    terser(),
  ]
};
```

Let's go over a few of the plugins we would suggest using:
- `transformTaggedTemplate` minifies content within tagged templates (e.g. html and css)
- `typescript` allows us to write our source files in TypeScript.
- `resolve` allows us to import modules installed from npm, like `@microsoft/fast-element`.

## TypeScript

Here's an example starter `tsconfig.json` that you can use:

```json
{
  "compilerOptions": {
    "pretty": true,
    "target": "ES2015",
    "module": "ES2015",
    "moduleResolution": "node",
    "importHelpers": true, // when using decorators this allows for the smallest footprint using tslib
    "experimentalDecorators": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "noEmitOnError": true,
    "strict": true,
    "outDir": "dist/build",
    "rootDir": "src",
    "lib": [
      "dom",
      "esnext"
    ]
  },
  "include": [
    "src"
  ]
}
```

Note the inclusion of `"dom"` and `"experimentalDecorators"`.

You can learn more about `tsconfig.json` options in [the official TypeScript documentation](https://www.typescriptlang.org/docs/handbook/tsconfig-json.html).

:::note
Do not set `useDefineForClassFields` to `true` in your `tsconfig.json` if you are using decorators (e.g. `ExperimentalDecorators`). These two features conflict at present. This will be resolved in future versions of TypeScript and FAST.
:::

## Vitest

For a standalone npm project using Vitest with JavaScript ES modules,
use jsdom for FAST Element and Vitest's default Node environment for
FAST Build. The Jest CommonJS transform configuration above is not needed
for these examples.

```sh
npm install @microsoft/fast-element
npm install --save-dev vitest jsdom
```

In `greeting.test.mjs`, select jsdom with the per-file environment comment:

```js
// @vitest-environment jsdom
import { expect, test } from "vitest";
import { FASTElement, html, css } from "@microsoft/fast-element";

test("renders styled FAST element", async () => {
  class Greeting extends FASTElement {}
  await Greeting.define({
    name: "test-greeting",
    template: html`<span>Hello</span>`,
    styles: css`span { color: red; }`
  });
  const element = document.createElement("test-greeting");
  try {
    document.body.append(element);
    expect(element.shadowRoot.querySelector("span").textContent).toBe("Hello");
  } finally {
    element.remove();
  }
});
```

To test FAST Build, install it separately:

```sh
npm install @microsoft/fast-build
```

In `build.test.mjs`, use the default Node environment and import the
public server API:

```js
import { expect, test } from "vitest";
import { compileServerArtifact } from "@microsoft/fast-build/server.js";

test("compiles public server artifact", () => {
  const bytes = compileServerArtifact("<p>Hello</p>");
  expect(bytes.byteLength).toBeGreaterThan(0);
});
```

Run the tests with `npx vitest run`. The `.mjs` extension makes the
example's module format explicit. See [Vitest's test environment guide](https://vitest.dev/guide/environment)
for more information.

See the [FAST Build module interoperability guide](https://github.com/microsoft/fast/tree/main/packages/fast-build#module-interoperability)
for the public server API and CommonJS WASM wrappers.
