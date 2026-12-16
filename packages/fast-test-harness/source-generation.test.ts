import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
    mkdir,
    mkdtemp,
    readFile,
    realpath,
    rm,
    stat,
    symlink,
    writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { startServer } from "./server.mjs";
import defaultConfig, { createHarnessConfig } from "./vite.config.mjs";
import "./test/native-addon.mjs";

const configModule = new URL("./vite.config.mjs", import.meta.url).href;
const nodeModules = fileURLToPath(new URL("../../node_modules/", import.meta.url));
const harnessRoot = fileURLToPath(new URL(".", import.meta.url));
const elementRoot = dirname(
    fileURLToPath(import.meta.resolve("@microsoft/fast-element/package.json")),
);
const template = (text: string) =>
    `<f-template name="source-widget"><template><p>${text} {{message}}</p></template></f-template>`;
const component = (
    directory = "./src",
    tagName = "source-widget",
    className = "SourceWidget",
    generated = "./generated",
) => ({
    tagName,
    template: `${directory}/widget.html`,
    stylesheet: `${directory}/widget.css`,
    clientModule: `${directory}/main.ts`,
    className,
    generated,
});
const defaultComponents = [component()];

async function workspace(
    t: any,
    components = JSON.stringify(defaultComponents),
    assetOptions: { assets?: string[]; css?: { inlineImports?: boolean } } = {},
) {
    const root = await mkdtemp(join(await realpath(tmpdir()), "fast-harness-sources-"));
    await mkdir(join(root, "src"));
    let server: Awaited<ReturnType<typeof startServer>> | undefined;
    t.after(async () => {
        await server?.close();
        await rm(root, { recursive: true, force: true });
    });
    await Promise.all([
        writeFile(join(root, "package.json"), '{"type":"module"}'),
        writeFile(join(root, ".gitignore"), "generated/\n"),
        writeFile(join(root, "src/widget.html"), template("HTML A")),
        writeFile(join(root, "src/widget.css"), ":host { --test-color: red; }"),
        writeFile(join(root, "src/state.ts"), 'export const message: string = "TS A";'),
        writeFile(
            join(root, "src/main.ts"),
            `import { FASTElement } from "@microsoft/fast-element/fast-element.js";
            import { template } from "../generated/source-widget.template.js";
            import { styles } from "../generated/source-widget.styles.js";
            import { message } from "./state.js";
            export class SourceWidget extends FASTElement { message = message; }
            await SourceWidget.define({name:"source-widget", template, styles});`,
        ),
        writeFile(
            join(root, "index.html"),
            '<!doctype html><source-widget></source-widget><script type="module" src="/src/main.ts"></script>',
        ),
        writeFile(join(root, "ssr.html"), "<!doctype html><!--fixture-->"),
        writeFile(
            join(root, "src/entry-server.ts"),
            `import html from "./widget.html?raw";
            import css from "./widget.css?raw";
            import { message } from "./state.js";
            export function render() {
                return { fixture: html + "<style>" + css + "</style><b>" + message + "</b>" };
            }`,
        ),
        writeFile(
            join(root, "vite.config.mjs"),
            `import { createHarnessConfig } from ${JSON.stringify(configModule)};
            export default createHarnessConfig({
                components: ${components},
                ...${JSON.stringify(assetOptions)},
                resolve: { alias: ${JSON.stringify(
                    Object.fromEntries(
                        ["html.js", "css.js", "fast-element.js"].map(name => [
                            `@microsoft/fast-element/${name}`,
                            fileURLToPath(
                                import.meta.resolve(`@microsoft/fast-element/${name}`),
                            ),
                        ]),
                    ),
                )} },
                server: {
                    watch: { useFsEvents: false, usePolling: false },
                    fs: { allow: ${JSON.stringify([root, elementRoot, harnessRoot])} }
                }
            });`,
        ),
    ]);
    return {
        root,
        async start(options = {}) {
            server = await startServer(root, root, join(root, "vite.config.mjs"), {
                port: 0,
                ...options,
            });
            return `http://localhost:${server.port}`;
        },
        async stop() {
            await server?.close();
            server = undefined;
        },
    };
}

test("disabled generation does not require the optional converter peer", () => {
    const { Module } = createRequire(import.meta.url)("node:module");
    const load = Module._load;
    Module._load = function (specifier: string, ...args: any[]) {
        if (specifier.startsWith("@microsoft/fast-build/")) {
            throw Object.assign(new Error("Missing optional peer"), {
                code: "MODULE_NOT_FOUND",
            });
        }
        return load.call(this, specifier, ...args);
    };
    try {
        assert.deepEqual(createHarnessConfig(), defaultConfig);
        assert.deepEqual(createHarnessConfig({ components: [] }), defaultConfig);
        assert.throws(
            () => createHarnessConfig({ components: defaultComponents }),
            /requires @microsoft\/fast-build with its component-sources.js API/,
        );
    } finally {
        Module._load = load;
    }
});

test("components configuration requires an array and rejects the old wrapper", () => {
    for (const components of [component(), false, null, "src"]) {
        assert.throws(
            () => createHarnessConfig({ components }),
            /components must be an array/,
        );
    }
    for (const assets of ["icon.svg", [false], null]) {
        assert.throws(
            () => createHarnessConfig({ components: defaultComponents, assets }),
            /assets must be an array/,
        );
    }
    assert.throws(
        () => createHarnessConfig({ assets: ["icon.svg"] }),
        /requires configured components/,
    );
    assert.throws(
        () =>
            createHarnessConfig({
                components: defaultComponents,
                css: { inlineImports: true },
            }),
        /requires an explicit assets array/,
    );
    const config = createHarnessConfig({
        components: defaultComponents,
        assets: [],
        css: { inlineImports: false },
    });
    assert.equal(config.assets, undefined);
    assert.equal(config.css.inlineImports, undefined);
    assert.throws(
        () => createHarnessConfig({ sources: [] }),
        /components directly instead of sources/,
    );
});

test("scoped CSS options preserve Vite settings and reject malformed options", () => {
    const viteCss = {
        devSourcemap: true,
        modules: { localsConvention: "camelCaseOnly" },
    };
    assert.deepEqual(createHarnessConfig({ css: viteCss }).css, viteCss);
    const config = createHarnessConfig({
        components: defaultComponents,
        assets: [],
        css: { ...viteCss, inlineImports: true },
    });
    assert.deepEqual(config.css, viteCss);
    for (const [options, message] of [
        [{ css: null }, /css must be an object/],
        [{ css: [] }, /css must be an object/],
        [{ css: true }, /css must be an object/],
        [{ css: { inlineImports: "true" } }, /css\.inlineImports must be a boolean/],
    ]) {
        assert.throws(
            () => createHarnessConfig({ components: defaultComponents, ...options }),
            message,
        );
    }
    assert.throws(
        () => createHarnessConfig({ css: { inlineImports: false } }),
        /requires configured components/,
    );
});

test("source mode generates on a clean checkout and watches HTML, CSS and TypeScript", {
    timeout: 120_000,
}, async t => {
    const app = await workspace(t);
    await assert.rejects(stat(join(app.root, "generated")));
    const origin = await app.start();
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.on("pageerror", error => t.diagnostic(error.message));
    await page.goto(origin);
    const element = page.locator("source-widget");
    const text = element.locator("p");
    await expect(text).toHaveText("HTML A TS A");
    const color = () =>
        element
            .evaluate(el => getComputedStyle(el).getPropertyValue("--test-color").trim())
            .catch(() => "");
    await expect.poll(color).toBe("red");
    let fixtureUrl = "";
    const renderSSR = async () => {
        if (!fixtureUrl) {
            const result = await fetch(`${origin}/generate-fixture`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ testId: "source-edit" }),
            });
            assert.equal(result.status, 200);
            fixtureUrl = (await result.json()).url;
        }
        const result = await fetch(origin + fixtureUrl);
        assert.equal(result.status, 200);
        return await result.text();
    };
    assert.match(await renderSSR(), /HTML A/);
    const ssrPage = await browser.newPage();
    await ssrPage.goto(origin + fixtureUrl);
    await expect(ssrPage.locator("b")).toHaveText("TS A");
    await writeFile(join(app.root, "src/widget.html"), template("HTML B"));
    await expect(text).toHaveText("HTML B TS A");
    assert.match(await renderSSR(), /HTML B/);
    await expect.poll(() => ssrPage.content().catch(() => "")).toContain("HTML B");
    await writeFile(join(app.root, "src/widget.css"), ":host { --test-color: blue; }");
    await expect.poll(color).toBe("blue");
    assert.match(await renderSSR(), /--test-color: blue/);
    const generated = join(app.root, "generated/source-widget.template.ts");
    const before = (await stat(generated)).mtimeMs;
    await writeFile(
        join(app.root, "src/state.ts"),
        'export const message: string = "TS B";',
    );
    await expect(text).toHaveText("HTML B TS B");
    assert.match(await renderSSR(), /<b>TS B<\/b>/);
    await expect(ssrPage.locator("b")).toHaveText("TS B");
    assert.equal((await stat(generated)).mtimeMs, before);
    const held = await readFile(generated, "utf8");
    await writeFile(join(app.root, "src/widget.html"), "<broken>");
    await expect
        .poll(async () => (await fetch(origin)).status, { intervals: [1] })
        .toBe(500);
    assert.equal(await readFile(generated, "utf8"), held);
    await writeFile(join(app.root, "src/widget.html"), template("Recovered"));
    try {
        await expect(text).toHaveText("Recovered TS B");
    } catch (error) {
        t.diagnostic(`Generated template: ${await readFile(generated, "utf8")}`);
        t.diagnostic(
            `Recovery page: ${await page.content().catch(error => error.message)}`,
        );
        throw error;
    }
    await expect.poll(() => ssrPage.content().catch(() => "")).toContain("Recovered");
    assert.equal((await fetch(origin, { headers: { Accept: "text/html" } })).status, 200);
    const config = join(app.root, "vite.config.mjs");
    await writeFile(
        config,
        (await readFile(config, "utf8")).replace(
            "components:",
            'plugins: [{ name: "restart-proof", transformIndexHtml: html => html + "<!--restarted-->" }], components:',
        ),
    );
    await expect.poll(() => page.content().catch(() => "")).toContain("<!--restarted-->");
    await writeFile(
        join(app.root, "src/state.ts"),
        'export const message: string = "TS C";',
    );
    await expect(text).toHaveText("Recovered TS C");
    await expect(ssrPage.locator("b")).toHaveText("TS C");
});

test("source recovery catches repairs completed before the error page connects", {
    timeout: 30_000,
}, async t => {
    const app = await workspace(t);
    const origin = await app.start();
    await writeFile(join(app.root, "src/widget.html"), "<broken>");
    await expect
        .poll(
            async () =>
                (await fetch(origin, { headers: { Accept: "text/html" } })).status,
        )
        .toBe(500);
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    let resumeClient = () => {};
    const clientGate = new Promise<void>(resolve => {
        resumeClient = resolve;
    });
    await page.route("**/@vite/client", async route => {
        await clientGate;
        await route.continue();
    });
    try {
        const clientRequest = page.waitForRequest("**/@vite/client");
        const response = await page.goto(origin, { waitUntil: "commit" });
        assert.equal(response?.status(), 500);
        await clientRequest;
        await writeFile(join(app.root, "src/widget.html"), template("Recovered"));
        await expect
            .poll(
                async () =>
                    (await fetch(origin, { headers: { Accept: "text/html" } })).status,
            )
            .toBe(200);
        await expect
            .poll(() =>
                readFile(join(app.root, "generated/source-widget.template.ts"), "utf8"),
            )
            .toContain("Recovered");
    } finally {
        resumeClient();
        await page.unrouteAll({ behavior: "wait" });
    }
    await expect(page.locator("source-widget p")).toHaveText("Recovered TS A");
});

test("raw SSR CSS and direct stylesheet requests share processed client bytes", async t => {
    const app = await workspace(t, JSON.stringify(defaultComponents), {
        assets: ["./src/icon.svg"],
    });
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
    const uri = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
    await writeFile(join(app.root, "src/icon.svg"), svg);
    await writeFile(
        join(app.root, "src/widget.css"),
        ':host { mask-image: url("./icon.svg") }',
    );
    const origin = await app.start();
    for (const suffix of ["?raw", "?direct"]) {
        const response = await fetch(`${origin}/src/widget.css${suffix}`);
        assert.equal(response.status, 200);
        assert.ok((await response.text()).includes(uri));
    }
    const urlResponse = await fetch(`${origin}/src/widget.css?url`);
    const urlModule = await urlResponse.text();
    assert.ok(urlModule.includes("/src/widget.css"));
    assert.ok(!urlModule.includes(uri), urlModule);
    const response = await fetch(`${origin}/generate-fixture`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ testId: "raw-css-assets" }),
    });
    assert.equal(response.status, 200, await response.clone().text());
    const { url } = await response.json();
    assert.ok((await (await fetch(origin + url)).text()).includes(uri));
    assert.ok(
        (
            await readFile(join(app.root, "generated/source-widget.styles.ts"), "utf8")
        ).includes(uri),
    );
});

test("consumer package templates share publisher preparation across CSR, native SSR and dependency edits", {
    timeout: 60_000,
}, async t => {
    const app = await workspace(
        t,
        JSON.stringify([
            {
                ...component(),
                template: "@fixture/source-templates/action/template.html",
                sourceTagName: "library-widget",
                stylePlaceholder: "styles",
                clientModule: "./src/element.ts",
            },
        ]),
    );
    const dependency = join(app.root, "node_modules/@fixture/source-templates");
    const publisher = join(dependency, "publisher.html");
    const upstream = (label: string) =>
        `<f-template name="library-widget" shadowrootmode="open"><template>{{styles}}<p>${label} {{message}}</p></template></f-template>`;
    await mkdir(dependency, { recursive: true });
    await mkdir(join(app.root, "node_modules/@microsoft"));
    for (const name of ["fast-element", "fast-build", "fast-test-harness"]) {
        await symlink(
            dirname(
                fileURLToPath(import.meta.resolve(`@microsoft/${name}/package.json`)),
            ),
            join(app.root, `node_modules/@microsoft/${name}`),
            "junction",
        );
    }
    await Promise.all([
        writeFile(
            join(dependency, "package.json"),
            JSON.stringify({
                name: "@fixture/source-templates",
                exports: {
                    "./action/template.html": {
                        import: "./not-the-selected-condition.html",
                        require: "./publisher.html",
                    },
                },
            }),
        ),
        writeFile(publisher, upstream("Upstream A")),
        writeFile(
            join(app.root, "src/element.ts"),
            `import { FASTElement } from "@microsoft/fast-element/fast-element.js";
            import { attr } from "@microsoft/fast-element/attr.js";
            export class SourceWidget extends FASTElement { @attr message = "TS A"; }`,
        ),
        writeFile(
            join(app.root, "src/main.ts"),
            `import { SourceWidget } from "./element.js";
            import { template } from "../generated/source-widget.template.js";
            import { styles } from "../generated/source-widget.styles.js";
            await SourceWidget.define({name:"source-widget", template, styles});`,
        ),
        writeFile(
            join(app.root, "src/entry-server.ts"),
            `import { template as source } from "virtual:fast-component-template/source-widget";
            import css from "./widget.css?raw";
            import { createRequire } from "node:module";
            import { buildEntryHtml, buildState } from "@microsoft/fast-test-harness/ssr/render.js";
            const require = createRequire(import.meta.url);
            const wasm = require("@microsoft/fast-build/wasm/microsoft_fast_build.js");
            const { compileServerArtifact } = require("@microsoft/fast-build/server.js");
            const { loadNativeHost } = require("@microsoft/fast-build/native-host.mjs");
            const Program = loadNativeHost();
            export function render(query) {
                const composed = wasm.compose_f_template_styles_with_options(source, {kind:"inline", css});
                let template;
                try { template = composed.html; } finally { composed.free(); }
                const [{name, ...definition}] = JSON.parse(wasm.parse_f_templates(template));
                const artifact = compileServerArtifact(buildEntryHtml(query), {[name]:definition});
                const program = new Program(Buffer.from(artifact));
                const fixture = program.renderEntryJson(Buffer.from(JSON.stringify(buildState(query)))).toString("utf8");
                return {template, fixture, preloadLinks:""};
            }`,
        ),
        writeFile(
            join(app.root, "src/entry-client.ts"),
            `import { enableHydration } from "@microsoft/fast-element/hydration.js";
            import { declarativeTemplate } from "@microsoft/fast-element/declarative.js";
            import { SourceWidget } from "./element.js";
            const hydration = enableHydration();
            await SourceWidget.define({name:"source-widget", template:declarativeTemplate()});
            await hydration.whenHydrated();
            window.sourceHydrated = true;`,
        ),
        writeFile(
            join(app.root, "ssr.html"),
            '<!doctype html><html><head><!--stylespreload--></head><body><!--fixture--><!--templates--><script type="module" src="/src/entry-client.ts"></script></body></html>',
        ),
    ]);
    const origin = await app.start();
    const generated = join(app.root, "generated/source-widget.template.ts");
    assert.match(await readFile(generated, "utf8"), /html<SourceWidget>/);
    assert.doesNotMatch(await readFile(generated, "utf8"), /x\.styles|library-widget/);
    const response = await fetch(`${origin}/generate-fixture`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            testId: "package-template",
            tagName: "source-widget",
            attributes: JSON.stringify({ message: "Server" }),
        }),
    });
    assert.equal(response.status, 200, await response.clone().text());
    const { url } = await response.json();
    const html = await (await fetch(origin + url)).text();
    assert.match(html, /<template shadowrootmode="open"/);
    assert.match(html, /<f-template name="source-widget"/);
    assert.doesNotMatch(html, /library-widget|\{\{styles\}\}/);
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    let resume = () => {};
    const gate = new Promise<void>(resolve => {
        resume = resolve;
    });
    await page.route("**/src/entry-client.ts", async route => {
        await gate;
        await route.continue();
    });
    try {
        await page.goto(origin + url, { waitUntil: "commit" });
        await expect(page.locator("source-widget p")).toHaveText("Upstream A Server");
        await expect
            .poll(() =>
                page
                    .locator("source-widget")
                    .evaluate(el =>
                        getComputedStyle(el).getPropertyValue("--test-color").trim(),
                    ),
            )
            .toBe("red");
        await page.evaluate(() => {
            (window as any).serverNode = document
                .querySelector("source-widget")!
                .shadowRoot!.querySelector("p");
        });
    } finally {
        resume();
    }
    await expect
        .poll(() => page.evaluate(() => (window as any).sourceHydrated))
        .toBe(true);
    assert.equal(
        await page.evaluate(
            () =>
                (window as any).serverNode ===
                document.querySelector("source-widget")!.shadowRoot!.querySelector("p"),
        ),
        true,
    );
    await page.locator("source-widget").evaluate(el => {
        (el as any).message = "Client";
    });
    await expect(page.locator("source-widget p")).toHaveText("Upstream A Client");
    const csr = await browser.newPage();
    await csr.goto(origin);
    await expect(csr.locator("source-widget p")).toHaveText("Upstream A TS A");
    await writeFile(publisher, upstream("Upstream B"));
    await expect.poll(() => readFile(generated, "utf8")).toContain("Upstream B");
    await expect
        .poll(async () => (await fetch(origin + url)).text())
        .toContain("Upstream B");
    await expect(csr.locator("source-widget p")).toHaveText("Upstream B TS A");
    assert.equal(await readFile(publisher, "utf8"), upstream("Upstream B"));
    assert.deepEqual(errors, []);
});

test("authored package exports render and hydrate through native SSR without dist", {
    timeout: 60_000,
}, async t => {
    const app = await workspace(
        t,
        JSON.stringify([{ ...component(), clientModule: "./src/element.ts" }]),
        {
            assets: [
                "./src/palette.css",
                "./src/alternate.css",
                "./src/icons/icon.svg",
                "./src/icons/next.svg",
            ],
            css: { inlineImports: true },
        },
    );
    const icon = (color: string) =>
        `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><path fill="${color}" d="M0 0h1v1H0z"/></svg>`;
    const dataUrl = (color: string) =>
        `url("data:image/svg+xml;base64,${Buffer.from(icon(color)).toString("base64")}")`;
    await mkdir(join(app.root, "src/icons"));
    await Promise.all([
        writeFile(join(app.root, "src/icons/icon.svg"), icon("red")),
        writeFile(join(app.root, "src/icons/next.svg"), icon("green")),
        writeFile(join(app.root, "src/palette.css"), ":host { --test-color: red }"),
        writeFile(join(app.root, "src/alternate.css"), ":host { --test-color: red }"),
        writeFile(
            join(app.root, "src/widget.css"),
            '@import "./palette.css"; :host { mask-image: url("./icons/icon.svg") }',
        ),
    ]);
    const packageName = `fast-harness-source-${randomUUID()}`;
    const packageLink = join(nodeModules, packageName);
    await symlink(app.root, packageLink, "junction");
    t.after(() => rm(packageLink, { force: true }));
    await symlink(nodeModules, join(app.root, "node_modules"), "junction");
    await Promise.all([
        writeFile(
            join(app.root, "package.json"),
            JSON.stringify({
                name: packageName,
                type: "module",
                exports: {
                    "./template.html": "./src/widget.html",
                    "./styles.css": "./src/widget.css",
                },
            }),
        ),
        writeFile(
            join(app.root, "src/widget.html"),
            '<f-template name="source-widget" shadowrootmode="open"><template><p>HTML A {{label}}</p></template></f-template>',
        ),
        writeFile(
            join(app.root, "src/element.ts"),
            `import { FASTElement } from "@microsoft/fast-element/fast-element.js";
            import { attr } from "@microsoft/fast-element/attr.js";
            export class SourceWidget extends FASTElement { @attr label = ""; }`,
        ),
        writeFile(
            join(app.root, "src/entry-server.ts"),
            `import { createSSRRenderer } from "@microsoft/fast-test-harness/ssr/render.js";
            export const { render } = createSSRRenderer({
                tagPrefix: "source",
                components: [{ name: "widget", packageName: ${JSON.stringify(packageName)} }],
            });`,
        ),
        writeFile(
            join(app.root, "src/entry-client.ts"),
            `import { enableHydration } from "@microsoft/fast-element/hydration.js";
            import { declarativeTemplate } from "@microsoft/fast-element/declarative.js";
            import { SourceWidget } from "./element.js";
            const hydration = enableHydration();
            await SourceWidget.define({ name: "source-widget", template: declarativeTemplate() });
            await hydration.whenHydrated();
            window.sourceHydrated = true;`,
        ),
        writeFile(
            join(app.root, "ssr.html"),
            '<!doctype html><html><head><!--stylespreload--></head><body><!--fixture--><!--templates--><script type="module" src="/src/entry-client.ts"></script></body></html>',
        ),
    ]);
    await assert.rejects(stat(join(app.root, "dist")));
    await assert.rejects(stat(join(app.root, "generated")));
    const origin = await app.start();
    const result = await fetch(`${origin}/generate-fixture`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            testId: "native-source",
            tagName: "source-widget",
            attributes: JSON.stringify({ label: "Server" }),
        }),
    });
    assert.equal(result.status, 200, await result.clone().text());
    const { url } = await result.json();
    const html = await (await fetch(origin + url)).text();
    assert.match(html, /<template shadowrootmode="open"/);
    assert.match(html, /HTML A/);
    assert.match(html, /Server/);
    assert.match(html, /widget\.css/);
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    let resumeClient = () => {};
    const clientGate = new Promise<void>(resolve => {
        resumeClient = resolve;
    });
    await page.route("**/src/entry-client.ts", async route => {
        await clientGate;
        await route.continue();
    });
    const text = page.locator("source-widget p");
    const mask = (target: typeof page) => () =>
        target
            .locator("source-widget")
            .evaluate(element => getComputedStyle(element).maskImage)
            .catch(() => "");
    try {
        await page.goto(origin + url, { waitUntil: "commit" });
        await expect(text).toHaveText("HTML A Server");
        await expect.poll(mask(page)).toBe(dataUrl("red"));
        await page.evaluate(() => {
            (window as any).serverNode = document
                .querySelector("source-widget")!
                .shadowRoot!.querySelector("p");
        });
    } finally {
        resumeClient();
    }
    const hydrated = () =>
        page.evaluate(() => (window as any).sourceHydrated === true).catch(() => false);
    await expect.poll(hydrated).toBe(true);
    const csrPage = await browser.newPage();
    await csrPage.goto(origin);
    await expect.poll(mask(csrPage)).toBe(dataUrl("red"));
    assert.equal(
        await page.evaluate(
            () =>
                (window as any).serverNode ===
                document.querySelector("source-widget")!.shadowRoot!.querySelector("p"),
        ),
        true,
    );
    await page.locator("source-widget").evaluate(el => {
        (el as any).label = "Client";
    });
    await expect(text).toHaveText("HTML A Client");
    await writeFile(
        join(app.root, "src/widget.html"),
        '<f-template name="source-widget" shadowrootmode="open"><template><p>HTML B {{label}}</p></template></f-template>',
    );
    await expect(text).toHaveText("HTML B Server");
    await expect.poll(hydrated).toBe(true);
    assert.match(await (await fetch(origin + url)).text(), /HTML B/);
    const color = () =>
        page
            .locator("source-widget")
            .evaluate(el => getComputedStyle(el).getPropertyValue("--test-color").trim())
            .catch(() => "");
    await expect.poll(color).toBe("red");
    await writeFile(join(app.root, "src/icons/icon.svg"), icon("blue"));
    await expect.poll(mask(page)).toBe(dataUrl("blue"));
    await expect.poll(mask(csrPage)).toBe(dataUrl("blue"));
    const stylesFile = join(app.root, "generated/source-widget.styles.ts");
    const heldStyles = await readFile(stylesFile, "utf8");
    await rm(join(app.root, "src/icons/icon.svg"));
    await expect.poll(async () => (await fetch(origin)).status).toBe(500);
    assert.equal(await readFile(stylesFile, "utf8"), heldStyles);
    await writeFile(join(app.root, "src/icons/icon.svg"), icon("purple"));
    await expect.poll(mask(page)).toBe(dataUrl("purple"));
    await expect.poll(mask(csrPage)).toBe(dataUrl("purple"));
    await writeFile(
        join(app.root, "src/widget.css"),
        '@import "./alternate.css"; :host { mask-image: url("./icons/next.svg") }',
    );
    await expect.poll(mask(page)).toBe(dataUrl("green"));
    await expect.poll(mask(csrPage)).toBe(dataUrl("green"));
    await writeFile(join(app.root, "src/icons/next.svg"), icon("orange"));
    await expect.poll(mask(page)).toBe(dataUrl("orange"));
    await expect.poll(mask(csrPage)).toBe(dataUrl("orange"));
    await writeFile(join(app.root, "src/alternate.css"), ":host { --test-color: green }");
    await expect.poll(color).toBe("green");
    await expect
        .poll(() =>
            csrPage
                .locator("source-widget")
                .evaluate(element =>
                    getComputedStyle(element).getPropertyValue("--test-color").trim(),
                )
                .catch(() => ""),
        )
        .toBe("green");
    await writeFile(join(app.root, "src/widget.css"), ":host { --test-color: blue; }");
    await expect.poll(color).toBe("blue");
    await expect.poll(hydrated).toBe(true);
    assert.equal(page.url(), origin + url);
    assert.deepEqual(errors, []);
    await assert.rejects(stat(join(app.root, "dist")));
    assert.match(
        await readFile(join(app.root, "generated/source-widget.template.ts"), "utf8"),
        /HTML B/,
    );
    assert.match(
        await readFile(join(app.root, "generated/source-widget.styles.ts"), "utf8"),
        /blue/,
    );
});

test("explicit nested sources are watched, unlisted files ignored, and stale owned outputs removed", async t => {
    const nested = {
        ...component(),
        tagName: "nested-widget",
        template: "./src/nested/widget.html",
        stylesheet: "./src/nested/widget.css",
        generated: "./generated/",
    };
    const app = await workspace(t, JSON.stringify([component(), nested]));
    await mkdir(join(app.root, "src/nested"));
    await writeFile(join(app.root, "src/nested/widget.html"), template("Nested"));
    await writeFile(join(app.root, "src/nested/widget.css"), ":host { color: green; }");
    await writeFile(join(app.root, "src/unlisted.html"), "<broken>");
    const origin = await app.start();
    const output = join(app.root, "generated");
    await assert.rejects(stat(join(output, "unlisted.template.ts")));
    await writeFile(join(app.root, "src/nested/widget.html"), template("Nested edit"));
    await expect
        .poll(() =>
            readFile(join(output, "nested-widget.template.ts"), "utf8").catch(() => ""),
        )
        .toContain("Nested edit");
    await expect
        .poll(() =>
            readFile(join(output, "nested-widget.styles.ts"), "utf8").catch(() => ""),
        )
        .toContain("color: green");
    const handwritten = join(output, "handwritten.ts");
    await writeFile(handwritten, "export const keep = true;\n");
    await rm(join(app.root, "src/nested/widget.css"));
    await expect.poll(async () => (await fetch(origin)).status).toBe(500);
    await writeFile(join(app.root, "src/nested/widget.css"), ":host { color: blue; }");
    await expect
        .poll(
            async () =>
                (await fetch(origin, { headers: { Accept: "text/html" } })).status,
        )
        .toBe(200);
    await app.stop();
    const config = join(app.root, "vite.config.mjs");
    await writeFile(
        config,
        (await readFile(config, "utf8")).replace(
            JSON.stringify([component(), nested]),
            JSON.stringify(defaultComponents),
        ),
    );
    await app.start();
    await expect
        .poll(() =>
            stat(join(output, "nested-widget.styles.ts")).then(
                () => true,
                () => false,
            ),
        )
        .toBe(false);
    await assert.rejects(stat(join(output, "nested-widget.template.ts")));
    assert.equal(await readFile(handwritten, "utf8"), "export const keep = true;\n");
});

test("source generation never overwrites handwritten TypeScript", async t => {
    const app = await workspace(t);
    await mkdir(join(app.root, "generated"));
    const output = join(app.root, "generated/source-widget.template.ts");
    await writeFile(output, "export const handwritten = true;\n");
    await assert.rejects(app.start(), /Refusing to overwrite/);
    assert.equal(await readFile(output, "utf8"), "export const handwritten = true;\n");
});

test("asset declarations are validated before replacing generated outputs", async t => {
    const app = await workspace(t, JSON.stringify(defaultComponents), {
        assets: ["./generated/input.svg"],
    });
    await mkdir(join(app.root, "generated"));
    const asset = join(app.root, "generated/input.svg");
    await writeFile(asset, "<svg/>");
    await assert.rejects(app.start(), /generated directory/);
    assert.equal(await readFile(asset, "utf8"), "<svg/>");
    await assert.rejects(stat(join(app.root, "generated/source-widget.styles.ts")));
});

test("source generation rejects directory overlap and symlink output traversal", async t => {
    const app = await workspace(t);
    const config = join(app.root, "vite.config.mjs");
    const original = await readFile(config, "utf8");
    await writeFile(
        config,
        original.replace('"generated":"./generated"', '"generated":"."'),
    );
    await assert.rejects(
        app.start(),
        /generated directory must not contain component inputs/,
    );
    await writeFile(config, original);
    await mkdir(join(app.root, "outside"));
    await mkdir(join(app.root, "generated"));
    const target = join(app.root, "outside/handwritten.ts");
    await writeFile(target, "export const keep = true;");
    await symlink(
        join(app.root, "outside"),
        join(app.root, "generated/source-widget.template.ts"),
        "junction",
    );
    await assert.rejects(app.start(), /Refusing to overwrite/);
    assert.equal(await readFile(target, "utf8"), "export const keep = true;");
    await assert.rejects(stat(join(app.root, "generated/source-widget.styles.ts")));
});

test("components without a stylesheet generate only a typed template", async t => {
    const { stylesheet, ...withoutStyles } = component();
    const app = await workspace(t, JSON.stringify([withoutStyles]));
    await writeFile(
        join(app.root, "src/shell.html"),
        "<!doctype html><title>Shell</title>",
    );
    await app.start();
    assert.match(
        await readFile(join(app.root, "generated/source-widget.template.ts"), "utf8"),
        /html<SourceWidget>/,
    );
    await assert.rejects(stat(join(app.root, "generated/shell.template.ts")));
    await assert.rejects(stat(join(app.root, "generated/source-widget.styles.ts")));
});

test("per-template source types preserve binding checks in generated TypeScript", async t => {
    const components = [
        {
            ...component(),
            clientModule: "./src/model.ts",
        },
        {
            tagName: "other-widget",
            template: "./src/other.html",
            className: "OtherWidget",
            clientModule: "./src/other-model.ts",
            generated: "./src/generated/",
        },
    ];
    const app = await workspace(t, JSON.stringify(components));
    await mkdir(join(app.root, "node_modules/@microsoft"), { recursive: true });
    await symlink(
        elementRoot,
        join(app.root, "node_modules/@microsoft/fast-element"),
        "junction",
    );
    await symlink(
        harnessRoot,
        join(app.root, "node_modules/@microsoft/fast-test-harness"),
        "junction",
    );
    await writeFile(
        join(app.root, "config.ts"),
        `import { createHarnessConfig } from "@microsoft/fast-test-harness/vite.config.mjs";
        import type { SourceComponent } from "@microsoft/fast-test-harness/vite.config.mjs";
        import { template as preparedHtml } from "virtual:fast-component-template/source-widget";
        const preparedString: string = preparedHtml;
        const components: SourceComponent[] = ${JSON.stringify(components)};
        const component = components[0];
        createHarnessConfig({ components });
        createHarnessConfig({ components: [{ ...component, sourceTagName: "library-widget", stylePlaceholder: "styles" }] });
        createHarnessConfig({ components, assets: ["./icon.svg"], css: { inlineImports: true, devSourcemap: true } });
        // @ts-expect-error Asset declarations must be file arrays.
        createHarnessConfig({ components, assets: "./icon.svg" });
        // @ts-expect-error Import processing must be explicitly boolean.
        createHarnessConfig({ components, css: { inlineImports: "true" } });
        createHarnessConfig({ components: [] });
        // @ts-expect-error Components must always be an array.
        createHarnessConfig({ components: component });
        // @ts-expect-error An empty array, not false, disables generation.
        createHarnessConfig({ components: false });
        // @ts-expect-error The unpublished configuration name has been replaced.
        createHarnessConfig({ sourceGeneration: components });
        // @ts-expect-error The sources wrapper is no longer supported.
        createHarnessConfig({ sources: [{ outDir: "./generated", components }] });
        // @ts-expect-error A component must identify the exported class.
        const incomplete: SourceComponent = { tagName: "my-widget", template: "./widget.html", clientModule: "./widget.ts", generated: "./generated" };
        // @ts-expect-error Each component must identify its generated directory.
        const noOutput: SourceComponent = { tagName: "my-widget", template: "./widget.html", clientModule: "./widget.ts", className: "MyWidget" };
        // @ts-expect-error Glob settings are not component configuration.
        createHarnessConfig({ components: [{ ...component, templates: "**/*.html" }] });`,
    );
    await writeFile(
        join(app.root, "src/model.ts"),
        'export class SourceWidget { message = ""; }',
    );
    await writeFile(
        join(app.root, "src/other-model.ts"),
        'export class OtherWidget { label = ""; }',
    );
    await writeFile(
        join(app.root, "src/other.html"),
        '<f-template name="other-widget"><template><p>{{label}}</p></template></f-template>',
    );
    await app.start();
    assert.match(
        await readFile(join(app.root, "generated/source-widget.template.ts"), "utf8"),
        /import type \{ SourceWidget \} from "\.\.\/src\/model\.js"/,
    );
    assert.match(
        await readFile(join(app.root, "src/generated/other-widget.template.ts"), "utf8"),
        /import type \{ OtherWidget \} from "\.\.\/other-model\.js"/,
    );
    const ts: typeof import("typescript") = createRequire(import.meta.url)("typescript");
    const diagnostics = () =>
        ts.getPreEmitDiagnostics(
            ts.createProgram({
                rootNames: [
                    join(app.root, "config.ts"),
                    join(app.root, "generated/source-widget.template.ts"),
                    join(app.root, "src/generated/other-widget.template.ts"),
                ],
                options: {
                    noEmit: true,
                    strict: true,
                    skipLibCheck: true,
                    types: [],
                    target: ts.ScriptTarget.ES2022,
                    module: ts.ModuleKind.NodeNext,
                    moduleResolution: ts.ModuleResolutionKind.NodeNext,
                },
            }),
        );
    assert.deepEqual(
        diagnostics().map(d => ts.flattenDiagnosticMessageText(d.messageText, "\n")),
        [],
    );
    await writeFile(join(app.root, "src/widget.html"), template("{{misspelled}}"));
    await expect
        .poll(() =>
            readFile(join(app.root, "generated/source-widget.template.ts"), "utf8"),
        )
        .toContain("misspelled");
    const errors = diagnostics();
    assert.equal(errors.length, 1);
    assert.equal(errors[0].code, 2339);
    assert.match(
        ts.flattenDiagnosticMessageText(errors[0].messageText, "\n"),
        /misspelled.*SourceWidget/,
    );
});

test("per-component generated directories support independent package routes", {
    timeout: 60_000,
}, async t => {
    const app = await workspace(
        t,
        JSON.stringify([
            component("./src", "source-widget", "SourceWidget", "./src/generated"),
            component(
                "./other/src",
                "other-widget",
                "OtherWidget",
                "./other/src/generated/",
            ),
        ]),
    );
    const other = join(app.root, "other");
    await mkdir(join(other, "src"), { recursive: true });
    const main = (await readFile(join(app.root, "src/main.ts"), "utf8")).replaceAll(
        "../generated/",
        "./generated/",
    );
    await Promise.all([
        writeFile(join(app.root, "src/main.ts"), main),
        writeFile(
            join(other, "index.html"),
            '<!doctype html><other-widget></other-widget><script type="module" src="/src/main.ts"></script>',
        ),
        writeFile(
            join(other, "src/main.ts"),
            main
                .replaceAll("SourceWidget", "OtherWidget")
                .replaceAll("source-widget", "other-widget"),
        ),
        writeFile(join(other, "src/widget.html"), template("Other A")),
        writeFile(join(other, "src/widget.css"), ":host { --test-color: green; }"),
        writeFile(join(other, "src/state.ts"), 'export const message = "Other TS A";'),
    ]);
    const origin = await app.start({
        routes: [
            { base: "/one/", root: app.root },
            { base: "/two/", root: other },
        ],
    });
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const first = await browser.newPage();
    const second = await browser.newPage();
    await first.goto(`${origin}/one/`);
    await second.goto(`${origin}/two/`);
    await expect(first.locator("source-widget p")).toHaveText("HTML A TS A");
    await expect(second.locator("other-widget p")).toHaveText("Other A Other TS A");
    await writeFile(join(other, "src/widget.html"), template("Other B"));
    await expect(second.locator("other-widget p")).toHaveText("Other B Other TS A");
    await writeFile(join(app.root, "src/widget.html"), template("First B"));
    await expect(first.locator("source-widget p")).toHaveText("First B TS A");
    await writeFile(join(other, "src/state.ts"), 'export const message = "Other TS B";');
    await expect(second.locator("other-widget p")).toHaveText("Other B Other TS B");
    await writeFile(join(other, "src/widget.css"), ":host { --test-color: blue; }");
    await expect
        .poll(() =>
            second
                .locator("other-widget")
                .evaluate(el =>
                    getComputedStyle(el).getPropertyValue("--test-color").trim(),
                )
                .catch(() => ""),
        )
        .toBe("blue");
    await app.stop();
    const config = join(app.root, "vite.config.mjs");
    await writeFile(
        config,
        (await readFile(config, "utf8")).replace(
            '"stylesheet":"./other/src/widget.css",',
            "",
        ),
    );
    await app.start();
    await assert.rejects(stat(join(other, "src/generated/other-widget.styles.ts")));
    assert.match(
        await readFile(join(other, "src/generated/other-widget.template.ts"), "utf8"),
        /Other B/,
    );
    assert.match(
        await readFile(join(app.root, "src/generated/source-widget.template.ts"), "utf8"),
        /First B/,
    );
});

test("component outputs reject nested directories and preflight all conversions", async t => {
    const app = await workspace(t);
    await mkdir(join(app.root, "other/src"), { recursive: true });
    await writeFile(join(app.root, "other/src/widget.html"), "<broken>");
    await writeFile(join(app.root, "other/src/widget.css"), ":host {}");
    await writeFile(join(app.root, "other/src/main.ts"), "export class OtherWidget {}");
    const config = join(app.root, "vite.config.mjs");
    const original = await readFile(config, "utf8");
    const configure = async (generated: string, tagName = "other-widget") =>
        writeFile(
            config,
            original.replace(
                JSON.stringify(defaultComponents),
                JSON.stringify([
                    component(),
                    component("./other/src", tagName, "OtherWidget", generated),
                ]),
            ),
        );
    for (const generated of ["./generated/nested", "./other"]) {
        await configure(generated);
        await assert.rejects(
            app.start(),
            /overlap|generated directory must not contain component inputs/,
        );
        await assert.rejects(stat(join(app.root, "generated/source-widget.template.ts")));
    }
    await symlink(
        join(app.root, "generated"),
        join(app.root, "generated-alias"),
        "junction",
    );
    await configure("./generated-alias", "source-widget");
    await assert.rejects(app.start(), /Multiple sources generate the same output/);
    await configure("./other/generated");
    await assert.rejects(app.start(), /Source generation failed/);
    await assert.rejects(stat(join(app.root, "generated/source-widget.template.ts")));
    await writeFile(join(app.root, "other/src/widget.html"), template("Shared output"));
    await configure("./generated-alias");
    await app.start();
    assert.match(
        await readFile(join(app.root, "generated/source-widget.template.ts"), "utf8"),
        /HTML A/,
    );
    assert.match(
        await readFile(join(app.root, "generated/other-widget.template.ts"), "utf8"),
        /Shared output/,
    );
});

test("explicit components reject invalid configuration and duplicate outputs", () => {
    for (const tagName of ["m-fast-card", "a-", "a--b", "a_.-b"]) {
        assert.doesNotThrow(() =>
            createHarnessConfig({ components: [{ ...component(), tagName }] }),
        );
    }
    for (const invalid of [
        null,
        {},
        { ...component(), tagName: "../widget" },
        { ...component(), tagName: "widget" },
        { ...component(), tagName: "A-widget" },
        { ...component(), tagName: "a-b!" },
        { ...component(), template: "./src/widget.ts" },
        { ...component(), stylesheet: false },
        { ...component(), clientModule: "./src/model.html" },
        { ...component(), className: "../Widget" },
        { ...component(), generated: "" },
        { ...component(), generated: false },
    ]) {
        assert.throws(
            () =>
                createHarnessConfig({
                    components: [invalid],
                }),
            /Each component requires/,
        );
    }
    assert.throws(
        () =>
            createHarnessConfig({
                components: [component(), component()],
            }),
        /Duplicate component output/,
    );
    for (const key of [
        "srcDir",
        "root",
        "templates",
        "stylesheets",
        "templateTypes",
        "outDir",
        "components",
    ]) {
        assert.throws(
            () =>
                createHarnessConfig({
                    components: [{ ...component(), [key]: "**/*" }],
                }),
            /accept exact source paths and generated/,
        );
    }
});
