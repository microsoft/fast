import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { processStylesheet } from "../css-assets.js";

async function fixture(t, files) {
    const directory = await fs.realpath(
        await fs.mkdtemp(path.join(os.tmpdir(), "fast-imports-")),
    );
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    for (const [filename, source] of Object.entries(files)) {
        await fs.mkdir(path.dirname(path.join(directory, filename)), { recursive: true });
        await fs.writeFile(path.join(directory, filename), source);
    }
    return {
        directory,
        options: {
            baseDir: directory,
            assets: Object.keys(files).filter(name => name !== "root.css"),
            css: { inlineImports: true },
        },
    };
}

test("recursive imports preserve per-file bases, repeated rules, layers, supports, and media", async t => {
    const { directory, options } = await fixture(t, {
        "root.css": `@layer reset, theme;
            @import "./nested/child.css" layer(theme) supports(display: grid) screen and (min-width: 1px);
            @import "./nested/child.css" layer(theme) supports(not (display: grid));
            .root { margin: 0 }`,
        "nested/child.css":
            '@charset "UTF-8";\n@import "./deep.css";\n.child { mask-image: url("./icon.svg") }',
        "nested/deep.css": ".deep { color: red }",
        "nested/icon.svg": '<svg xmlns="http://www.w3.org/2000/svg"/>',
    });
    const result = await processStylesheet("root.css", options);
    assert.ok(!result.css.includes("@import"));
    assert.ok(!result.css.includes("@charset"));
    assert.equal(result.css.split(".deep {").length - 1, 2);
    assert.ok(
        result.css.includes("@layer theme {\n@supports (display: grid) {\n@media screen"),
    );
    assert.ok(result.css.includes("data:image/svg+xml;base64,"));
    assert.deepEqual(
        new Set(result.inputFiles),
        new Set(
            ["root.css", "nested/child.css", "nested/deep.css", "nested/icon.svg"].map(
                filename => path.join(directory, filename),
            ),
        ),
    );
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.setContent(
        `<style>${result.css}</style><span class="deep">imported</span>`,
    );
    assert.equal(
        await page.locator(".deep").evaluate(element => getComputedStyle(element).color),
        "rgb(255, 0, 0)",
    );
});

test("listing a stylesheet does not flatten imports without the explicit option", async t => {
    const { options } = await fixture(t, {
        "root.css": '@import "./child.css"; .root {}',
        "child.css": "not valid CSS }",
    });
    for (const css of [undefined, {}, { inlineImports: false }]) {
        const result = await processStylesheet("root.css", { ...options, css });
        assert.equal(result.css, '@import "./child.css"; .root {}');
        assert.equal(result.inputFiles.length, 1);
    }
});

test("CSS processing rejects legacy and malformed import options", async t => {
    const { directory } = await fixture(t, { "root.css": ".root {}" });
    for (const [options, message] of [
        [{ inlineImports: true }, /use css\.inlineImports/],
        [{ css: null }, /css must be an object/],
        [{ css: [] }, /css must be an object/],
        [{ css: true }, /css must be an object/],
        [{ css: { inlineImports: "true" } }, /css\.inlineImports must be a boolean/],
    ]) {
        await assert.rejects(
            processStylesheet("root.css", { baseDir: directory, ...options }),
            message,
        );
    }
});

test("cycles report canonical chains and imported parsing errors retain original locations", async t => {
    const { directory, options } = await fixture(t, {
        "root.css": '@import "./nested/child.css";',
        "nested/child.css": '@import "../root.css";',
    });
    options.assets.push("root.css");
    await assert.rejects(
        processStylesheet("root.css", options),
        error =>
            error.code === "css-import-cycle" &&
            error.importChain
                .join(" -> ")
                .includes(path.join(directory, "nested/child.css")),
    );
    await fs.writeFile(
        path.join(directory, "nested/child.css"),
        'a {\n background: url("unterminated',
    );
    await assert.rejects(
        processStylesheet("root.css", options),
        error =>
            error.code === "invalid-css" &&
            error.line === 2 &&
            error.filename === path.join(directory, "nested/child.css") &&
            error.importChain.length === 2,
    );
});

test("namespace and retained-import ordering limitations fail instead of altering semantics", async t => {
    const cases = [
        [
            '@import "./child.css"; @namespace svg "urn:svg";',
            ".child {}",
            "css-import-namespace",
        ],
        [
            '@import "./child.css";',
            '@namespace svg "urn:svg"; .child {}',
            "css-import-namespace",
        ],
        [
            '@import "./child.css"; @import "https://example.com/remote.css";',
            ".child {}",
            "css-import-order",
        ],
        [
            '@import "./child.css" layer(theme);',
            '@import "https://example.com/remote.css";',
            "css-import-retained",
        ],
        ['.root {} @import "./child.css";', ".child {}", "css-import-position"],
        [
            '@import "./child.css";',
            '.child { mask: url("./unlisted.svg") }',
            "css-import-url-base",
        ],
        [
            '@import "./child.css";',
            '.child { --mask: url("./unlisted.svg") }',
            "css-import-url-base",
        ],
    ];
    for (const [root, child, code] of cases) {
        const { options } = await fixture(t, { "root.css": root, "child.css": child });
        await assert.rejects(
            processStylesheet("root.css", options),
            error => error.code === code,
        );
    }
    const { options } = await fixture(t, {
        "root.css":
            '@import "https://example.com/remote.css"; @import "./child.css" layer;',
        "child.css": ".child {}",
    });
    const result = await processStylesheet("root.css", options);
    assert.ok(result.css.startsWith('@import "https://example.com/remote.css";'));
    assert.ok(result.css.includes("@layer {"));
});

test("imports are UTF-8 only and suffix-bearing imports are preserved", async t => {
    const { directory, options } = await fixture(t, {
        "root.css": '@import "./child.css";',
        "child.css": '@charset "ISO-8859-1"; .child {}',
    });
    await assert.rejects(
        processStylesheet("root.css", options),
        error => error.code === "css-import-encoding",
    );
    await fs.writeFile(path.join(directory, "child.css"), Buffer.from([255, 255]));
    await assert.rejects(
        processStylesheet("root.css", options),
        error => error.code === "css-source-error" && error.importChain.length === 2,
    );
    await fs.writeFile(path.join(directory, "root.css"), '@import "./child.css?v=1";');
    const result = await processStylesheet("root.css", options);
    assert.equal(result.css, '@import "./child.css?v=1";');
    assert.equal(result.warnings[0].code, "asset-url-suffix");
});

test("component conversion forwards explicit import configuration", async t => {
    const { directory, options } = await fixture(t, {
        "root.css": '@import "./child.css";',
        "child.css": ".child { color: red }",
        "card.html": '<f-template name="my-card"><template>Ready</template></f-template>',
        "card.ts": "export class MyCard {}",
    });

    const config = {
        syntax: "fast-v3-ts",
        assets: ["child.css"],
        css: { inlineImports: true },
        components: [
            {
                tagName: "my-card",
                template: "card.html",
                stylesheet: "root.css",
                clientModule: "card.ts",
                className: "MyCard",
                generated: "generated",
            },
        ],
    };
    const filename = path.join(directory, "fast-convert.config.json");
    for (const inlineImports of [true, false, undefined]) {
        config.css = inlineImports === undefined ? undefined : { inlineImports };
        config.overwrite = true;
        await fs.writeFile(filename, JSON.stringify(config));
        const result = spawnSync(
            process.execPath,
            [
                fileURLToPath(new URL("../bin/fast.js", import.meta.url)),
                "convert",
                `--config=${filename}`,
            ],
            { encoding: "utf8" },
        );
        assert.equal(result.status, 0, result.stderr);
        const output = await fs.readFile(
            path.join(options.baseDir, "generated/my-card.styles.ts"),
            "utf8",
        );
        assert.equal(output.includes(".child { color: red }"), inlineImports === true);
        assert.equal(output.includes("@import"), inlineImports !== true);
    }
});

test("converter rejects legacy, malformed, and CLI-only CSS options", async t => {
    const { directory } = await fixture(t, { "root.css": ".root {}" });
    const filename = path.join(directory, "fast-convert.config.json");
    for (const [config, args, message] of [
        [{ inlineImports: false }, [], /use css\.inlineImports/],
        [{ css: null }, [], /css must be an object/],
        [{ css: [] }, [], /css must be an object/],
        [{ css: true }, [], /css must be an object/],
        [{ css: { inlineImports: "true" } }, [], /css\.inlineImports must be a boolean/],
        [{ css: { typo: true } }, [], /Unknown css option "typo"/],
        [
            { css: { inlineImports: true } },
            [],
            /css\.inlineImports requires an explicit assets array/,
        ],
        [{}, ["--inlineImports"], /css\.inlineImports/],
        [{}, ["--css=true"], /Configure css options in a JSON config file/],
    ]) {
        await fs.writeFile(filename, JSON.stringify({ syntax: "fast-v3-ts", ...config }));
        const result = spawnSync(
            process.execPath,
            [
                fileURLToPath(new URL("../bin/fast.js", import.meta.url)),
                "convert",
                `--config=${filename}`,
                ...args,
            ],
            { encoding: "utf8" },
        );
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, message);
    }
});

test("manifest failures precede import policy failures but not CSS parsing errors", async t => {
    const { directory, options } = await fixture(t, {
        "root.css": ".root {} @import 'child.css';",
        "child.css": ".child {}",
    });
    options.assets.push("missing.css");
    await assert.rejects(
        processStylesheet("root.css", options),
        error => error.code === "invalid-asset-source",
    );
    await fs.writeFile(path.join(directory, "root.css"), ".root {");
    await assert.rejects(
        processStylesheet("root.css", options),
        error => error.code === "invalid-css",
    );
});
