# CEM-backed component metadata

Use a Custom Elements Manifest (CEM) as the component metadata source for
`fast-v3-ts`. FAST Convert matches its entries by the authored template's name,
using the same `tagName` identity as the existing `components` configuration.
It never imports component modules, inspects classes, or embeds a TypeScript compiler.

## Metadata input and separate trust

Add a CEM to a normal conversion configuration:

```json
{
    "syntax": "fast-v3-ts",
    "cem": "./custom-elements.json",
    "components": [
        {
            "tagName": "my-card",
            "template": "./card.html",
            "clientModule": "./card.ts",
            "className": "Card",
            "generated": "./generated"
        }
    ]
}
```

```sh
fast convert
fast convert --overwrite --trust-type-contracts
```

Loading metadata does **not** enable guard removal. Null-safe output remains the
default: `{{user.profile.name}}` produces `x => x.user?.profile?.name`.
`--trust-type-contracts` separately opts into using explicit type guarantees.
Missing components, fields, and unresolved property types retain their guards.
Other CEM metadata, such as attributes, events, slots, and CSS, has no consumer
in this conversion feature.

The options `cem`, `type-contracts`, and `trust-type-contracts` work with both
`components` and legacy `templates` configurations, for `fast-v3-ts` only.
Config file paths are relative to the config directory; CLI paths are relative
to the working directory. CLI values take precedence, including explicit
`--trust-type-contracts=false`. Generated outputs cannot replace either metadata
input, including through symlinks.

## Application type guarantees

CEM is descriptive metadata, not proof of initialization or lifetime guarantees.
Standard CEM fields do not separately encode whether a field is optional. The
adapter therefore leaves field presence unknown unless its type explicitly
includes `undefined`, which marks it optional. A default never proves presence
or non-nullability.

An application can supply missing guarantees through an optional
`--type-contracts=./presence.json` file:

```json
{
    "version": 1,
    "components": {
        "my-card": {
            "type": "object",
            "properties": {
                "user": { "optional": false }
            }
        }
    }
}
```

```sh
fast convert --cem=./custom-elements.json --type-contracts=./presence.json --trust-type-contracts
```

Contracts are matched by component name and merged recursively through
`properties` and `items`. Explicit fields override CEM-derived values; omitted
fields retain them. Changing `type` replaces that value's inferred contract
rather than inheriting incompatible structure or guarantees. Defaults are opaque
metadata, not recursively merged or used to infer guarantees.

For example, if CEM describes `user` as a non-null object, the presence guarantee
above allows `x => x.user.profile?.name`. If CEM describes it as nullable, its
guard remains unless the application explicitly overrides that guarantee too.
Contracts may also be supplied without CEM for other metadata sources; they must
then provide the required type information themselves.

The narrow, versioned contract format describes only type guarantees, not a
second general component metadata standard. Each value has these fields:

| Field | Meaning |
|---|---|
| `type` | `unknown` (default), `object`, `array`, `string`, `number`, or `boolean`. |
| `nullable` | Whether the value can be `null`; omitted means unknown. |
| `optional` | Whether the value can be missing or `undefined`; omitted means unknown. |
| `properties` | Property contracts for an `object`. |
| `items` | Item contract for an `array`, independent of the collection's guarantees. |
| `default` | Initialization metadata only; never evidence of type, presence, or nullability. |

A receiver must have a known `type`, `nullable: false`, and `optional: false`
before its guard can be omitted. This is checked separately for every receiver,
including nested properties, repeat items, and explicit parent-data paths.
Nullable ancestors retain their short-circuiting guards. Event-handler targets
and their method ownership/call semantics do not change; data arguments use the
same contract rules as other data bindings.

Contracts assert guarantees for **every binding evaluation**, including initial
creation, hydration, and subsequent updates, not just initialization. Incorrect
trusted metadata can cause runtime errors. Defaults, constructors, and current
SSR state are not proofs that a property will always exist or remain non-null.
The framework's existing non-null component-source guarantee is unchanged.

Unknown contract fields, unsupported versions, incompatible shapes, and nesting
greater than 32 levels are rejected, even without trust. These options do not
apply to stylesheet conversion, server rendering, or other conversion targets.
The accepted authored expression grammar is unchanged.

## Reusable CEM adapter

The independent `@microsoft/fast-build/cem.js` entry normalizes a manifest once
into a record of `ComponentMetadata`, keyed by tag name. Each entry currently
contains `tagName` and `typeContract`. No additional metadata consumers are
implemented. Core conversion has no dependency on CEM.

```js
import { readFileSync } from "node:fs";
import { componentMetadataFromCem } from "@microsoft/fast-build/cem.js";

const manifest = JSON.parse(readFileSync("./custom-elements.json", "utf8"));
const metadata = componentMetadataFromCem(manifest);
const contracts = {
    version: 1,
    components: Object.fromEntries(
        Object.values(metadata).map(component => [
            component.tagName, component.typeContract,
        ]),
    ),
};
```

The adapter accepts a deliberately limited type-text subset: `string`, `number`,
`boolean`, `object`, arrays (`T[]`, `Array<T>`, `ReadonlyArray<T>`), parentheses,
and unions of one known type with `null` and/or `undefined`. Array-item types are
independent of the field's presence. Named object shapes require an unambiguous
local class reference in `type.references`. Registration may use a declaration's
`tagName` or a local `custom-element-definition` export.
Recognized type text uses closed-type semantics: `null` and `undefined` must
appear explicitly in unions. Normalize nullable-by-default type languages before
adaptation; a CEM type string alone does not establish a language's null policy.

It reads public instance fields only. Unsupported type syntax, ambiguous unions,
external types, unresolved references, and recursive references stay unknown.
Adaptation is bounded to 32 levels and 4,096 type evaluations per normalization;
unexpanded paths retain unknown guarantees.
It does not load external modules, infer inherited/mixin members that are absent
from the manifest, inspect component source, or parse defaults. Missing components
have no entry. Invalid module lists or paths, ambiguous registrations, and
registrations that cannot resolve a local class fail rather than guessing a declaration.
CEM permits multiple type languages; normalize unsupported forms before adapting
or provide type contracts directly. The adapter does not enable trust.

## String APIs

The converter WASM function appends optional arguments to its existing signature:

```ts
convert_template_with_options(
    template, syntax, typeSource, typeSourceImport, typed,
    JSON.stringify(contracts), true,
);
```

The generated WASM declarations export `TypeContracts` and `TypeContract`.
Rust callers can parse
`TypeContracts::from_json(json)` and supply `ConvertOptions { type_contracts:
Some(contracts), trust_type_contracts: true, ..ConvertOptions::default() }`.
Source-type annotations remain independent of type contracts.
