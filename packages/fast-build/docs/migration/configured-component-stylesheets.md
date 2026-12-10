# Configured component stylesheets

The `stylesheet` field in a component record now supplies inline CSS for
configuration-driven server rendering and native-registry conversion. Previously,
these operations validated the stylesheet path but did not include its content
in the server definition.

## Review existing component records

`fast build` and `fast convert --syntax=server-native` compose a configured
stylesheet into the component's server definition. Existing authored styles
remain intact.

If an integration already inserts the same CSS into its template, remove that
manual insertion to avoid duplicate rules. To retain an independently managed
server stylesheet delivery mechanism, omit `stylesheet` from the server
configuration; it can remain in the client conversion configuration.

TypeScript conversion still reads the original HTML and emits a separate
`<tagName>.styles.ts` module. Register that export through the component
definition's `styles` option to use FAST's normal adopted-stylesheet delivery.
No new configuration field or public function is required.

## Regenerate server output

Rebuild server artifacts and rendered pages to include the configured CSS.
Existing artifact files are not rewritten until the build or conversion runs
with the appropriate overwrite permission. The native artifact schema and
request-time style nonce API are unchanged.

If CSP requires style nonces, continue passing the response nonce through the
renderer options. Nonces do not belong in static build configuration.
