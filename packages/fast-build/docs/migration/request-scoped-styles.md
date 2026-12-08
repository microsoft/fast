# Request-scoped styles and schema-3 artifacts

The compiler emits `fast-server-native` schema 3. Deploy a schema-3-capable Rust
renderer or matching npm native host before activating newly compiled artifacts.
Older renderers reject schema 3, including artifacts without stylesheet markers.
Existing schema-1 and schema-2 artifacts remain loadable; unchanged schema-2
artifact-writer cache hits retain their existing bytes.
Those older artifacts lack automatic nonce operations. To enable request nonces
for their styles, remove the generated artifact and rebuild it with the new
compiler; `overwrite` alone does not force an unchanged cache hit to recompile.

Node render methods accept an optional final `NativeRequestOptions` argument
with `styleNonce` and `stylesheetUrls`. Keep these values out of constructor
options and component state. Omitted `styleNonce` leaves nonce attributes unchanged;
explicitly keyed stylesheet links still require their URL map entries.

Rust `NativeRenderOptions` adds `style_nonce` and `stylesheet_urls`. Update
exhaustive struct literals with these fields, or use
`..NativeRenderOptions::default()` for defaults. Existing render method signatures
and state semantics are unchanged.

`styleNonce` applies to ordinary compiled `<style>` elements without a custom
marker. It fills only missing nonces and preserves authored nonces, including
nonces emitted by bindings. An omitted bound nonce can use the request fallback.
The application must authorize preserved nonces in its CSP as appropriate.

`<link rel="stylesheet" data-fast-stylesheet="key">` opts into runtime stylesheet
URLs. Remove conflicting authored `href` attributes on these links and supply
their required URL values on each render. See
[request-scoped styles](../../README.md#request-scoped-styles) for the value
contract and application-owned CSP/client responsibilities.
