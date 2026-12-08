import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { loadNativeHost } from "../native-host.mjs";
import { compileServerArtifact } from "../server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const NativeProgram = loadNativeHost(process.env.FAST_NATIVE_ADDON);

test("request style fixtures produce working shadow styles under a nonce CSP", async () => {
    const require = (await import("node:module")).createRequire(import.meta.url);
    const { parse_f_templates } = require("../wasm/microsoft_fast_build.js");
    const fixture = new URL("./fixtures/request-styles/", import.meta.url);
    const templates = Object.fromEntries(
        JSON.parse(
            parse_f_templates(
                fs.readFileSync(new URL("templates.html", fixture), "utf8"),
            ),
        ).map(({ name, ...definition }) => [name, definition]),
    );
    const artifact = Buffer.from(
        compileServerArtifact(
            fs.readFileSync(new URL("entry.html", fixture), "utf8"),
            templates,
        ),
    );
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage();
        await page.route("http://fast.test/theme.css?theme=light&v=1", route =>
            route.fulfill({
                contentType: "text/css",
                body: ".external { color: rgb(0, 128, 0); }",
            }),
        );
        for (const markersV2 of [false, true]) {
            const program = new NativeProgram(artifact, { markersV2 });
            for (const styleNonce of ["cmVxdWVzdC1zdHlsZXM=", undefined]) {
                const html = program
                    .renderEntryJson(Buffer.from('{"label":"Styled on the server"}'), {
                        style: { nonce: styleNonce },
                    })
                    .toString("utf8");
                await page.route("http://fast.test/", route =>
                    route.fulfill({
                        contentType: "text/html",
                        headers: {
                            "Content-Security-Policy":
                                "style-src 'self' 'nonce-cmVxdWVzdC1zdHlsZXM='",
                        },
                        body: html,
                    }),
                );
                await page.goto("http://fast.test/");
                await page.waitForFunction(
                    () =>
                        getComputedStyle(
                            document
                                .querySelector("request-style-card")
                                .shadowRoot.querySelector(".external"),
                        ).color === "rgb(0, 128, 0)",
                );
                const result = await page.evaluate(() => {
                    const shadow =
                        document.querySelector("request-style-card").shadowRoot;
                    return {
                        label: shadow.querySelector(".inline").textContent,
                        inline: getComputedStyle(shadow.querySelector(".inline")).color,
                        external: getComputedStyle(shadow.querySelector(".external"))
                            .color,
                        blocked: getComputedStyle(shadow.querySelector(".blocked")).color,
                        nonce: shadow.querySelector("style").nonce,
                        authoredNonce: shadow.querySelectorAll("style")[1].nonce,
                        href: shadow.querySelector("link").getAttribute("href"),
                    };
                });
                assert.deepEqual(result, {
                    label: "Styled on the server",
                    inline: styleNonce ? "rgb(0, 0, 255)" : "rgb(0, 0, 0)",
                    external: "rgb(0, 128, 0)",
                    blocked: "rgb(0, 0, 0)",
                    nonce: styleNonce ?? "",
                    authoredNonce: "YXV0aG9yZWQtc3R5bGVz",
                    href: "/theme.css?theme=light&v=1",
                });
                await page.unroute("http://fast.test/");
            }
        }
    } finally {
        await browser.close();
    }
});

test("strict CSP preserves composed fallbacks through hydration and client styling", async () => {
    const require = (await import("node:module")).createRequire(import.meta.url);
    const wasm = require("../wasm/microsoft_fast_build.js");
    const fixture = new URL("./fixtures/request-styles/", import.meta.url);
    const nonce = "cmVxdWVzdC1zdHlsZXM=";
    const css = ".styled { color: rgb(0, 0, 255); }";
    const definitions = [
        '<f-template name="nonce-parent"><template><p class="styled">{{label}}</p><nonce-child></nonce-child></template></f-template>',
        '<f-template name="nonce-child"><template><p class="styled">Server child</p></template></f-template>',
    ];
    const templates = {};
    for (const source of definitions) {
        const composed = wasm.compose_f_template_styles_with_options(source, {
            kind: "inline",
            css,
            styleId: "nonce-v1",
        });
        try {
            const [{ name, ...definition }] = JSON.parse(
                wasm.parse_f_templates(composed.html),
            );
            templates[name] = definition;
        } finally {
            composed.free();
        }
    }
    const artifact = Buffer.from(
        compileServerArtifact(
            '<!doctype html><html><head><meta charset="utf-8"></head><body><nonce-parent></nonce-parent><script type="module" src="/bootstrap.js"></script></body></html>',
            templates,
        ),
    );
    assert.equal(artifact.includes(nonce), false);
    const browser = await chromium.launch();
    try {
        for (const markersV2 of [false, true]) {
            const program = new NativeProgram(artifact, { markersV2 });
            const output = program
                .renderEntryJson(Buffer.from('{"label":"Server parent"}'), {
                    style: { nonce },
                })
                .toString("utf8");
            for (const delivery of ["adopted", "nonce-elements", "failed", "no-js"]) {
                const context = await browser.newContext({
                    javaScriptEnabled: delivery !== "no-js",
                });
                try {
                    const page = await context.newPage();
                    const violations = [];
                    const pageErrors = [];
                    page.on("pageerror", error => pageErrors.push(error.stack));
                    page.on("console", message => {
                        if (
                            /violates.*(?:Content Security Policy|directive)/i.test(
                                message.text(),
                            )
                        ) {
                            violations.push(message.text());
                        }
                    });
                    await page.route("http://fast.test/**", route => {
                        const pathname = new URL(route.request().url()).pathname;
                        if (pathname === "/") {
                            return route.fulfill({
                                contentType: "text/html",
                                headers: {
                                    "Content-Security-Policy": `default-src 'none'; script-src 'self'; style-src 'nonce-${nonce}'; base-uri 'none'`,
                                },
                                body: output,
                            });
                        }
                        if (pathname === "/bootstrap.js") {
                            return route.fulfill({
                                contentType: "text/javascript",
                                body: `try { const { start } = await import("/lifecycle.mjs"); await start(${JSON.stringify(nonce)}, ${JSON.stringify(delivery)}, ${markersV2}); } catch (error) { window.styleTestError = error.stack; }`,
                            });
                        }
                        if (pathname === "/lifecycle.mjs") {
                            return route.fulfill({
                                contentType: "text/javascript",
                                body: fs.readFileSync(new URL("lifecycle.mjs", fixture)),
                            });
                        }
                        if (pathname.startsWith("/runtime/")) {
                            return route.fulfill({
                                contentType: "text/javascript",
                                body: fs.readFileSync(
                                    new URL(
                                        `../../fast-element/dist/esm/${pathname.slice("/runtime/".length)}`,
                                        import.meta.url,
                                    ),
                                ),
                            });
                        }
                        return route.abort();
                    });
                    await page.goto("http://fast.test/");
                    if (delivery === "no-js") {
                        assert.deepEqual(
                            await page.evaluate(() => {
                                const parent = document.querySelector("nonce-parent");
                                const child =
                                    parent.shadowRoot.querySelector("nonce-child");
                                return [parent, child].map(host => {
                                    const style = host.shadowRoot.querySelector(
                                        '[data-fast-ssr-style="nonce-v1"]',
                                    );
                                    return {
                                        nonce: style.nonce,
                                        color: getComputedStyle(
                                            host.shadowRoot.querySelector(".styled"),
                                        ).color,
                                        upgraded: Boolean(host.$fastController),
                                    };
                                });
                            }),
                            [0, 1].map(() => ({
                                nonce,
                                color: "rgb(0, 0, 255)",
                                upgraded: false,
                            })),
                        );
                    } else {
                        await page
                            .waitForFunction(
                                () => window.styleTestResult || window.styleTestError,
                            )
                            .catch(error =>
                                assert.fail(
                                    `${delivery}, markersV2=${markersV2}: ${pageErrors.join("\n") || error.message}`,
                                ),
                            );
                        assert.equal(
                            await page.evaluate(() => window.styleTestError),
                            undefined,
                        );
                        const result = await page.evaluate(() => window.styleTestResult);
                        const failed = delivery === "failed";
                        assert.deepEqual(result, {
                            hydrated: [true, true],
                            reused: [true, true],
                            fallbackBeforeHandoff: [1, 1],
                            remainingFallbacks: failed ? [1, 1] : [0, 0],
                            attachmentFailed: [failed, failed],
                            colors: ["rgb(0, 0, 255)", "rgb(0, 0, 255)"],
                            clientHydrated: [false, false],
                            clientColors: failed
                                ? ["rgb(0, 0, 0)", "rgb(0, 0, 0)"]
                                : ["rgb(0, 0, 255)", "rgb(0, 0, 255)"],
                            clientNonces:
                                delivery === "nonce-elements"
                                    ? [nonce, nonce]
                                    : [null, null],
                            updatedLabel: "Updated after hydration",
                        });
                    }
                    assert.deepEqual(violations, []);
                    assert.deepEqual(pageErrors, []);
                } finally {
                    await context.close();
                }
            }
        }
    } finally {
        await browser.close();
    }
});

let executable;

function nativeExecutable() {
    if (executable) return executable;
    const root = path.resolve(__dirname, "../../..");
    const manifest = path.join(root, "crates/microsoft-fast-build/Cargo.toml");
    const build = execFileSync(
        "cargo",
        [
            "build",
            "--quiet",
            "--manifest-path",
            manifest,
            "--example",
            "native-render",
            "--message-format=json",
        ],
        { encoding: "utf8", timeout: 120_000 },
    );
    executable = build
        .trim()
        .split("\n")
        .map(line => JSON.parse(line))
        .find(message => message.executable)?.executable;
    assert.ok(executable, "cargo emitted the native example host");
    return executable;
}

test("Node-compiled executable artifacts deploy to a source-free native Rust host", async () => {
    const executable = nativeExecutable();
    const entry = "<native-card></native-card>";
    const templates = {
        "native-card":
            '<f-when value="{{show}}"><b title="{{label}}" data-parts=\'pre "&amp;/{{label}}/{{tail}}\'>{{label}}</b><a href="{{url}}">{{scalar}}</a></f-when><f-repeat value="{{item in items}}">{{item}}/{{$index}}</f-repeat>',
    };
    const bytes = compileServerArtifact(entry, templates);
    assert.ok(bytes instanceof Uint8Array);
    const ir = JSON.parse(Buffer.from(bytes).toString("utf8"));
    assert.equal(ir.format, "fast-server-native");
    assert.equal(ir.version, 3);
    assert.deepEqual(Object.keys(ir).sort(), ["format", "inputs", "program", "version"]);
    assert.ok(Array.isArray(ir.program.entry));
    assert.equal(typeof ir.program.templates, "object");
    assert.equal(JSON.stringify(ir.program).includes("f-when"), false);
    assert.equal(ir.inputs.entry, entry);
    assert.equal(ir.inputs.templates["native-card"].content, templates["native-card"]);
    const server = new NativeProgram(Buffer.from(bytes));
    const directory = path.relative(
        process.cwd(),
        path.join(__dirname, `.native-artifact-${process.pid}`),
    );
    fs.mkdirSync(directory);
    try {
        const artifact = path.join(directory, "server.artifact.json");
        fs.writeFileSync(artifact, bytes);
        for (const state of [
            {
                show: true,
                label: `<&"'😀`,
                tail: "é尾",
                url: 3.5,
                scalar: false,
                items: ["one", null, { x: 1 }],
            },
            { show: true, label: "&".repeat(10_000), tail: null, url: {}, scalar: [] },
            { show: false, items: [] },
            {},
        ]) {
            const html = execFileSync(executable, [artifact], {
                encoding: "utf8",
                input: JSON.stringify(state),
                // The deployed host cannot discover a JavaScript engine via PATH.
                env: { ...process.env, PATH: "" },
                timeout: 10_000,
            });
            assert.equal(
                html,
                server
                    .renderEntryJson(Buffer.from(JSON.stringify(state)))
                    .toString("utf8"),
            );
        }
        fs.writeFileSync(artifact, JSON.stringify({ ...ir, version: 99 }));
        assert.throws(
            () =>
                execFileSync(executable, [artifact], {
                    input: "{}",
                    stdio: ["pipe", "pipe", "pipe"],
                    timeout: 10_000,
                }),
            error => error.stderr.toString().includes("incompatible-artifact"),
        );
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("native output preserves frozen UTF-8 workload contracts", async () => {
    const executable = nativeExecutable();
    const { fixture, outputStats } = await import("./performance/fixtures.mjs");
    const baseline = JSON.parse(
        fs.readFileSync(
            new URL(
                "../../../crates/microsoft-fast-build/benches/fixtures/expected-baseline.json",
                import.meta.url,
            ),
            "utf8",
        ),
    );
    const directory = path.join(__dirname, `.native-frozen-${process.pid}`);
    fs.mkdirSync(directory);
    try {
        const artifact = path.join(directory, "server.artifact.json");
        for (const record of baseline.filter(record => record.mode === "v3")) {
            const input = fixture(
                record.case,
                record.count,
                record.payload,
                record.rootKeys,
            );
            fs.writeFileSync(
                artifact,
                compileServerArtifact(input.entry, input.templates),
            );
            const html = execFileSync(executable, [artifact], {
                encoding: "utf8",
                input: JSON.stringify(input.state),
                env: { ...process.env, PATH: "" },
                maxBuffer: record.outputBytes + 64 * 1024,
                timeout: 10_000,
            });
            const {
                case: _case,
                count: _count,
                mode: _mode,
                payload: _payload,
                rootKeys: _root,
                ...expected
            } = record;
            assert.deepEqual(outputStats(html), expected);
        }
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test("packaged Rust crates accept compatible native assets after authored-manifest-only changes", () => {
    const root = path.resolve(__dirname, "../../..");
    const crate = path.join(root, "crates/microsoft-fast-build");
    const target = path.join(crate, "target", "packaged-native");
    execFileSync(
        "cargo",
        [
            "package",
            "--manifest-path",
            path.join(crate, "Cargo.toml"),
            "--target-dir",
            target,
            "--allow-dirty",
            "--locked",
            "--offline",
        ],
        { encoding: "utf8", timeout: 180_000, stdio: ["ignore", "pipe", "pipe"] },
    );
    const { version } = JSON.parse(
        fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    );
    const packaged = path.join(target, "package", `microsoft-fast-build-${version}`);
    assert.ok(fs.existsSync(path.join(packaged, "Cargo.toml.orig")));
    const hostTarget = path.join(packaged, "native-host-target");
    const buildHost = () => {
        const build = execFileSync(
            "cargo",
            [
                "build",
                "--quiet",
                "--locked",
                "--offline",
                "--manifest-path",
                path.join(packaged, "Cargo.toml"),
                "--target-dir",
                hostTarget,
                "--example",
                "native-render",
                "--message-format=json",
            ],
            { encoding: "utf8", timeout: 120_000 },
        );
        const executable = build
            .trim()
            .split("\n")
            .map(line => JSON.parse(line))
            .find(message => message.executable)?.executable;
        assert.ok(executable, "cargo emitted the packaged native host");
        return executable;
    };
    const executable = buildHost();
    const directory = fs.mkdtempSync(path.join(__dirname, ".packaged-native-"));
    try {
        const artifact = path.join(directory, "server.artifact.json");
        fs.writeFileSync(artifact, compileServerArtifact("<p>{{title}}</p>"));
        const html = execFileSync(executable, [artifact], {
            encoding: "utf8",
            input: JSON.stringify({ title: "Packaged & native" }),
            env: { ...process.env, PATH: "" },
            timeout: 10_000,
        });
        assert.equal(html, "<p>Packaged &amp; native</p>");

        const manifest = path.join(packaged, "Cargo.toml.orig");
        const original = fs.readFileSync(manifest, "utf8");
        try {
            fs.appendFileSync(manifest, "\n# Changed authored manifest only.\n");
            execFileSync(
                "cargo",
                [
                    "clean",
                    "--quiet",
                    "--offline",
                    "--manifest-path",
                    path.join(packaged, "Cargo.toml"),
                    "--target-dir",
                    hostTarget,
                    "--package",
                    "microsoft-fast-build",
                ],
                { encoding: "utf8", timeout: 10_000 },
            );
            const rebuiltExecutable = buildHost();
            const rebuiltHtml = execFileSync(rebuiltExecutable, [artifact], {
                encoding: "utf8",
                input: JSON.stringify({ title: "Packaged & native" }),
                env: { ...process.env, PATH: "" },
                timeout: 10_000,
            });
            assert.equal(rebuiltHtml, html);
        } finally {
            fs.writeFileSync(manifest, original);
            buildHost();
        }
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});
