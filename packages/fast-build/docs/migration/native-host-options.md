# Native-host loading options

The next FAST Build publish changes `loadNativeHost` to accept one options object.
This keeps custom provisioning, diagnostic hooks and path-disclosure policy in a
single API without positional overloads.

Replace:

```js
const Program = loadNativeHost(addonPath);
```

with:

```js
const Program = loadNativeHost({ addonPath });
```

`loadNativeHost()` and `loadNativeHost(undefined)` continue to select the installed
platform package. Passing a string now throws `invalid-options`; there is no
legacy overload. The returned value remains a program constructor, now with
read-only `identity` metadata. Construction, rendering, artifact schemas,
native verification policies and CLI addon overrides are unchanged.

Optional `onDiagnostic` and `includeBinaryPath` fields configure diagnostics.
See the [hosting guide](../native-node-host.md#diagnostics-and-crash-investigation)
for synchronous logging, identity provenance and matching-symbol limitations.
