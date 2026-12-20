// @ts-check

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = __dirname;
const packageDir = path.resolve(fixturesDir, "../../..");
const fastBin = path.join(packageDir, "bin", "fast.js");
const outputRoot = path.join(packageDir, "test", ".fixture-output");
const supportedTemplate = path.join(fixturesDir, "supported.html");
const fixtureConfig = path.join(fixturesDir, "fast-convert.config.json");

beforeEach(() => {
    fs.rmSync(outputRoot, { recursive: true, force: true });
    fs.mkdirSync(outputRoot, { recursive: true });
});

after(() => {
    fs.rmSync(outputRoot, { recursive: true, force: true });
});

function outputDir(name) {
    const dir = path.join(outputRoot, name);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

function runConvert(args, cwd = packageDir) {
    return execFileSync(process.execPath, [fastBin, "convert", ...args], {
        cwd,
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
    });
}

function runConvertWithStderr(args, cwd = packageDir) {
    try {
        const stdout = runConvert(args, cwd);
        return { stdout, stderr: "", exitCode: 0 };
    } catch (e) {
        return {
            stdout: e.stdout || "",
            stderr: e.stderr || "",
            exitCode: e.status,
        };
    }
}

function assertIncludes(output, expected) {
    assert.ok(
        output.includes(expected),
        `Expected output to include:\n${expected}\n\nActual output:\n${output}`,
    );
}

function assertWebuiOutput(output) {
    assertIncludes(output, '<for each="item in items">');
    assertIncludes(output, '<if condition="item.visible">');
    assertIncludes(output, '<for each="child in item.children">');
    assertIncludes(output, 'f-ref="root"');
    assertIncludes(output, 'f-children="children"');
    assertIncludes(output, 'f-slotted="{slottedNodes}"');
    assertIncludes(output, '@click="{handleRoot($e, $c)}"');
    assertIncludes(output, '@click="{handleChild($e, $c, child.id)}"');
    assert.equal(output.includes("<f-repeat"), false);
    assert.equal(output.includes("<f-when"), false);
}

function assertFastV3TsOutput(output) {
    assertIncludes(output, 'import { html } from "@microsoft/fast-element/html.js";');
    assertIncludes(output, 'import { repeat } from "@microsoft/fast-element/repeat.js";');
    assertIncludes(output, 'import { when } from "@microsoft/fast-element/when.js";');
    assertIncludes(output, 'import { ref } from "@microsoft/fast-element/ref.js";');
    assertIncludes(
        output,
        'import { children } from "@microsoft/fast-element/children.js";',
    );
    assertIncludes(
        output,
        'import { slotted } from "@microsoft/fast-element/slotted.js";',
    );
    assertIncludes(output, 'title="${x => x.title}"');
    assertIncludes(output, '?hidden="${x => x.hidden}"');
    assertIncludes(output, ':value="${x => x.value}"');
    assertIncludes(output, 'data-literal="literal \\${ value } \\`tick\\` \\\\ slash"');
    assertIncludes(output, '${ref("root")}');
    assertIncludes(output, '${children("children")}');
    assertIncludes(output, '${slotted("slottedNodes")}');
    assertIncludes(
        output,
        '@click="${(x, c) => x.handleRoot(c.event as DOMEventFor<globalThis.HTMLElementEventMap, "click">, c)}"',
    );
    assertIncludes(output, "${repeat(x => x.items, x => html`");
    assertIncludes(output, "${when(x => x?.visible, html`");
    assertIncludes(output, "${repeat(x => x?.children, x => html`");
    assertIncludes(
        output,
        '@click="${(x, c) => c.parentContext.parent.handleChild(c.event as DOMEventFor<globalThis.HTMLElementEventMap, "click">, c, x?.id)}"',
    );
    assertIncludes(output, "Literal \\${ sequence, \\`backtick\\`, and \\\\ backslash");
    assert.equal(output.includes("<f-repeat"), false);
    assert.equal(output.includes("<f-when"), false);
}

describe("fast convert fixtures", () => {
    it("loads default fixture config and converts webui-prerelease output to a temp location", () => {
        const configOutputDir = outputDir("config");

        runConvert([], fixturesDir);

        const outputPath = path.join(configOutputDir, "supported.html");
        const output = fs.readFileSync(outputPath, "utf8");
        assertWebuiOutput(output);
        assert.equal(
            fs.existsSync(path.join(fixturesDir, "supported.webui.html")),
            false,
        );
        assert.equal(
            fs.existsSync(path.join(fixturesDir, "supported.template.ts")),
            false,
        );
    });

    it("lets CLI args override fixture config values for fast-v3-ts", () => {
        const cliOutputDir = outputDir("cli-precedence");
        const outputPath = path.join(cliOutputDir, "supported.template.ts");

        runConvert([
            `--config=${fixtureConfig}`,
            "--syntax=fast-v3-ts",
            `--templates=${supportedTemplate}`,
            `--output=${path.join(cliOutputDir, "*.template.ts")}`,
        ]);

        assertFastV3TsOutput(fs.readFileSync(outputPath, "utf8"));
        assert.equal(
            fs.existsSync(path.join(outputRoot, "config", "supported.html")),
            false,
        );
    });

    it("converts every file matched by --templates using the real converter WASM", () => {
        const batchDir = outputDir("batch-source");
        const generatedDir = outputDir("batch-generated");
        const source = fs.readFileSync(supportedTemplate, "utf8");
        fs.writeFileSync(path.join(batchDir, "card.html"), source);
        fs.writeFileSync(path.join(batchDir, "header.html"), source);

        const stdout = runConvert([
            "--syntax=fast-v3-ts",
            `--templates=${path.join(batchDir, "*.html")}`,
            `--output=${path.join(generatedDir, "*.template.ts")}`,
        ]);

        assert.ok(stdout.includes("Converted 2 template(s)."));
        assertFastV3TsOutput(
            fs.readFileSync(path.join(generatedDir, "card.template.ts"), "utf8"),
        );
        assertFastV3TsOutput(
            fs.readFileSync(path.join(generatedDir, "header.template.ts"), "utf8"),
        );
    });

    it("validates overwrite before replacing generated fixture output", () => {
        const overwriteOutputDir = outputDir("overwrite");
        const outputPath = path.join(overwriteOutputDir, "supported.html");
        fs.writeFileSync(outputPath, "stale output", "utf8");

        const blocked = runConvertWithStderr([
            "--syntax=webui-prerelease",
            `--templates=${supportedTemplate}`,
            `--output=${outputPath}`,
        ]);

        assert.equal(blocked.exitCode, 1);
        assertIncludes(blocked.stderr, "already exists");
        assert.equal(fs.readFileSync(outputPath, "utf8"), "stale output");

        runConvert([
            "--syntax=webui-prerelease",
            `--templates=${supportedTemplate}`,
            `--output=${outputPath}`,
            "--overwrite",
        ]);

        assertWebuiOutput(fs.readFileSync(outputPath, "utf8"));
    });

    it("validates output extensions for fixture conversion", () => {
        const extensionOutputDir = outputDir("extension");
        const result = runConvertWithStderr([
            "--syntax=fast-v3-ts",
            `--templates=${supportedTemplate}`,
            `--output=${path.join(extensionOutputDir, "wrong.html")}`,
        ]);

        assert.equal(result.exitCode, 1);
        assertIncludes(result.stderr, 'must use the ".ts" extension');
    });

    it("creates a missing output parent directory for fixture conversion", () => {
        const nestedOutput = path.join(
            outputRoot,
            "missing-parent",
            "nested",
            "supported.html",
        );
        runConvert([
            "--syntax=webui-prerelease",
            `--templates=${supportedTemplate}`,
            `--output=${nestedOutput}`,
        ]);

        assertWebuiOutput(fs.readFileSync(nestedOutput, "utf8"));
    });

    for (const { name, outputExtension, expectedMessage } of [
        {
            name: "invalid-repeat",
            outputExtension: ".html",
            expectedMessage: "invalid repeat expression",
        },
        {
            name: "unsupported-f-attribute",
            outputExtension: ".ts",
            expectedMessage: "unsupported f-* attribute",
        },
        {
            name: "missing-inner-template",
            outputExtension: ".html",
            expectedMessage: "inner '<template>' element",
        },
        {
            name: "directive-casing",
            outputExtension: ".ts",
            expectedMessage: "must use lowercase 'f-when'",
        },
    ]) {
        it(`surfaces converter validation errors for ${name} using fixture config`, () => {
            const fixtureDir = path.join(fixturesDir, "validation", name);
            const validationOutputDir = outputDir("validation");
            const result = runConvertWithStderr([], fixtureDir);

            assert.equal(result.exitCode, 1);
            assertIncludes(result.stderr, expectedMessage);
            assert.equal(
                fs.existsSync(
                    path.join(validationOutputDir, `${name}${outputExtension}`),
                ),
                false,
            );
        });
    }
});
