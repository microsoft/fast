import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { processStylesheet } from "../css-assets.js";

test("font-face processing preserves local fallbacks, metadata, descriptors, and exact bytes", async t => {
    const directory = await fs.realpath(
        await fs.mkdtemp(path.join(os.tmpdir(), "fast-fonts-")),
    );
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    await fs.mkdir(path.join(directory, "fonts"));
    const formats = new Map([
        ["woff2", "font/woff2"],
        ["woff", "font/woff"],
        ["ttf", "font/ttf"],
        ["otf", "font/otf"],
        ["ttc", "font/collection"],
        ["eot", "application/vnd.ms-fontobject"],
    ]);
    const bytes = Buffer.from([0, 1, 2, 255, 13, 10, 0]);
    for (const extension of formats.keys()) {
        await fs.writeFile(path.join(directory, `fonts/face.${extension}`), bytes);
    }
    const css = `@font-face {
        font-family: "Face";
        src: local("Installed Face"), ${[...formats.keys()]
            .map(extension => `url("./fonts/face.${extension}") format("${extension}")`)
            .join(", ")},
            url("https://example.com/remote.woff2") format("woff2") tech(variations);
        font-style: oblique 0deg 20deg;
        font-weight: 100 900;
        font-display: swap;
        unicode-range: U+0400-04FF;
    }`;
    await fs.writeFile(path.join(directory, "card.css"), css);
    const result = await processStylesheet("card.css", {
        baseDir: directory,
        assets: [...formats.keys()].map(extension => `fonts/face.${extension}`),
    });
    let expected = css;
    for (const [extension, mime] of formats) {
        expected = expected.replace(
            `url("./fonts/face.${extension}")`,
            `url("data:${mime};base64,${bytes.toString("base64")}")`,
        );
    }
    assert.equal(result.css, expected);
    assert.deepEqual(result.warnings, []);
    assert.equal(result.inputFiles.length, formats.size + 1);
});

test("unlisted fonts and suffix-bearing sources keep fallback semantics", async t => {
    const directory = await fs.realpath(
        await fs.mkdtemp(path.join(os.tmpdir(), "fast-fonts-")),
    );
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    await fs.writeFile(path.join(directory, "face.eot"), "font");
    const css =
        '@font-face { font-family: "Face"; src: local("Face"), url("./face.eot?#iefix") format("embedded-opentype"), url("./face.eot?"), url("./unlisted.woff2") format("woff2"); }';
    await fs.writeFile(path.join(directory, "card.css"), css);
    const result = await processStylesheet("card.css", {
        baseDir: directory,
        assets: ["face.eot"],
    });
    assert.equal(result.css, css);
    assert.equal(result.warnings[0].code, "asset-url-suffix");
    assert.ok(result.inputFiles.includes(path.join(directory, "face.eot")));
});
