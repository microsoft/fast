import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import typescript from "typescript";
import { processStylesheet } from "../css-assets.js";
import convert from "../wasm/convert/microsoft_fast_convert.js";
import build from "./render-server.cjs";

const cli = fileURLToPath(new URL("../bin/fast.js", import.meta.url));
const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><!-- ` ${literal} </style> # % --><text>图 &amp; text</text></svg>';

async function fixture(t, css) {
    const directory = await fs.realpath(
        await fs.mkdtemp(path.join(os.tmpdir(), "fast-css-assets-")),
    );
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    await fs.mkdir(path.join(directory, "styles"));
    await fs.mkdir(path.join(directory, "assets"));
    await fs.writeFile(path.join(directory, "styles/card.css"), css);
    await fs.writeFile(path.join(directory, "assets/icon mark.svg"), svg);
    await fs.writeFile(
        path.join(directory, "assets/pixel.png"),
        Buffer.from([0, 1, 2, 255]),
    );
    await fs.writeFile(
        path.join(directory, "assets/grab.cur"),
        Buffer.from([0, 0, 2, 0]),
    );
    await fs.writeFile(path.join(directory, "assets/unused.svg"), "<svg/>");
    const assets = [
        "./assets/icon mark.svg",
        "./assets/pixel.png",
        "./assets/grab.cur",
        "./assets/unused.svg",
    ];
    return { directory, options: { baseDir: directory, assets } };
}

test("listed images and cursors are byte-preserving across properties and nested functions", async t => {
    const css = `/*😀*/\n.icon {
        mask: url("../assets/icon\\20 mark.svg");
        background: cross-fade(url(../assets/pixel.png), linear-gradient(red, blue));
        cursor: url("../assets/grab.cur") 8 8, grab;
        content: "url(../assets/unused.svg)";
    }`;
    const { directory, options } = await fixture(t, css);
    const result = await processStylesheet("./styles/card.css", options);
    const references = JSON.parse(convert.analyze_stylesheet(result.css)).references;
    assert.deepEqual(
        references.map(reference => reference.url.split(",")[0]),
        [
            "data:image/svg+xml;base64",
            "data:image/png;base64",
            "data:image/x-icon;base64",
        ],
    );
    assert.equal(
        Buffer.from(references[0].url.split(",")[1], "base64").toString("utf8"),
        svg,
    );
    assert.deepEqual(
        Buffer.from(references[1].url.split(",")[1], "base64"),
        Buffer.from([0, 1, 2, 255]),
    );
    assert.ok(result.css.includes('") 8 8, grab;'));
    assert.ok(result.css.includes('content: "url(../assets/unused.svg)"'));
    assert.ok(result.inputFiles.includes(path.join(directory, "assets/icon mark.svg")));
    assert.ok(!result.inputFiles.includes(path.join(directory, "assets/unused.svg")));
    assert.deepEqual(result.warnings, []);
});

test("unlisted, remote, data, fragment, and root URLs retain authored behavior", async t => {
    const css = `@namespace url("https://example.com");
    a {
        --mask: url("../assets/icon%20mark.svg");
        a: url("../unlisted.svg");
        b: url("https://example.com/icon.svg");
        c: url("//example.com/icon.svg");
        d: url("data:image/svg+xml,%3Csvg/%3E");
        e: url(#local);
        f: url("/assets/icon.svg");
        g: url("../assets/icon%20mark.svg#blur");
        h: url("../assets/pixel.png?v=1");
    }`;
    const { directory, options } = await fixture(t, css);
    const result = await processStylesheet("styles/card.css", options);
    assert.equal(result.css, css);
    assert.deepEqual(
        result.warnings.map(warning => warning.code),
        ["custom-property-url", "asset-url-suffix", "asset-url-suffix"],
    );
    const disabled = await processStylesheet("styles/card.css", { baseDir: directory });
    assert.equal(disabled.css, css);
    assert.deepEqual(disabled.warnings, []);
});

test("asset aliases match canonical files and unsupported formats are explicit", async t => {
    const css =
        'a { mask: url("../alias/icon%20mark.svg"); background: url("../assets/unknown.xyz") }';
    const { directory, options } = await fixture(t, css);
    await fs.symlink(
        path.join(directory, "assets"),
        path.join(directory, "alias"),
        "junction",
    );
    await fs.writeFile(path.join(directory, "assets/unknown.xyz"), "unsupported");
    options.assets.push("./assets/unknown.xyz");
    const result = await processStylesheet("styles/card.css", options);
    assert.ok(result.css.includes("data:image/svg+xml;base64,"));
    assert.ok(result.css.includes('url("../assets/unknown.xyz")'));
    assert.ok(result.inputFiles.includes(path.join(directory, "alias/icon mark.svg")));
    assert.equal(result.warnings[0].code, "unsupported-asset-type");
});

test("missing and unreadable declared assets identify the stylesheet and authored URL", async t => {
    const css = '/*😀*/\r\na { mask: url("../assets/missing.svg"); }';
    const { directory, options } = await fixture(t, css);
    options.assets = ["./assets/missing.svg"];
    await assert.rejects(
        processStylesheet("styles/card.css", options),
        error =>
            error.code === "invalid-asset-source" &&
            error.filename === path.join(directory, "styles/card.css") &&
            error.line === 2 &&
            error.column === 11 &&
            error.url === "../assets/missing.svg",
    );
    await fs.writeFile(path.join(directory, "assets/missing.svg"), svg);
    const readFile = fs.readFile;
    t.mock.method(fs, "readFile", async (filename, ...args) => {
        if (filename === path.join(directory, "assets/missing.svg")) {
            throw Object.assign(new Error("Permission denied"), { code: "EACCES" });
        }
        return readFile(filename, ...args);
    });
    await assert.rejects(
        processStylesheet("styles/card.css", options),
        error =>
            error.code === "asset-read-error" &&
            error.url === "../assets/missing.svg" &&
            error.message.includes("card.css:2:11"),
    );
});

test("the same processed CSS survives client conversion and native SSR composition", async t => {
    const { options } = await fixture(
        t,
        'a { mask-image: url("../assets/icon%20mark.svg") }',
    );
    const processed = await processStylesheet("styles/card.css", options);
    const module = convert.convert_stylesheet(processed.css, "fast-v3-ts", "styles");
    const js = typescript.transpileModule(module.replace(/^import .*;\n/gm, ""), {
        compilerOptions: { module: typescript.ModuleKind.CommonJS },
    }).outputText;
    const exports = {};
    new Function("exports", "css", js)(exports, strings => strings.join(""));
    assert.equal(exports.styles, processed.css);
    const composed = build.compose_f_template_styles_with_options(
        '<f-template name="my-card"><template><a>Ready</a></template></f-template>',
        { kind: "inline", css: processed.css },
    );
    try {
        const definitions = JSON.parse(build.parse_f_templates(composed.html));
        const output = build.render_entry_with_templates(
            "<my-card></my-card>",
            JSON.stringify({ "my-card": definitions[0] }),
            "{}",
        );
        assert.ok(output.includes(`<style>${exports.styles}</style>`));
    } finally {
        composed.free();
    }
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    const uri = JSON.parse(convert.analyze_stylesheet(processed.css)).references[0].url;
    assert.deepEqual(
        await page.evaluate(async uri => {
            const image = new Image();
            image.src = uri;
            await image.decode();
            return [image.naturalWidth, image.naturalHeight];
        }, uri),
        [16, 16],
    );
});

test("conversion config uses its own base and preserves generated output on asset failures", async t => {
    const { directory, options } = await fixture(
        t,
        'a { mask: url("../assets/icon%20mark.svg") }',
    );
    await fs.writeFile(
        path.join(directory, "card.html"),
        '<f-template name="my-card"><template>Ready</template></f-template>',
    );
    await fs.writeFile(path.join(directory, "card.ts"), "export class MyCard {}");
    const config = {
        syntax: "fast-v3-ts",
        overwrite: true,
        assets: options.assets,
        components: [
            {
                tagName: "my-card",
                template: "./card.html",
                stylesheet: "./styles/card.css",
                clientModule: "./card.ts",
                className: "MyCard",
                generated: "./generated",
            },
        ],
    };
    const filename = path.join(directory, "fast-convert.config.json");
    await fs.writeFile(filename, JSON.stringify(config));
    const run = () =>
        spawnSync(process.execPath, [cli, "convert", `--config=${filename}`], {
            cwd: path.dirname(directory),
            encoding: "utf8",
        });
    const first = run();
    assert.equal(first.status, 0, first.stderr);
    const output = path.join(directory, "generated/my-card.styles.ts");
    const original = await fs.readFile(output, "utf8");
    assert.ok(original.includes("data:image/svg+xml;base64,"));
    config.assets.push("./assets/missing.svg");
    await fs.writeFile(filename, JSON.stringify(config));
    const failed = run();
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /missing\.svg/);
    assert.equal(await fs.readFile(output, "utf8"), original);
    config.assets = [];
    await fs.writeFile(filename, JSON.stringify(config));
    const disabled = run();
    assert.equal(disabled.status, 0, disabled.stderr);
    assert.ok((await fs.readFile(output, "utf8")).includes("../assets/icon%20mark.svg"));
});

test("manifest validation and output-tree protection happen even for unused assets", async t => {
    const { directory, options } = await fixture(t, "a {}");
    await assert.rejects(
        processStylesheet("styles/card.css", {
            ...options,
            generatedDirectories: [path.join(directory, "assets")],
        }),
        /generated/i,
    );
    await assert.rejects(
        processStylesheet("styles/card.css", {
            ...options,
            assets: ["./assets/not-present.svg"],
        }),
        /not-present\.svg/,
    );
    await assert.rejects(
        processStylesheet("styles/card.css", {
            ...options,
            assets: ["./assets"],
        }),
        /regular file/i,
    );
    const filename = path.join(directory, "bad-config.json");
    for (const assets of ["./assets/unused.svg", [false], null]) {
        await fs.writeFile(filename, JSON.stringify({ syntax: "fast-v3-ts", assets }));
        const result = spawnSync(
            process.execPath,
            [cli, "convert", `--config=${filename}`],
            { encoding: "utf8" },
        );
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /assets/);
    }
});

test("repeat processing reads fresh asset contents without reading unused declarations", async t => {
    const { directory, options } = await fixture(
        t,
        'a { mask: url("../assets/icon%20mark.svg") }',
    );
    const readFile = fs.readFile;
    const reads = [];
    t.mock.method(fs, "readFile", async (filename, ...args) => {
        reads.push(filename);
        return readFile(filename, ...args);
    });
    const before = await processStylesheet("styles/card.css", options);
    await fs.writeFile(path.join(directory, "assets/icon mark.svg"), "<svg/>");
    const after = await processStylesheet("styles/card.css", options);
    assert.notEqual(before.css, after.css);
    assert.ok(
        reads.every(
            filename =>
                filename === path.join(directory, "styles/card.css") ||
                filename === path.join(directory, "assets/icon mark.svg"),
        ),
    );
});
