import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
    resolveComponentSources,
    validateComponentSources,
} from "../component-sources.js";
import { loadNativeHost } from "../native-host.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function fixture(t) {
    const directory = fs.realpathSync(
        fs.mkdtempSync(path.join(__dirname, ".components-")),
    );
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const component = {
        tagName: "my-card",
        template: "./src/card.html",
        stylesheet: "./src/card.css",
        clientModule: "./src/card.ts",
        className: "MyCard",
        generated: "./src/generated/",
    };
    fs.writeFileSync(path.join(directory, "package.json"), '{"type":"module"}');
    fs.mkdirSync(path.join(directory, "src"));
    fs.writeFileSync(
        path.join(directory, component.template),
        '<f-template name="my-card"><template><h2>{{title}}</h2></template></f-template>',
    );
    fs.writeFileSync(
        path.join(directory, component.stylesheet),
        ":host { display: block; }",
    );
    fs.writeFileSync(
        path.join(directory, component.clientModule),
        'throw new Error("Client modules must not be evaluated"); export class MyCard { title = ""; }',
    );
    fs.writeFileSync(path.join(directory, "index.html"), "<my-card></my-card>");
    fs.writeFileSync(path.join(directory, "state.json"), '{"title":"Hello"}');
    return { directory, component };
}

function cli(directory, command, config, args = []) {
    const filename = path.join(directory, `fast-${command}.config.json`);
    fs.writeFileSync(filename, JSON.stringify(config));
    return spawnSync(
        process.execPath,
        [
            path.resolve(__dirname, "../bin/fast.js"),
            command,
            `--config=${filename}`,
            ...args,
        ],
        { cwd: __dirname, env: process.env, encoding: "utf8" },
    );
}

test("validation is operation-specific and preserves harness tag/output identities", () => {
    for (const tagName of ["my-card", "a-", "a--b", "a_.-b"]) {
        validateComponentSources([{ tagName, template: "card.html" }], "ssr");
    }
    assert.throws(() => validateComponentSources({}, "ssr"), /must be an array/);
    assert.throws(
        () =>
            validateComponentSources(
                [{ tagName: "my-card", template: "card.html" }],
                "typescript",
            ),
        /also requires clientModule/,
    );
    assert.throws(
        () =>
            validateComponentSources(
                [{ tagName: "../my-card", template: "card.html" }],
                "ssr",
            ),
        /custom-element tagName/,
    );
    assert.throws(
        () =>
            validateComponentSources(
                [{ tagName: "my-card", template: "card.html", root: "src" }],
                "ssr",
            ),
        /exact source paths/,
    );
});

test("client modules must be .ts files in every operation", () => {
    for (const operation of ["ssr", "typescript", "html"]) {
        const component = {
            tagName: "my-card",
            template: "card.html",
            clientModule: "card.ts",
            className: "MyCard",
            generated: "generated",
        };
        validateComponentSources([component], operation);
        for (const extension of ["tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"]) {
            assert.throws(
                () =>
                    validateComponentSources(
                        [{ ...component, clientModule: `card.${extension}` }],
                        operation,
                    ),
                /clientModule must be a \.ts path/,
            );
        }
    }
});

test("resolution uses the config base, derives emitted imports, and never creates outputs", async t => {
    const { directory, component } = fixture(t);
    const resolved = await resolveComponentSources([component], {
        baseDir: directory,
        operation: "typescript",
    });
    assert.equal(resolved.components[0].typeSourceImport, "../card.js");
    assert.equal(
        resolved.components[0].templateOutput,
        path.join(directory, "src/generated/my-card.template.ts"),
    );
    assert.equal(
        resolved.components[0].stylesheetOutput,
        path.join(directory, "src/generated/my-card.styles.ts"),
    );
    assert.ok(resolved.inputFiles.includes(path.join(directory, "src/card.html")));
    assert.equal(fs.existsSync(path.join(directory, component.generated)), false);
    await assert.rejects(
        resolveComponentSources([component], { operation: "typescript", baseDir: "." }),
        /absolute baseDir/,
    );
    await assert.rejects(
        resolveComponentSources([{ ...component, template: "missing.html" }], {
            baseDir: directory,
            operation: "typescript",
        }),
        /my-card.*template.*missing.html/,
    );
});

test("canonical aliases share directories but reject collisions, nesting, and authored inputs", async t => {
    const { directory, component } = fixture(t);
    const output = path.join(directory, "src/generated");
    fs.symlinkSync(output, path.join(directory, "alias"), "junction");
    const options = { baseDir: directory, operation: "typescript" };
    const aliased = { ...component, generated: "./alias" };
    const resolved = await resolveComponentSources(
        [component, { ...aliased, tagName: "other-card" }],
        options,
    );
    assert.equal(resolved.components[0].generated, resolved.components[1].generated);
    if (process.platform !== "win32") {
        fs.mkdirSync(path.join(directory, "elsewhere/deep"), { recursive: true });
        fs.symlinkSync("elsewhere/deep", path.join(directory, "prefix"), "dir");
        fs.symlinkSync("prefix/../planned", path.join(directory, "dot-alias"), "dir");
        const expected = path.join(directory, "elsewhere/planned");
        const throughPrefix = [{ ...component, generated: "dot-alias" }];
        assert.equal(
            (await resolveComponentSources(throughPrefix, options)).components[0]
                .generated,
            expected,
        );
        fs.mkdirSync(expected);
        assert.equal(
            (await resolveComponentSources(throughPrefix, options)).components[0]
                .generated,
            expected,
        );
    }
    await assert.rejects(
        resolveComponentSources([component, aliased], options),
        /same output/,
    );
    await assert.rejects(
        resolveComponentSources(
            [
                component,
                {
                    ...component,
                    tagName: "other-card",
                    generated: "src/generated/nested",
                },
            ],
            options,
        ),
        /must not overlap/,
    );
    await assert.rejects(
        resolveComponentSources([{ ...component, generated: "src" }], options),
        /must not contain component inputs/,
    );
    await assert.rejects(
        resolveComponentSources(
            [{ ...component, generated: "src/card.html/generated" }],
            options,
        ),
        /not a directory/,
    );
});

test("component conversion generates real typed HTML/CSS modules and ignores unlisted files", t => {
    const { directory, component } = fixture(t);
    fs.writeFileSync(path.join(directory, "src/unlisted.html"), "invalid unlisted input");
    const result = cli(directory, "convert", {
        syntax: "fast-v3-ts",
        components: [component],
    });
    assert.equal(result.status, 0, result.stderr);
    const generated = path.join(directory, component.generated);
    const html = fs.readFileSync(path.join(generated, "my-card.template.ts"), "utf8");
    const css = fs.readFileSync(path.join(generated, "my-card.styles.ts"), "utf8");
    assert.match(html, /import type \{ MyCard \} from ["']\.\.\/card.js["']/);
    assert.match(html, /html<MyCard>/);
    assert.match(html, /ElementViewTemplate<MyCard>/);
    assert.doesNotMatch(html, /display: block|data-fast-ssr-style|<style/);
    assert.match(css, /ElementStyles/);
    assert.match(css, /display: block/);
    assert.deepEqual(fs.readdirSync(generated).sort(), [
        "my-card.styles.ts",
        "my-card.template.ts",
    ]);
    const refused = cli(directory, "convert", {
        syntax: "fast-v3-ts",
        components: [component],
    });
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /Use --overwrite/);
    const consumer = path.join(directory, "consumer.ts");
    fs.writeFileSync(
        consumer,
        `import { resolveComponentSources, type ComponentSource } from "@microsoft/fast-build/component-sources.js";
        const components: ComponentSource[] = ${JSON.stringify([component])};
        const resolved = await resolveComponentSources(components, {
            baseDir: ${JSON.stringify(directory)}, operation: "typescript",
        });
        const templatePath: string = resolved.components[0].template;`,
    );
    const diagnostics = () =>
        ts.getPreEmitDiagnostics(
            ts.createProgram({
                rootNames: [
                    consumer,
                    path.join(generated, "my-card.template.ts"),
                    path.join(generated, "my-card.styles.ts"),
                ],
                options: {
                    target: ts.ScriptTarget.ES2022,
                    module: ts.ModuleKind.NodeNext,
                    moduleResolution: ts.ModuleResolutionKind.NodeNext,
                    strict: true,
                    noEmit: true,
                    skipLibCheck: true,
                },
            }),
        );
    assert.deepEqual(
        diagnostics().map(diagnostic =>
            ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
        ),
        [],
    );
    fs.writeFileSync(
        path.join(directory, component.clientModule),
        'export class MyCard { renamed = ""; }',
    );
    assert.ok(
        diagnostics().some(diagnostic =>
            ts
                .flattenDiagnosticMessageText(diagnostic.messageText, "\n")
                .includes("Property 'title' does not exist"),
        ),
    );
});

test("conversion failures preflight the complete batch before replacing generated files", t => {
    const { directory, component } = fixture(t);
    const other = { ...component, tagName: "other-card", template: "src/other.html" };
    fs.writeFileSync(
        path.join(directory, other.template),
        '<f-template name="other-card"><template><p>{{title}}</p></template></f-template>',
    );
    const config = {
        syntax: "fast-v3-ts",
        components: [component, other],
        overwrite: true,
    };
    assert.equal(cli(directory, "convert", config).status, 0);
    const first = path.join(directory, "src/generated/my-card.template.ts");
    const original = fs.readFileSync(first, "utf8");
    fs.writeFileSync(
        path.join(directory, component.template),
        '<f-template name="my-card"><template>Changed {{title}}</template></f-template>',
    );
    fs.writeFileSync(
        path.join(directory, other.template),
        '<f-template name="wrong-card"><template>Bad</template></f-template>',
    );
    const result = cli(directory, "convert", config);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /other-card.*must contain exactly one/);
    assert.equal(fs.readFileSync(first, "utf8"), original);
});

test("build and native registry conversion reuse the manifest without generating or executing client code", t => {
    const { directory, component } = fixture(t);
    fs.writeFileSync(
        path.join(directory, component.template),
        '<f-template name="my-card"><template><style nonce="authored">h2 { color: red; }</style><h2>{{title}}</h2></template></f-template>',
    );
    const config = {
        components: [component],
        entry: "index.html",
        state: "state.json",
        output: "rendered/page.html",
        "server-artifact": "cache/page.json",
    };
    const built = cli(directory, "build", config);
    assert.equal(built.status, 0, built.stderr);
    assert.match(
        fs.readFileSync(path.join(directory, config.output), "utf8"),
        /shadowrootmode="open".*Hello/s,
    );
    const output = () => fs.readFileSync(path.join(directory, config.output), "utf8");
    const styleIdentity = html =>
        html.match(/data-fast-ssr-style="([a-zA-Z0-9_-]+)"/)?.[1];
    assert.match(
        output(),
        /<style data-fast-ssr-style="[^"]+">:host \{ display: block; \}<\/style>/,
    );
    assert.match(output(), /<style nonce="authored">h2 \{ color: red; \}<\/style>/);
    const originalIdentity = styleIdentity(output());
    assert.ok(originalIdentity);
    assert.equal(fs.existsSync(path.join(directory, component.generated)), false);
    const artifact = path.join(directory, config["server-artifact"]);
    const modified = fs.statSync(artifact).mtimeMs;
    fs.writeFileSync(path.join(directory, "state.json"), '{"title":"Updated"}');
    assert.equal(cli(directory, "build", config).status, 0);
    assert.equal(fs.statSync(artifact).mtimeMs, modified);
    assert.equal(styleIdentity(output()), originalIdentity);
    assert.match(fs.readFileSync(path.join(directory, config.output), "utf8"), /Updated/);
    const previousArtifact = fs.readFileSync(artifact);
    fs.writeFileSync(
        path.join(directory, component.stylesheet),
        ":host { display: grid; }",
    );
    const changed = cli(directory, "build", config);
    assert.equal(changed.status, 0, changed.stderr);
    assert.notDeepEqual(fs.readFileSync(artifact), previousArtifact);
    assert.match(output(), /display: grid/);
    assert.notEqual(styleIdentity(output()), originalIdentity);
    const changedIdentity = styleIdentity(output());
    const uncached = cli(directory, "build", { ...config, "server-artifact": undefined });
    assert.equal(uncached.status, 0, uncached.stderr);
    assert.equal(styleIdentity(output()), changedIdentity);
    const registry = cli(directory, "convert", {
        syntax: "server-native",
        components: [component],
        output: "cache/registry.json",
    });
    assert.equal(registry.status, 0, registry.stderr);
    assert.equal(
        JSON.parse(fs.readFileSync(path.join(directory, "cache/registry.json"), "utf8"))
            .inputs.entry,
        "",
    );
    const Program = loadNativeHost(process.env.FAST_NATIVE_ADDON);
    const program = new Program(
        fs.readFileSync(path.join(directory, "cache/registry.json")),
    );
    const rendered = program
        .renderHostJson("my-card", Buffer.from('{"title":"Registry"}'), {
            style: { nonce: 'request"&' },
        })
        .toString();
    assert.equal(styleIdentity(rendered), styleIdentity(output()));
    assert.match(rendered, /display: grid/);
    assert.match(rendered, /nonce="request&quot;&amp;"/);
    assert.match(rendered, /<style nonce="authored">h2 \{ color: red; \}<\/style>/);
    assert.match(rendered, /Registry/);
    const protectedInput = cli(directory, "build", {
        ...config,
        output: component.template,
    });
    assert.notEqual(protectedInput.status, 0);
    assert.match(protectedInput.stderr, /must not replace authored component inputs/);
});

test("unsafe configured CSS fails both server paths before replacing outputs", t => {
    const { directory, component } = fixture(t);
    const other = {
        tagName: "other-card",
        template: "src/other.html",
        stylesheet: "src/other.css",
    };
    fs.writeFileSync(
        path.join(directory, other.template),
        '<f-template name="other-card"><template>Other</template></f-template>',
    );
    fs.copyFileSync(
        path.join(directory, component.stylesheet),
        path.join(directory, other.stylesheet),
    );
    const build = {
        components: [component, other],
        entry: "index.html",
        output: "output.html",
        "server-artifact": "cache/page.json",
    };
    const convert = {
        syntax: "server-native",
        components: [component, other],
        output: "cache/registry.json",
        overwrite: true,
    };
    const operations = [
        ["build", build],
        ["convert", convert],
    ];
    for (const [command, config] of operations) {
        const result = cli(directory, command, config);
        assert.equal(result.status, 0, result.stderr);
    }
    const outputs = ["output.html", "cache/page.json", "cache/registry.json"].map(
        filename => [
            path.join(directory, filename),
            fs.readFileSync(path.join(directory, filename)),
        ],
    );
    fs.writeFileSync(
        path.join(directory, other.stylesheet),
        ':host { content: "</StYlE>"; }',
    );
    fs.writeFileSync(
        path.join(directory, component.stylesheet),
        ":host { display: grid; }",
    );
    for (const [command, config] of operations) {
        const result = cli(directory, command, config);
        assert.notEqual(result.status, 0);
        assert.ok(result.stderr.includes(path.join(directory, other.stylesheet)));
        assert.match(result.stderr, /style/i);
        for (const [filename, content] of outputs) {
            assert.deepEqual(fs.readFileSync(filename), content);
        }
    }
});

test("HTML targets use target-owned suffixes and SSR accepts minimal records", t => {
    const { directory, component } = fixture(t);
    const converted = cli(directory, "convert", {
        syntax: "webui-prerelease",
        components: [
            {
                tagName: component.tagName,
                template: component.template,
                generated: "generated",
            },
        ],
    });
    assert.equal(converted.status, 0, converted.stderr);
    assert.ok(fs.existsSync(path.join(directory, "generated/my-card.webui.html")));
    const built = cli(directory, "build", {
        components: [{ tagName: component.tagName, template: component.template }],
        entry: "index.html",
        output: "output.html",
        state: "state.json",
    });
    assert.equal(built.status, 0, built.stderr);
    assert.doesNotMatch(
        fs.readFileSync(path.join(directory, "output.html"), "utf8"),
        /<style|data-fast-ssr-style/,
    );
    const registry = cli(directory, "convert", {
        components: [{ tagName: component.tagName, template: component.template }],
        syntax: "server-native",
        output: "registry.json",
    });
    assert.equal(registry.status, 0, registry.stderr);
    const Program = loadNativeHost(process.env.FAST_NATIVE_ADDON);
    const program = new Program(fs.readFileSync(path.join(directory, "registry.json")));
    assert.doesNotMatch(
        program.renderHostJson("my-card", Buffer.from("{}")).toString(),
        /<style|data-fast-ssr-style/,
    );
});

test("legacy selectors remain executable but deprecated, and cannot mix with components", t => {
    const { directory, component } = fixture(t);
    const legacy = cli(directory, "convert", {
        syntax: "fast-v3-ts",
        templates: component.template,
    });
    assert.equal(legacy.status, 0, legacy.stderr);
    assert.match(legacy.stderr, /Deprecated: templates/);
    const mixed = cli(directory, "convert", {
        syntax: "fast-v3-ts",
        components: [component],
        templates: component.template,
    });
    assert.notEqual(mixed.status, 0);
    assert.match(mixed.stderr, /Do not combine components/);
    const invalid = cli(directory, "build", { components: component });
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /must be an array/);
});
