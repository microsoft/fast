# Binding contracts for TypeScript conversion

FAST Convert generates null-safe data paths by default. A binding such as
`{{user.profile.name}}` produces `x => x.user?.profile?.name`.
Contracts are optional, language-independent JSON metadata. They do not execute
component code, inspect classes, or require a TypeScript compiler.

## Schema and explicit trust

Save a version-1 schema keyed by the authored `<f-template name>`:

```json
{
    "version": 1,
    "components": {
        "my-card": {
            "type": "object",
            "properties": {
                "user": {
                    "type": "object",
                    "nullable": false,
                    "optional": false,
                    "properties": {
                        "profile": { "type": "object" }
                    }
                }
            }
        }
    }
}
```

Use both options to permit guard removal:

```sh
fast convert --binding-schema=./bindings.json --trust-binding-schema
```

The equivalent `fast-convert.config.json` keys are `"binding-schema"` (a path)
and `"trust-binding-schema"` (a boolean). Config paths are relative to the config
file; CLI paths are relative to the working directory. CLI values take precedence,
including `--trust-binding-schema=false`. The options apply to both `components`
and legacy `templates` configurations, for `fast-v3-ts` only.
Generated outputs cannot replace the schema file, including through symlinks.

Supplying a schema without enabling trust leaves output unchanged. With trust,
the example produces `x => x.user.profile?.name`: only the guard on `user` is
removed. An absent component or property contract retains its guards.

Each value has these fields:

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

Unknown schema fields, unsupported versions, incompatible shapes, and nesting
greater than 32 levels are rejected, even without trust. These options do not
apply to stylesheet conversion, server rendering, or other conversion targets.
The accepted authored expression grammar is unchanged.

## Custom Elements Manifest adapter

The independent `@microsoft/fast-build/cem.js` entry adapts CEM metadata into the
generic schema. Core conversion has no dependency on CEM.

```js
import { readFileSync, writeFileSync } from "node:fs";
import { bindingSchemaFromCem } from "@microsoft/fast-build/cem.js";

const manifest = JSON.parse(readFileSync("./custom-elements.json", "utf8"));
const schema = bindingSchemaFromCem(manifest, "my-card");

// Supply this only if the application guarantees presence for every evaluation.
schema.components["my-card"].properties.user.optional = false;
writeFileSync("./bindings.json", JSON.stringify(schema));
```

Standard CEM fields do not separately encode whether a field is optional. The
adapter therefore leaves field presence unknown unless its type explicitly
includes `undefined`, which marks it optional. A default value never makes a
field required. Add application-backed presence guarantees to the resulting
generic schema, rather than treating CEM type text as proof of requiredness.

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
Adaptation is bounded to 32 levels and 4,096 type evaluations; unexpanded paths
retain unknown guarantees.
It does not load external modules, infer inherited/mixin members that are absent
from the manifest, inspect component source, or parse defaults. Missing or
ambiguous custom-element declarations fail rather than selecting one arbitrarily.
CEM permits multiple type languages; normalize unsupported forms before adapting
or provide the generic schema directly. The adapter does not enable trust.

## String APIs

The converter WASM function appends optional arguments to its existing signature:

```ts
convert_template_with_options(
    template, syntax, typeSource, typeSourceImport, typed,
    JSON.stringify(schema), true,
);
```

The generated WASM declarations export `BindingSchema` and `BindingType`.
Rust callers can parse
`BindingSchema::from_json(json)` and supply `ConvertOptions { binding_schema:
Some(schema), trust_binding_schema: true, ..ConvertOptions::default() }`.
Source-type annotations remain independent of binding contracts.
