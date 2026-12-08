# Request-scoped styles and schema-3 artifacts

The compiler emits `fast-server-native` schema 3. Deploy a schema-3-capable Rust
renderer or matching npm native host before activating newly compiled artifacts.
Older renderers reject schema 3, including artifacts without style markers.
Existing schema-1 and schema-2 artifacts remain loadable; unchanged schema-2
artifact-writer cache hits retain their existing bytes.

Node render methods accept an optional final `NativeRequestOptions` argument
with `styleNonce` and `stylesheetUrls`. Keep these values out of constructor
options and component state. Omitted request options preserve existing behavior
for templates without explicit style markers.

Rust `NativeRenderOptions` adds `style_nonce` and `stylesheet_urls`. Update
exhaustive struct literals with these fields, or use
`..NativeRenderOptions::default()` for defaults. Existing render method signatures
and state semantics are unchanged.

Only `<style data-fast-style-nonce>` and
`<link rel="stylesheet" data-fast-stylesheet="key">` opt into the new behavior.
Remove conflicting authored `nonce`/`href` attributes on opted-in elements and
supply their required values on each render. See
[request-scoped styles](../../README.md#request-scoped-styles) for the value
contract and application-owned CSP/client responsibilities.
