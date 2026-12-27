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

Jest normally skips transforms in `node_modules`. In a CommonJS test suite,
`@microsoft/fast-element` needs both a module transform and an exception to
that rule: its published JavaScript is ESM. The following setup is for a
JavaScript CommonJS project using npm and Jest 29. Keep `babel-jest` and
`jest-environment-jsdom` on the same major version as Jest.

```sh
npm install @microsoft/fast-element@3.1
npm install --save-dev jest@29 babel-jest@29 jest-environment-jsdom@29 @babel/core@7 @babel/plugin-transform-modules-commonjs@7
```

In `jest.config.cjs`, allow only FAST Element from `node_modules` through the
transform:

```js
module.exports = {
    transform: {
        "^.+\\.js$": [
            "babel-jest",
            { plugins: ["@babel/plugin-transform-modules-commonjs"] },
        ],
    },
    transformIgnorePatterns: ["/node_modules/(?!@microsoft/fast-element/)"],
};
```

FAST Element 3.1.4 has no runtime package dependencies. If your application
also imports another ESM-only package, such as `@microsoft/fast-router`,
you may need additional exceptions for that package and any ESM-only
dependencies it loads. This example does not cover those packages.
The ignore pattern assumes npm's layout; for pnpm's nested paths, see
Jest's [`transformIgnorePatterns` documentation](https://jestjs.io/docs/29.7/configuration#transformignorepatterns-arraystring).

The transform above matches only `.js` files. If your project already uses
a transformer for TypeScript or JSX, preserve that transformer and integrate
the FAST Element exception into your existing configuration rather than
replacing it wholesale. See Jest's [code transformation guide](https://jestjs.io/docs/29.7/code-transformation).

Use jsdom for tests that register elements. For example, in `greeting.test.js`:

```js
/** @jest-environment jsdom */
const { FASTElement, html } = require("@microsoft/fast-element");

test("renders a FAST element", async () => {
    class Greeting extends FASTElement {}
    await Greeting.define({ name: "test-greeting", template: html`<span>Hello</span>` });
    const element = document.createElement("test-greeting");
    document.body.append(element);
    expect(element.shadowRoot.textContent).toBe("Hello");
});
```

If your project also uses FAST Build for compilation or server-side rendering,
install it separately. FAST Build 0.25.0 requires Node.js 22.18.0 or later.

```sh
npm install @microsoft/fast-build@0.25
```

For build-time tests, use Jest's default Node environment. The
`@microsoft/fast-build/server.js` entry point and the WASM wrapper it loads
are CommonJS; neither needs an exception in `transformIgnorePatterns`.
For example, in `build.test.js`:

```js
const { compileServerArtifact } = require("@microsoft/fast-build/server.js");

test("compiles an artifact", () => {
    const bytes = compileServerArtifact("<p>Hello</p>");
    expect(bytes.byteLength).toBeGreaterThan(0);
});
```

Run the tests with `npx jest`. The examples were tested with Jest 29.7.0,
FAST Element 3.1.4, and FAST Build 0.25.0 on Node.js 24.24.0.

`@microsoft/fast-build/native-host.mjs` is an ESM entry point that uses
`import.meta.url`; the CommonJS configuration above does not cover it.
For tests that need native ESM, consult Jest's
[ECMAScript Modules guide](https://jestjs.io/docs/29.7/ecmascript-modules).
When consuming CommonJS WASM wrappers from Node.js ESM, prefer a default
import and destructure the needed exports instead of relying on named-import
inference. See Node.js's
[CommonJS interoperability guide](https://nodejs.org/api/esm.html#interoperability-with-commonjs).
If TypeScript emits CommonJS, consult the
[`esModuleInterop` documentation](https://www.typescriptlang.org/tsconfig/esModuleInterop.html)
for how it handles default imports. Native ESM, TypeScript interop, and
Vitest configurations are not tested by these CommonJS Jest examples.

## Vitest

For a standalone npm project using Vitest 4 with JavaScript ES modules,
the following examples use `jsdom` for FAST Element and Vitest's default
Node environment for FAST Build. Vitest uses a different module runner
from Jest, so do not copy the CommonJS Jest configuration above.

```sh
npm install @microsoft/fast-element@3.1
npm install --save-dev vitest@4 jsdom@27
```

In `greeting.test.mjs`, select jsdom with a per-file environment comment:

```js
// @vitest-environment jsdom
import { expect, test } from "vitest";
import { FASTElement, html } from "@microsoft/fast-element";

test("renders a FAST element", async () => {
    class Greeting extends FASTElement {}
    await Greeting.define({ name: "test-greeting", template: html`<span>Hello</span>` });
    const element = document.createElement("test-greeting");
    document.body.append(element);
    expect(element.shadowRoot.textContent).toBe("Hello");
    element.remove();
});
```

To also test FAST Build, install `@microsoft/fast-build@0.25` (see the
Node.js requirement above). In `build.test.mjs`, use the default Node
environment and load the CommonJS server API using Node's `createRequire`:

```js
import { createRequire } from "node:module";
import { expect, test } from "vitest";

const require = createRequire(import.meta.url);
const { compileServerArtifact } = require("@microsoft/fast-build/server.js");

test("compiles an artifact", () => {
    const bytes = compileServerArtifact("<p>Hello</p>");
    expect(bytes.byteLength).toBeGreaterThan(0);
});
```

Run the tests with `npx vitest run`. See Vitest's
[test environment guide](https://v4.vitest.dev/guide/environment) for
per-file environment selection and different project layouts.

## FAST Build WASM wrappers

The WASM wrappers in FAST Build are CommonJS modules. When using a
native Node.js ESM file, import the CommonJS export object as the
default import and destructure the functions you need, rather than
assuming that Node can infer named exports. For example, in `compile.mjs`:

```js
import assert from "node:assert/strict";
import wasm from "@microsoft/fast-build/wasm/microsoft_fast_build.js";

const { compile_server_artifact } = wasm;
const bytes = compile_server_artifact("<p>Hello</p>", JSON.stringify({}));
assert.ok(bytes.byteLength > 0);
```

Run this example with `node compile.mjs` after installing FAST Build.

For TypeScript 5.9 that emits CommonJS, set
[`esModuleInterop`](https://www.typescriptlang.org/tsconfig/esModuleInterop.html)
to `true` when using this default-import pattern. This enables runtime
interop, unlike `allowSyntheticDefaultImports` alone, which changes type
checking but not the emitted import code. For example, keep the same
source in `compile.cts` (the extension explicitly selects CommonJS
under Node's module mode). After installing TypeScript and Node types,
compile and run it:

```sh
npm install --save-dev typescript@5.9 @types/node@24
npx tsc --module Node16 --target ES2022 --esModuleInterop compile.cts
node compile.cjs
```

The Vitest and WASM examples above were verified with Node.js 24.24.0,
FAST Element 3.1.4, FAST Build 0.25.0, Vitest 4.0.18, jsdom 27.4.0,
TypeScript 5.9.3, and @types/node 24.10.1. Other versions and
project configurations are not covered by this test.

These examples describe different module systems: use the public
`@microsoft/fast-build/server.js` API for normal server artifact
compilation; the direct WASM examples show interoperability with the
exported wrapper.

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
