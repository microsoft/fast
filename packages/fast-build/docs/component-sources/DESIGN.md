# Component sources

This is the shared source-resolution contract for FAST Build, FAST Convert,
FAST Test Harness, and Node integrations producing declarative shadow DOM.
Its dependency-free implementation and declarations are exported from
`@microsoft/fast-build/component-sources.js`.

## Configuration

`components` is always an array of explicit records:

```json
{
    "components": [
        {
            "tagName": "m-fast-card",
            "template": "./src/components/card/card.html",
            "stylesheet": "./src/components/card/card.css",
            "clientModule": "./src/components/card/card.ts",
            "className": "FastCard",
            "generated": "./src/components/card/generated/"
        }
    ]
}
```

`tagName` is a lowercase custom-element identifier containing a hyphen.
`template` names one exact `.html` file or public package-export specifier;
`stylesheet`, when supplied, names one
exact `.css` file. `clientModule` names one exact `.ts` file and
`className` names its class export. No glob expansion, implicit directory scan,
class inspection, or runtime registration occurs.

## Operations

| Operation | Required fields | Outputs |
| --- | --- | --- |
| SSR | `tagName`, `template` | Entry HTML or one native artifact, selected by the command |
| TypeScript generation | `tagName`, `template`, `clientModule`, `className`, `generated` | `<tagName>.template.ts`, optional `<tagName>.styles.ts` |
| HTML conversion | `tagName`, `template`, `generated` | `<tagName>` plus the target's HTML suffix |

Other supplied fields remain metadata for operations that do not consume them.
SSR neither generates client modules nor creates `generated` directories.
Providing a filesystem stylesheet does not insert it into SSR markup, copy
assets, or turn its filename into a public URL. Integrations own stylesheet
delivery, composition, browser registration, hydration, and watch policy.

`sourceTagName` explicitly selects an upstream publisher to rename to `tagName`.
Without it, prepared inputs must already publish `tagName`. Preparation changes
only that publisher's name value, never descendant element names or registrations.
`stylePlaceholder` is an optional binding identifier and requires `stylesheet`.
It removes exactly one standalone double-brace text binding, allowing surrounding
whitespace. Absent or ambiguous placeholders fail. Attribute bindings, mixed text,
triple-brace bindings, comments, raw text, and code samples are not placeholders.
No binding, including `{{styles}}`, is special by default.

The CLI always prepares inputs. The harness prepares package and explicitly
adapted inputs; unadapted filesystem generation retains authored HTML identities.
Its prepared-template virtual modules require matching identities as well.
Source resolution does not parse HTML or duplicate Rust validation.

## Resolution API

`validateComponentSources(components, operation)` synchronously checks record
shape and declared identities without filesystem or compiler access.

`resolveComponentSources(components, { baseDir, operation, templateSuffix? })`
returns a promise for `{ components, inputFiles, generatedDirectories }`.
`baseDir` must be explicit and absolute. JSON configuration uses the owning
config file's directory; the harness uses the Vite config directory, or Vite's
root for an inline configuration. Programmatic integrations supply their own base.
HTML conversion supplies `templateSuffix` from Rust's syntax metadata.

```js
import { resolveComponentSources } from "@microsoft/fast-build/component-sources.js";

const resolved = await resolveComponentSources(config.components, {
    baseDir: configDirectory,
    operation: "typescript",
});
// Read resolved.components; adapters own conversion and publication.
```

All supplied inputs must exist as regular files. Relative paths are based on
`baseDir`, never on `generated`. Resolved component inputs are canonical absolute
paths. Watch/input-protection lists include both lexical and canonical aliases.
Generation directories resolve through their existing ancestors without creating
directories or files. Adapters re-resolve after directory creation before writing,
so newly created case-folded aliases also receive collision checks.

Absolute and dot-prefixed templates are filesystem paths. Other existing
config-relative files retain filesystem precedence, including bare `src/card.html`.
Otherwise Node's config-anchored `createRequire().resolve` resolves the specifier.
Public exports and Node's active `node`, `require`, `default`, and runtime-enabled
conditions apply in package condition order, not Vite's `test`/`browser` conditions.
There is no guessed package layout, private HTML fallback, directory scan, or
component module execution. Resolved records retain `templateSpecifier` when
Node package resolution was used. `inputFiles` includes selected HTML and the
owning package metadata located through Node's package API.

The resolver rejects duplicate outputs, nested canonical generation directories,
and directories containing any configured input. Components can share a canonical
output directory when their filenames differ, including symlink aliases.
SSR requires globally unique tag names; generation permits the same tag in
distinct non-overlapping directories. Unlisted files are never discovered.

Resolved generation records include `templateOutput`, optional
`stylesheetOutput`, and, for TypeScript, `typeSourceImport`.
Type imports are relative to the generated directory, use forward slashes, and
rewrite `.ts` to `.js`.
Cross-filesystem-root imports are rejected. Modules are never evaluated; normal
TypeScript checking verifies the named export and binding properties.

## Template preparation API

`prepareComponentTemplate(resolvedComponent)` synchronously reads the selected
HTML and delegates syntax-aware preparation to Rust/WASM `prepare_template_input`.
It returns `{ source, definition, mapError }`: a complete publisher for conversion
or composition, its parsed definition without `name` for the target-tag registry,
and diagnostic rebasing to the original file. Publisher selection uses the
shared HTML tokenizer and code-sample masking; edits retain original UTF-16
ranges, the selected publisher offset, and the parser's content offset.

`mapError(error)` maps conversion coordinates; `mapError(error, true)` maps
coordinates relative to the supplied definition's `content`. Codes and other
structured fields survive, and messages identify the original filename/location.
Coordinate conversion and edit rebasing are owned by Rust; the adapter invokes
`map_template_input_location` on errors and only formats JavaScript error objects.
Pure preparation is repeated from the retained original input on that cold path,
so successful callers do not retain WASM allocations or manage disposal.
Both CLI native compilation paths retain target-name-to-preparation maps for this
purpose. Stylesheet composition remains separate and caller-owned.

## Explicit asset manifests

`resolveAssetSources(assets, { baseDir, generatedDirectories? })` resolves an
explicit array of exact file paths using the same config-relative path and
canonical-file rules. It returns unique canonical `assets` and lexical/canonical
`inputFiles` aliases. Declared assets must be regular files, including entries
that a later processor does not use. No glob expansion, directory traversal,
content loading, URL interpretation, or implicit import discovery occurs.

Integrations pass their resolved `generatedDirectories` to reject assets inside
output trees, including directory aliases. Resolution does not create outputs.
The manifest declares available inputs; it does not embed every listed file,
choose an encoding, change stylesheet delivery, or start a watcher.

## Diagnostics and publication

Shape, missing-file, alias, and output-overlap errors stop the operation with
actionable messages. File failures identify the component, field, and path.
Compiler/converter diagnostics retain Rust's codes and authored source locations;
adapters associate those diagnostics with the resolved input.

Convert finishes conversion and overwrite checks across the batch before
replacing files with sibling temporary-file renames. Replacing existing output
requires explicit overwrite permission. It never removes stale files.
The harness retains its ownership headers, whole-batch validation, owned stale-file
cleanup, readiness queue, and automatic module/fixture invalidation.
These are adapter policies, not shared resolver behavior. Multiple output files
are not a filesystem transaction; an I/O failure during publication can leave
earlier files published.

New integrations reuse the exported resolver rather than implementing another
schema, glob walker, filename mapper, or class-discovery mechanism. Rust string
conversion and native artifact APIs remain filesystem-independent primitives.
