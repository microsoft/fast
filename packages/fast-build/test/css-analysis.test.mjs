import assert from "node:assert/strict";
import { test } from "node:test";
import convert from "../wasm/convert/microsoft_fast_convert.js";

test("CSS analysis crosses WASM with decoded URLs and UTF-16 source ranges", () => {
    const source =
        '/*😀*/\r\n.card { mask: url("./check\\20 mark.svg"); background: image-set("one.png" 1x, url("two.png") 2x type("image/png")); }';
    const result = JSON.parse(convert.analyze_stylesheet(source));
    assert.deepEqual(
        result.references.map(reference => [reference.kind, reference.url]),
        [
            ["url", "./check mark.svg"],
            ["image-set", "one.png"],
            ["image-set", "two.png"],
        ],
    );
    assert.equal(
        source.slice(result.references[0].span.start, result.references[0].span.end),
        'url("./check\\20 mark.svg")',
    );
    assert.equal(result.references[0].line, 2);
    assert.equal(result.references[0].column, 15);
});

test("CSS analysis errors retain structured authored locations at the WASM boundary", () => {
    assert.throws(
        () => convert.analyze_stylesheet("/*😀*/\r\n.card {"),
        error =>
            error instanceof Error &&
            error.code === "invalid-css" &&
            error.line === 2 &&
            error.column === 7 &&
            error.length === 1,
    );
});

test("CSS tokenization preserves escaped constructs without treating dimensions as URLs", () => {
    const source = String.raw`@\69mport "./base.css" l\61yer(base);
        a { fake: 1u\72l("ignored.png"); background: image\2d set("one.png" 1x, u\72l(two\20 words.png) 2x); }`;
    const result = JSON.parse(convert.analyze_stylesheet(source));
    assert.deepEqual(
        result.references.map(reference => [reference.kind, reference.url]),
        [
            ["import", "./base.css"],
            ["image-set", "one.png"],
            ["image-set", "two words.png"],
        ],
    );
    assert.equal(result.imports[0].layer, "base");
    assert.equal(
        source.slice(result.references[2].span.start, result.references[2].span.end),
        String.raw`u\72l(two\20 words.png)`,
    );
});
