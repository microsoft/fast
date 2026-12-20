import { createRequire, registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

const target = `${process.platform}-${process.arch}`;
const packageName = `@microsoft/fast-build-${target}`;
const addon = new URL(
    "../../../crates/microsoft-fast-build/target/node-host/fast-build.node",
    import.meta.url,
);
const manifest = new URL(
    `../../fast-build/native/${target}/package.json`,
    import.meta.url,
);
const metadata = new URL("./native-build.json", import.meta.url);
const { version, napiVersion } = createRequire(import.meta.url)(
    fileURLToPath(addon),
).nativeHostInfo();

// Expose the source-built addon as a platform package without changing installed files.
registerHooks({
    resolve(specifier, context, nextResolve) {
        const url =
            specifier === packageName
                ? addon
                : specifier === `${packageName}/package.json`
                  ? manifest
                  : specifier === `${packageName}/native-build.json`
                    ? metadata
                    : undefined;
        return url
            ? { url: url.href, shortCircuit: true }
            : nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (url === metadata.href) {
            return {
                format: "json",
                shortCircuit: true,
                source: JSON.stringify({
                    packageName,
                    version,
                    target,
                    napi: napiVersion,
                }),
            };
        }
        return nextLoad(url, context);
    },
});
