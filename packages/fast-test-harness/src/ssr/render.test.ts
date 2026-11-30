import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
    buildEntryHtml,
    buildState,
    createSSRRenderer as createRenderer,
    renderTemplate,
} from "@microsoft/fast-test-harness/ssr/render.js";

function createSSRRenderer(options: Parameters<typeof createRenderer>[0]) {
    return createRenderer({
        nativeAddonPath: fileURLToPath(
            new URL(
                "../../../../crates/microsoft-fast-build/target/node-host/fast-build.node",
                import.meta.url,
            ),
        ),
        ...options,
    });
}

test("SSR delegates automatic native addon discovery to FAST Build", () => {
    const env = { ...process.env };
    delete env.FAST_NATIVE_ADDON;

    execFileSync(
        process.execPath,
        [
            "--input-type=module",
            "-e",
            `
            import assert from "node:assert/strict";
            import { registerHooks } from "node:module";
            import { createSSRRenderer } from "@microsoft/fast-test-harness/ssr/render.js";

            let loaded = false;
            const hooks = registerHooks({
                load(url, context, nextLoad) {
                    if (url === import.meta.resolve("@microsoft/fast-build/native-host.mjs")) {
                        loaded = true;
                        return {
                            format: "module",
                            shortCircuit: true,
                            source: \`
                                import assert from "node:assert/strict";
                                export function loadNativeHost(addonPath) {
                                    assert.equal(addonPath, undefined);
                                    return class NativeProgram {};
                                }
                            \`,
                        };
                    }
                    return nextLoad(url, context);
                },
            });
            try {
                const renderer = createSSRRenderer({ tagPrefix: "test", components: [] });
                assert.equal(typeof renderer.render, "function");
                assert.equal(loaded, true);
            } finally {
                hooks.deregister();
            }
            `,
        ],
        { env, stdio: "pipe" },
    );
});

test("SSR uses the native addon environment override", () => {
    execFileSync(
        process.execPath,
        [
            "--input-type=module",
            "-e",
            `
            import assert from "node:assert/strict";
            import { createSSRRenderer } from "@microsoft/fast-test-harness/ssr/render.js";
            const { render } = createSSRRenderer({ tagPrefix: "test", components: [] });
            const result = await render({ html: "<p>Environment override</p>" });
            assert.equal(result.fixture, "<p>Environment override</p>");
            assert.throws(
                () => createSSRRenderer({
                    tagPrefix: "test",
                    components: [],
                    nativeAddonPath: "/nonexistent/fast-build.node",
                }),
                error => error.code === "native-load-failed",
            );
            `,
        ],
        {
            env: {
                ...process.env,
                FAST_NATIVE_ADDON: fileURLToPath(
                    new URL(
                        "../../../../crates/microsoft-fast-build/target/node-host/fast-build.node",
                        import.meta.url,
                    ),
                ),
            },
            stdio: "pipe",
        },
    );
});

test("SSR propagates native addon path validation failures", () => {
    assert.throws(
        () => createRenderer({ tagPrefix: "test", nativeAddonPath: "" }),
        /Expected a nonempty native addon path/,
    );
});

test("SSR compilation failures propagate and a later valid fixture recovers", async () => {
    const { render } = createSSRRenderer({ tagPrefix: "test", components: [] });
    await assert.rejects(
        render({ html: "<p>{{}}</p>" }),
        (error: Error & { code?: string }) => error.code === "empty-binding",
    );
    const result = await render({ html: "<p>Recovered</p>" });
    assert.equal(result.fixture, "<p>Recovered</p>");
});

test.describe("renderTemplate", () => {
    test("should replace {{styles}} with a link tag", () => {
        const result = renderTemplate(
            "<template>{{styles}}<div>hi</div></template>",
            "/styles.css",
        );

        assert.ok(result.includes('<link rel="stylesheet" href="/styles.css">'));
        assert.ok(!result.includes("{{styles}}"));
    });

    test("should inject link after <template> if {{styles}} is absent", () => {
        const result = renderTemplate(
            "<template><div>hi</div></template>",
            "/styles.css",
        );

        assert.ok(result.includes('<link rel="stylesheet" href="/styles.css">'));
        assert.ok(result.indexOf("<link") > result.indexOf("<template>"));
    });

    test("should remove {{styles}} marker when styles URL is empty", () => {
        const input = "<template>{{styles}}<div>hi</div></template>";
        const result = renderTemplate(input, "");

        assert.strictEqual(result, "<template><div>hi</div></template>");
        assert.ok(!result.includes('<link rel="stylesheet"'));
    });
});

test.describe("buildEntryHtml", () => {
    test("should return raw html when 'html' key is present", () => {
        const result = buildEntryHtml({ html: "<div>raw</div>" });
        assert.strictEqual(result, "<div>raw</div>");
    });

    test("should build a custom element tag from tagName", () => {
        const result = buildEntryHtml({ tagName: "my-el" });
        assert.strictEqual(result, "<my-el></my-el>");
    });

    test("should include innerHTML", () => {
        const result = buildEntryHtml({
            tagName: "my-el",
            innerHTML: "content",
        });
        assert.strictEqual(result, "<my-el>content</my-el>");
    });

    test("should serialize attributes", () => {
        const result = buildEntryHtml({
            tagName: "my-el",
            attributes: JSON.stringify({ role: "button", size: "large" }),
        });

        assert.ok(result.includes('role="button"'));
        assert.ok(result.includes('size="large"'));
    });

    test("should handle boolean true attributes", () => {
        const result = buildEntryHtml({
            tagName: "my-el",
            attributes: JSON.stringify({ disabled: true }),
        });

        assert.ok(result.includes("disabled"));
        assert.ok(!result.includes('disabled="'));
    });

    test("should return empty string when no tagName or html", () => {
        assert.strictEqual(buildEntryHtml({}), "");
    });

    test("should handle invalid JSON in attributes gracefully", () => {
        const result = buildEntryHtml({
            tagName: "my-el",
            attributes: "not-json",
        });

        assert.strictEqual(result, "<my-el></my-el>");
    });

    test("should omit attributes with false, null, or undefined values", () => {
        const result = buildEntryHtml({
            tagName: "my-el",
            attributes: JSON.stringify({ disabled: false, hidden: null, role: "button" }),
        });

        assert.ok(!result.includes("disabled"), `should not include disabled: ${result}`);
        assert.ok(!result.includes("hidden"), `should not include hidden: ${result}`);
        assert.ok(result.includes('role="button"'), `should include role: ${result}`);
    });

    test("should escape special characters in attribute values", () => {
        const result = buildEntryHtml({
            tagName: "my-el",
            attributes: JSON.stringify({ title: 'a&b<c>"d' }),
        });

        assert.ok(result.includes("a&amp;b&lt;c&gt;&quot;d"), `got: ${result}`);
    });
});

test.describe("buildState", () => {
    test("should extract attributes into state", () => {
        const state = buildState({
            attributes: JSON.stringify({ size: "large", active: true }),
        });

        assert.strictEqual(state.size, "large");
        assert.strictEqual(state.active, true);
    });

    test("should add hyphen-stripped variants", () => {
        const state = buildState({
            attributes: JSON.stringify({ "aria-label": "Close" }),
        });

        assert.strictEqual(state["aria-label"], "Close");
        assert.strictEqual(state["arialabel"], "Close");
    });

    test("should return empty state for missing attributes", () => {
        const state = buildState({});
        assert.deepStrictEqual(state, {});
    });

    test("should handle invalid JSON gracefully", () => {
        const state = buildState({ attributes: "broken" });
        assert.deepStrictEqual(state, {});
    });
});

test.describe("createSSRRenderer", () => {
    test("should return a render function when @microsoft/fast-build is installed", () => {
        const renderer = createSSRRenderer({
            tagPrefix: "test",
            components: [{ name: "widget", packageName: "@microsoft/fast-test-harness" }],
        });

        assert.ok(typeof renderer.render === "function");
    });

    test("should return a RenderResult from render()", async () => {
        const { render } = createSSRRenderer({
            tagPrefix: "test",
            components: [{ name: "widget", packageName: "@microsoft/fast-test-harness" }],
        });

        const result = await render({ tagName: "test-widget", innerHTML: "hello" });

        assert.ok("template" in result, "result should have template");
        assert.ok("fixture" in result, "result should have fixture");
        assert.ok("preloadLinks" in result, "result should have preloadLinks");
    });

    test("should render a custom element tag in the fixture", async () => {
        const { render } = createSSRRenderer({
            tagPrefix: "test",
            components: [{ name: "widget", packageName: "@microsoft/fast-test-harness" }],
        });

        const result = await render({ tagName: "test-widget", innerHTML: "content" });

        assert.ok(
            result.fixture.includes("<test-widget"),
            `fixture should include element, got: ${result.fixture}`,
        );
        assert.ok(
            result.fixture.includes("content"),
            `fixture should include innerHTML, got: ${result.fixture}`,
        );
    });

    test("should include attributes in the rendered fixture", async () => {
        const { render } = createSSRRenderer({
            tagPrefix: "test",
            components: [{ name: "widget", packageName: "@microsoft/fast-test-harness" }],
        });

        const result = await render({
            tagName: "test-widget",
            attributes: JSON.stringify({ label: "Test", disabled: true }),
        });

        assert.ok(
            result.fixture.includes("label="),
            `fixture should include label attr, got: ${result.fixture}`,
        );
        assert.ok(
            result.fixture.includes("disabled"),
            `fixture should include disabled attr, got: ${result.fixture}`,
        );
    });

    test("should include theme stylesheet in preloadLinks", async () => {
        const { render } = createSSRRenderer({
            tagPrefix: "test",
            components: [{ name: "widget", packageName: "@microsoft/fast-test-harness" }],
            themeStylesheet: "/theme.css",
        });

        const result = await render({ tagName: "test-widget" });

        assert.ok(
            result.preloadLinks.includes("/theme.css"),
            `preloadLinks should include theme URL, got: ${result.preloadLinks}`,
        );
    });

    test("should not include theme link in preloadLinks when themeStylesheet is omitted", async () => {
        const { render } = createSSRRenderer({
            tagPrefix: "test",
            components: [{ name: "widget", packageName: "@microsoft/fast-test-harness" }],
        });

        const result = await render({ tagName: "test-widget" });

        assert.ok(
            !result.preloadLinks.includes('rel="stylesheet"'),
            `should not have a stylesheet link, got: ${result.preloadLinks}`,
        );
    });

    test("should handle raw HTML via the html key", async () => {
        const { render } = createSSRRenderer({
            tagPrefix: "test",
            components: [{ name: "widget", packageName: "@microsoft/fast-test-harness" }],
        });

        const result = await render({
            html: "<test-widget>raw html</test-widget>",
        });

        assert.ok(
            result.fixture.includes("raw html"),
            `fixture should contain raw html content, got: ${result.fixture}`,
        );
    });

    test("should return empty fixture for empty query", async () => {
        const { render } = createSSRRenderer({
            tagPrefix: "test",
            components: [{ name: "widget", packageName: "@microsoft/fast-test-harness" }],
        });

        const result = await render({});

        assert.strictEqual(result.fixture, "");
    });

    test("should work with monolithic packageName mode", async () => {
        // The test harness itself doesn't have component subdirectories,
        // so the template map will be empty — but the factory should not throw.
        const { render } = createSSRRenderer({
            tagPrefix: "fast",
            packageName: "@microsoft/fast-test-harness",
            distDir: "dist/esm",
        });

        assert.ok(typeof render === "function");

        const result = await render({ tagName: "fast-widget", innerHTML: "hello" });

        // Without matching templates the generated server module should still produce output.
        assert.ok("fixture" in result);
    });

    test("should propagate shadowrootdelegatesfocus to DSD output", async () => {
        const { render } = createSSRRenderer({
            tagPrefix: "test",
            packageName: "@microsoft/fast-test-harness",
            distDir: "test/src/test-widget",
        });

        const result = await render({ tagName: "test-input", innerHTML: "" });

        assert.ok(
            result.fixture.includes("shadowrootdelegatesfocus"),
            `DSD output should include shadowrootdelegatesfocus, got: ${result.fixture}`,
        );
    });

    test("should not include shadowrootdelegatesfocus for components without it", async () => {
        const { render } = createSSRRenderer({
            tagPrefix: "test",
            components: [{ name: "widget", packageName: "@microsoft/fast-test-harness" }],
        });

        const result = await render({ tagName: "test-widget", innerHTML: "hello" });

        assert.ok(
            !result.fixture.includes("shadowrootdelegatesfocus"),
            `DSD output should not include shadowrootdelegatesfocus, got: ${result.fixture}`,
        );
    });
});
