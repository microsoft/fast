import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const directory = fileURLToPath(
    new URL(`.native-loader-${process.pid}/`, import.meta.url),
);
mkdirSync(directory);
after(() => rmSync(directory, { recursive: true, force: true }));
const loader = new URL("../native-host.mjs", import.meta.url).href;
const version = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url)),
).version;
let sequence = 0;

function probe(options = {}) {
    const config = {
        platform: "darwin",
        arch: "arm64",
        target: "darwin-arm64",
        ...options,
    };
    const root = join(directory, String(sequence++));
    mkdirSync(root);
    const name = `@microsoft/fast-build-${config.target}`;
    writeFileSync(
        join(root, "package.json"),
        JSON.stringify({
            name,
            version,
            fastBuild: { target: config.target, nodeApi: 8 },
            ...config.manifest,
        }),
    );
    writeFileSync(
        join(root, "native-build.json"),
        JSON.stringify({
            packageName: name,
            version,
            target: config.target,
            napi: 8,
            ...config.metadata,
        }),
    );
    writeFileSync(
        join(root, "addon.json"),
        JSON.stringify({
            info: {
                version,
                napiVersion: 8,
                artifactFormat: "fast-server-native",
                artifactSchemas: [1, 2, 3],
                ...config.info,
            },
            ...config.addon,
        }),
    );
    writeFileSync(
        join(root, "addon.cjs"),
        `
        const config = require("./addon.json");
        if (config.loadError) {
            throw Object.assign(new Error(config.loadError.message), {
                code: config.loadError.code,
            });
        }
        module.exports = {
            NativeProgram: config.missingMethods ? class {} : class NativeProgram {
                constructor(artifact, options) { this.options = options; }
                renderEntryJson(...args) { return [this.options, ...args]; }
                renderTemplateJson(...args) { return [this.options, ...args]; }
                renderHostJson(...args) { return [this.options, ...args]; }
                renderShadowJson(...args) { return [this.options, ...args]; }
            },
            nativeHostInfo: () => config.info,
        };
        if (config.missingInfo) delete module.exports.nativeHostInfo;
        if (config.missingProgram) delete module.exports.NativeProgram;
    `,
    );
    return JSON.parse(
        execFileSync(
            process.execPath,
            [
                "--input-type=module",
                "-e",
                `
        import fs from "node:fs";
        import { registerHooks, syncBuiltinESMExports } from "node:module";
        import { pathToFileURL } from "node:url";
        const { config, root, loader } = JSON.parse(process.argv[1]);
        Object.defineProperty(process, "platform", { value: config.platform });
        Object.defineProperty(process, "arch", { value: config.arch });
        if (config.napi !== undefined) {
            Object.defineProperty(process.versions, "napi", { value: config.napi });
        }
        process.report.getReport = () => {
            if (config.reportError) throw new Error("disabled");
            return config.report ?? { header: {}, sharedObjects: [] };
        };
        const originalRead = fs.readFileSync;
        fs.readFileSync = (path, ...args) =>
            path === "/proc/self/maps" ? (config.maps ?? "") : originalRead(path, ...args);
        syncBuiltinESMExports();
        const requests = [];
        registerHooks({
            resolve(specifier, context, next) {
                if (!specifier.startsWith("@microsoft/fast-build-")) return next(specifier, context);
                requests.push(specifier);
                if (config.missing) {
                    throw Object.assign(new Error("Cannot find module " + specifier), { code: "MODULE_NOT_FOUND" });
                }
                const file = specifier.endsWith("/package.json") ? "package.json"
                    : specifier.endsWith("/native-build.json") ? "native-build.json" : "addon.cjs";
                return { url: pathToFileURL(root + "/" + file).href, shortCircuit: true };
            },
        });
        try {
            const { loadNativeHost } = await import(loader);
            const Program = loadNativeHost(config.explicit ? root + "/addon.cjs" : undefined);
            if (config.exerciseRequests) {
                const assert = (await import("node:assert/strict")).default;
                const state = Buffer.from("{}");
                const style = Object.assign(Object.create(null), { nonce: "first" });
                const request = { style };
                let calls = 0;
                const trap = () => { calls++; throw new Error("User code ran"); };
                const proxy = new Proxy({}, { ownKeys: trap, getPrototypeOf: trap, get: trap });
                const revoked = Proxy.revocable({}, {});
                revoked.revoke();
                for (const markersV2 of [false, true]) {
                  const constructorOptions = Object.freeze({ markersV2 });
                  const program = new Program(Buffer.from("{}"), constructorOptions);
                  for (const context of ["Entry", "Template", "Host", "Shadow"]) {
                    const args = context === "Entry" || context === "Template"
                        ? [state] : ["test-card", state];
                    const invoke = (...extra) => program["render" + context + "Json"](...args, ...extra);
                    style.nonce = "first";
                    const first = invoke(request);
                    assert.equal(first[0], JSON.stringify(constructorOptions));
                    assert.deepEqual(first.slice(1, -1), args);
                    assert.equal(first.at(-1), '{"style":{"nonce":"first"}}');
                    style.nonce = 'second"😀';
                    assert.equal(invoke(request).at(-1), JSON.stringify({ style: { nonce: style.nonce } }));
                    assert.equal(first.at(-1), '{"style":{"nonce":"first"}}');
                    assert.equal(invoke(Object.assign(Object.create(null), { style })).at(-1), invoke(request).at(-1));
                    assert.equal(invoke().at(-1), undefined);
                    assert.equal(invoke(undefined).at(-1), undefined);
                    for (const [options, expected] of [
                        [{}, "{}"],
                        [Object.create(null), "{}"],
                        [{ style: undefined }, "{}"],
                        [{ style: {} }, '{"style":{}}'],
                        [{ style: Object.create(null) }, '{"style":{}}'],
                        [{ style: { nonce: undefined } }, '{"style":{}}'],
                        [{ style: { nonce: "" } }, '{"style":{"nonce":""}}'],
                    ]) {
                        assert.equal(invoke(options).at(-1), expected);
                    }
                    for (const invalid of [
                        null, [], "{}", new Date(), new Map(), proxy, revoked.proxy,
                        Object.create({ style: {} }),
                        { get style() { return trap(); } },
                        Object.defineProperty({}, "style", { value: {} }),
                        { toJSON: trap },
                        { [Symbol("field")]: "" },
                        { style: null }, { style: [] }, { style: "nonce" },
                        { style: new Date() }, { style: new Map() },
                        { style: proxy }, { style: revoked.proxy },
                        { style: { get nonce() { return trap(); } } },
                        { style: Object.create({ nonce: "inherited" }) },
                        { style: Object.defineProperty({}, "nonce", { value: "hidden" }) },
                        { style: { toJSON: trap } },
                        { style: { [Symbol("nonce")]: "" } },
                        { style: { nonce: null } }, { style: { nonce: 1 } },
                        { style: { nonce: String.fromCharCode(0xd800) } },
                        { style: { nonce: String.fromCharCode(0xdfff) } },
                        { style: { nonce: new String("boxed") } },
                        { style: { stylesheetUrls: {} } },
                        { style: { styleNonce: "legacy" } },
                        { style: { unknown: undefined } },
                        { styleNonce: "legacy" }, { stylesheetUrls: {} },
                        { maxSteps: 1 },
                    ]) {
                        assert.throws(() => invoke(invalid), { code: "invalid-options" });
                    }
                    assert.throws(() => invoke({}, {}), { code: "invalid-options" });
                    const previous = Object.getOwnPropertyDescriptor(Object.prototype, "toJSON");
                    try {
                        Object.defineProperty(Object.prototype, "toJSON", {
                            configurable: true, get: trap,
                        });
                        assert.equal(invoke({ style: { nonce: "safe" } }).at(-1), '{"style":{"nonce":"safe"}}');
                    } finally {
                        if (previous) Object.defineProperty(Object.prototype, "toJSON", previous);
                        else delete Object.prototype.toJSON;
                    }
                  }
                }
                for (const options of [{ style: {} }, { styleNonce: "legacy" }, { stylesheetUrls: {} }]) {
                    assert.throws(() => new Program(state, options), { code: "invalid-options" });
                }
                assert.equal(calls, 0);
                console.log(JSON.stringify({ ok: true, requests }));
                process.exit(0);
            }
            console.log(JSON.stringify({ ok: typeof Program === "function", requests }));
        } catch (error) {
            console.log(JSON.stringify({ code: error.code, message: error.message, cause: error.cause?.message, requests }));
        }
    `,
                JSON.stringify({ config, root, loader }),
            ],
            { encoding: "utf8", cwd: resolve(directory), timeout: 10_000 },
        ),
    );
}

test("selects only the exact host OS/architecture/libc package", () => {
    for (const host of [
        { platform: "darwin", arch: "arm64", target: "darwin-arm64" },
        { platform: "darwin", arch: "x64", target: "darwin-x64" },
        { platform: "win32", arch: "arm64", target: "win32-arm64" },
        { platform: "win32", arch: "x64", target: "win32-x64" },
        {
            platform: "linux",
            arch: "arm64",
            target: "linux-arm64",
            report: { header: { glibcVersionRuntime: "2.35" } },
        },
        {
            platform: "linux",
            arch: "x64",
            target: "linux-x64",
            report: { header: { glibcVersionRuntime: "2.35" } },
        },
    ]) {
        const result = probe(host);
        assert.equal(result.ok, true, JSON.stringify(result));
        assert.deepEqual(
            [...new Set(result.requests)].sort(),
            [
                `@microsoft/fast-build-${host.target}`,
                `@microsoft/fast-build-${host.target}/native-build.json`,
                `@microsoft/fast-build-${host.target}/package.json`,
            ].sort(),
        );
    }
});

test("facade copies request transport per call without invoking accessors or serializers", () => {
    const result = probe({ exerciseRequests: true });
    assert.equal(result.ok, true, JSON.stringify(result));
});

test("identifies Linux glibc from process mappings when reports are unavailable or inconclusive", () => {
    for (const [arch, loader, directory] of [
        ["arm64", "ld-linux-aarch64.so.1", "aarch64-linux-gnu"],
        ["x64", "ld-linux-x86-64.so.2", "x86_64-linux-gnu"],
    ]) {
        for (const reportError of [false, true]) {
            for (const library of [
                `/lib/${loader}`,
                `/usr/lib/${directory}/libc.so.6`,
                `/usr/lib/${directory}/libc-2.35.so.6`,
            ]) {
                const target = `linux-${arch}`;
                const result = probe({
                    platform: "linux",
                    arch,
                    target,
                    reportError,
                    maps: `70000000-70001000 r-xp 00000000 00:01 123 ${library}\n`,
                });
                assert.equal(result.ok, true, JSON.stringify(result));
                assert.ok(result.requests.includes(`@microsoft/fast-build-${target}`));
            }
        }
    }
});

test("musl Linux hosts fail with explicit source-build guidance on both architectures", () => {
    for (const [arch, libcArch] of [
        ["arm64", "aarch64"],
        ["x64", "x86_64"],
    ]) {
        for (const library of [
            `/lib/ld-musl-${libcArch}.so.1`,
            `/lib/libc.musl-${libcArch}.so.1`,
        ]) {
            for (const detection of [
                { report: { sharedObjects: [library] } },
                { reportError: true, maps: `${library}\n` },
            ]) {
                const result = probe({ platform: "linux", arch, ...detection });
                assert.equal(result.code, "unsupported-platform");
                assert.match(result.message, /musl/);
                assert.match(result.message, /source-built addon/);
                assert.match(result.message, /pass its path to loadNativeHost\(\)/);
                assert.deepEqual(result.requests, []);
            }
        }
    }
});

test("unsupported hosts and unknown libc fail without attempting package resolution", () => {
    for (const host of [
        { platform: "linux", arch: "arm64" },
        { platform: "freebsd" },
        { platform: "linux", arch: "x64" },
        { platform: "linux", arch: "ia32" },
        { platform: "darwin", arch: "ia32" },
        { platform: "win32", arch: "ia32" },
        { platform: "linux", arch: "arm64", reportError: true },
        { platform: "linux", arch: "x64", reportError: true },
    ]) {
        const result = probe(host);
        assert.equal(result.code, "unsupported-platform");
        assert.match(result.message, /source-built addon/);
        assert.deepEqual(result.requests, []);
    }
});

test("missing optional packages have actionable install and deployment guidance", () => {
    const result = probe({ missing: true });
    assert.equal(result.code, "native-package-missing");
    assert.match(
        result.message,
        new RegExp(`@microsoft/fast-build-darwin-arm64@${version}`),
    );
    assert.match(result.message, /optional dependencies enabled/);
    assert.match(result.message, /server deployment output/);
    assert.match(result.cause, /Cannot find module/);
});

test("rejects mismatched package, binary and API identity before returning a constructor", () => {
    for (const [options, code] of [
        [{ manifest: { version: "0.0.0" } }, "native-version-mismatch"],
        [{ metadata: { version: "0.0.0" } }, "native-version-mismatch"],
        [{ manifest: { name: "@other/native" } }, "native-incompatible"],
        [{ metadata: { target: "linux-x64" } }, "native-incompatible"],
        [{ metadata: { napi: 9 } }, "native-api-mismatch"],
        [{ napi: "7" }, "native-api-mismatch"],
        [{ napi: "" }, "native-api-mismatch"],
        [{ info: { version: "0.0.0" } }, "native-version-mismatch"],
        [{ info: { artifactFormat: "other" } }, "native-api-mismatch"],
        [{ info: { artifactSchemas: [1] } }, "native-api-mismatch"],
        [{ info: { artifactSchemas: [1, 2] } }, "native-api-mismatch"],
        [{ info: { napiVersion: 9 } }, "native-api-mismatch"],
        [{ addon: { missingMethods: true } }, "native-api-mismatch"],
        [{ addon: { missingMethods: true, missingInfo: true } }, "native-api-mismatch"],
        [{ addon: { missingProgram: true } }, "native-incompatible"],
    ]) {
        const result = probe(options);
        assert.equal(result.code, code, JSON.stringify(result));
    }
});

test("code-like configuration stays data in the driver and addon", () => {
    for (const value of [
        '"); process.exit(91); //',
        "</script><script>process.exit(91)</script>",
        "'`\\\n\r\t\0\u2028\u2029${process.exit(91)}",
    ]) {
        for (const options of [
            { platform: value },
            { manifest: { version: value } },
            { info: { version: value } },
            { addon: { loadError: { message: value, code: "ERR_DLOPEN_FAILED" } } },
        ]) {
            const result = probe(options);
            assert.equal(
                result.code,
                options.platform
                    ? "unsupported-platform"
                    : options.addon
                      ? "native-load-failed"
                      : "native-version-mismatch",
            );
            assert.ok((result.cause ?? result.message).includes(value));
        }
    }
});

test("native loading failures retain their cause and never try another package", () => {
    const result = probe({
        addon: {
            loadError: { message: "invalid ELF header", code: "ERR_DLOPEN_FAILED" },
        },
    });
    assert.equal(result.code, "native-load-failed");
    assert.equal(result.cause, "invalid ELF header");
    assert.match(result.message, /libc and shared libraries/);
    assert.equal(
        new Set(
            result.requests.map(name =>
                name.replace(/\/(?:package|native-build)\.json$/, ""),
            ),
        ).size,
        1,
    );
});

test("explicit paths bypass unsupported host detection and packaged identity requirements", () => {
    const result = probe({
        platform: "freebsd",
        explicit: true,
        missing: true,
        addon: { missingMethods: true, missingInfo: true },
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.requests, []);
});
