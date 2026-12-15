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
