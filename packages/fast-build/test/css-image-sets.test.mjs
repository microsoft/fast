import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { chromium } from "@playwright/test";
import { processStylesheet } from "../css-assets.js";

test("image-set strings and URL candidates retain hints, ordering, and browser choice", async t => {
    const directory = await fs.realpath(
        await fs.mkdtemp(path.join(os.tmpdir(), "fast-image-set-")),
    );
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    await fs.writeFile(
        path.join(directory, "one.svg"),
        '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
    );
    await fs.writeFile(
        path.join(directory, "two.svg"),
        '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>',
    );
    const css = `a {
        background-image: image-set("./one.svg" 1x type("image/svg+xml"), url("./two.svg") type("image/svg+xml") 2x);
        mask-image: -webkit-image-set(url("./one.svg") 1x, "./two.svg" 2x);
    }`;
    await fs.writeFile(path.join(directory, "card.css"), css);
    const result = await processStylesheet("card.css", {
        baseDir: directory,
        assets: ["one.svg", "two.svg"],
    });
    const one = `data:image/svg+xml;base64,${(await fs.readFile(path.join(directory, "one.svg"))).toString("base64")}`;
    const two = `data:image/svg+xml;base64,${(await fs.readFile(path.join(directory, "two.svg"))).toString("base64")}`;
    assert.equal(
        result.css,
        css.replaceAll('"./one.svg"', `"${one}"`).replaceAll('"./two.svg"', `"${two}"`),
    );
    assert.deepEqual(result.warnings, []);
    assert.equal(result.inputFiles.length, 3);
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.setContent(`<style>${result.css}</style><a>image</a>`);
    const computed = await page
        .locator("a")
        .evaluate(element => getComputedStyle(element).backgroundImage);
    assert.ok(computed.includes(one));
    assert.ok(computed.includes(two));
    assert.ok(computed.includes("2dppx"));
});

test("unlisted, remote, gradient, and type strings are never mistaken for image-set files", async t => {
    const directory = await fs.realpath(
        await fs.mkdtemp(path.join(os.tmpdir(), "fast-image-set-")),
    );
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    await fs.writeFile(path.join(directory, "unused.svg"), "<svg/>");
    const css = `a {
        background: image-set("./unlisted.svg" 1x, "https://example.com/image.svg" 2x,
            linear-gradient(red, blue) 3x, url("data:image/png;base64,AA==") 4x type("image/png"));
    }`;
    await fs.writeFile(path.join(directory, "card.css"), css);
    const result = await processStylesheet("card.css", {
        baseDir: directory,
        assets: ["unused.svg"],
    });
    assert.equal(result.css, css);
    assert.deepEqual(result.inputFiles, [path.join(directory, "card.css")]);
    assert.deepEqual(result.warnings, []);
});
