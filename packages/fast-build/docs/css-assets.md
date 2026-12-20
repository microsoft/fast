# Explicit CSS assets

List exact configuration-relative files in `assets` to opt into local CSS image
processing during component TypeScript conversion:

```json
{
    "syntax": "fast-v3-ts",
    "assets": ["./src/icons/close.svg"],
    "components": [{
        "tagName": "my-card",
        "template": "./src/card.html",
        "stylesheet": "./src/card.css",
        "clientModule": "./src/card.ts",
        "className": "MyCard",
        "generated": "./generated"
    }]
}
```

Run `fast convert --config=fast-convert.config.json`. `assets` is a JSON array,
not a CLI file-list flag. Each declared path must exist as a regular file, even
when unused. Files inside generated directories are rejected.

## Node API and SSR

```js
import { fileURLToPath } from "node:url";
import { processStylesheet } from "@microsoft/fast-build/css-assets.js";

const processed = await processStylesheet("./src/card.css", {
    baseDir: fileURLToPath(new URL(".", import.meta.url)),
    assets: ["./src/icons/close.svg"],
});
console.log(processed.css, processed.inputFiles, processed.warnings);
```

`baseDir` must be absolute. It owns manifest and entry stylesheet paths. CSS URLs
are resolved relative to their referring stylesheet, never the output directory.
Canonical identities match symlink aliases. `inputFiles` includes the stylesheet
and actually referenced declared assets, retaining canonical and lexical aliases.
There is no global content cache; subsequent calls read current asset bytes.

Pass `processed.css` to `convert_stylesheet` for client code or
`compose_f_template_styles_with_options(html, { kind: "inline", css: processed.css })`
for SSR. Preprocessing does not select delivery, inject stylesheet markup, or
change nonce handling. External delivery remains caller-owned. `fast build` does
not accept an unused `assets` option or silently compose component styles.

## Selection and preservation

Only referenced, listed files are read and substituted. No globs, directory scans,
remote requests, or copying occur. Omitting `assets` or supplying `[]` leaves CSS
literal and does not enable parsing.

Local declaration `url()` references support SVG, PNG, APNG, JPG/JPEG, GIF, WebP,
AVIF, BMP, ICO, and CUR extensions, case-insensitively. Bytes are base64 encoded
with their corresponding image MIME type; SVG is not minified or rewritten.
Comments, strings, selectors, namespace identifiers, and document matchers are
not resources. Browser CSP must permit the resulting data images; this API does
not bypass CSP.

Unlisted, absolute/schemed, root-relative, protocol-relative, data, and
fragment-only URLs remain unchanged. Query/fragment-bearing listed URLs remain
unchanged with `asset-url-suffix` warnings rather than assuming data-URI
equivalence. Custom-property URLs remain unchanged with `custom-property-url`
warnings because their effective base can depend on the consuming stylesheet.
Unsupported extensions remain unchanged with `unsupported-asset-type` warnings.
`image-set()` and `-webkit-image-set()` candidates use the same explicit manifest.
Both string and `url()` candidates are replaced in place, preserving their syntax,
order, resolution/type hints, gradients, and browser selection. Ordinary strings
inside `type()` are not files.

`@font-face` sources support WOFF2, WOFF, TTF, OTF, TTC, and EOT with font MIME
types. Processing preserves exact bytes, source ordering, `local()` fallbacks,
`format()`/`tech()` hints, and all descriptors. It does not subset, transcode,
or select font sources. Unlisted sources retain their original fallback behavior.

## Imports

Set `css.inlineImports` to `true` alongside `assets` in converter JSON or Node processing
options to flatten only explicitly listed local imported stylesheets:

```json
{
    "assets": ["./src/theme.css", "./src/icons/close.svg"],
    "css": {
        "inlineImports": true
    }
}
```

These are configuration-file options, not CLI flags. Listing
CSS alone does not enable import flattening. Imports are recursively processed
from their own file bases; repeated imports are not deduplicated.

Order, named/anonymous layers, supports conditions, and media lists are retained.
Layer wrappers remain outside conditions so layer creation is unconditional.
Used imports and assets appear in `inputFiles`; imported diagnostics retain
original filenames/locations and expose `importChain`.

Import processing accepts UTF-8 CSS only, with optional `@charset "UTF-8";`
declarations removed from imported files. Cycles, excessive depth, invalid import
positions, and namespace scope changes fail explicitly. A retained import may
precede flattened rules, but cannot follow them or remain inside flattened
content. Imported relative resources must be processable declared assets:
otherwise flattening fails rather than silently changing their URL base.
Declare the missing files or leave `css.inlineImports` disabled. Remote, unlisted,
and query/fragment-bearing imports are never fetched or silently rewritten.

Warnings contain `code`, `message`, `filename`, one-based UTF-16 `line`/`column`,
and the authored decoded `url`. Errors expose the same location fields and
`cause`; missing declarations and asset read errors fail the conversion before
generated files are replaced.
