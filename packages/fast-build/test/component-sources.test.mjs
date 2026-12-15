import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
    prepareComponentTemplate,
    resolveAssetSources,
    resolveComponentSources,
    validateComponentSources,
} from "../component-sources.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test("asset manifests use the explicit config base and retain canonical aliases", async t => {
    const { directory } = fixture(t);
    const asset = path.join(directory, "src/check.svg");
    fs.writeFileSync(asset, "<svg/>");
    fs.symlinkSync(
        path.join(directory, "src"),
        path.join(directory, "asset-alias"),
        "junction",
    );
    const resolved = await resolveAssetSources(
        ["./src/check.svg", "./asset-alias/check.svg", asset],
        { baseDir: directory },
    );
    assert.deepEqual(resolved.assets, [asset]);
    assert.deepEqual(
        new Set(resolved.inputFiles),
        new Set([asset, path.join(directory, "asset-alias/check.svg")]),
    );
    assert.deepEqual(await resolveAssetSources([], { baseDir: directory }), {
        assets: [],
        inputFiles: [],
    });
});

test("asset manifests reject invalid paths, directories, and output aliases", async t => {
    const { directory } = fixture(t);
    for (const assets of [{}, [""], [null], ["./src/card.css", 1]]) {
        await assert.rejects(
            resolveAssetSources(assets, { baseDir: directory }),
            /assets must be/,
        );
    }
    await assert.rejects(resolveAssetSources([], { baseDir: "." }), /absolute baseDir/);
    await assert.rejects(
        resolveAssetSources(["./missing.svg"], { baseDir: directory }),
        /Asset "\.\/missing\.svg".*missing\.svg/,
    );
    await assert.rejects(
        resolveAssetSources(["./src"], { baseDir: directory }),
        /Expected a regular file/,
    );
    fs.symlinkSync(
        path.join(directory, "src"),
        path.join(directory, "asset-alias"),
        "junction",
    );
    await assert.rejects(
        resolveAssetSources(["./asset-alias/card.css"], {
            baseDir: directory,
            generatedDirectories: [path.join(directory, "src")],
        }),
        /generated directory must not contain asset inputs/,
    );
    const generated = path.join(directory, "planned/generated");
    await resolveAssetSources(["./src/card.css"], {
        baseDir: directory,
        generatedDirectories: [generated],
    });
    assert.equal(fs.existsSync(generated), false);
});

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

function packageFixture(
    t,
    html = '<f-template name="library-action"><template>{{styles}}<p>{{title}}</p><library-icon></library-icon></template></f-template>',
) {
    const app = fixture(t);
    const packageRoot = path.join(
        app.directory,
        "node_modules/@template-fixture/library",
    );
    fs.mkdirSync(packageRoot, { recursive: true });
    const filename = path.join(packageRoot, "publisher.html");
    fs.writeFileSync(filename, html);
    fs.writeFileSync(path.join(packageRoot, "private.html"), html);
    fs.writeFileSync(
        path.join(packageRoot, "must-not-run.js"),
        'throw new Error("Dependency modules must not execute");',
    );
    fs.writeFileSync(
        path.join(packageRoot, "package.json"),
        JSON.stringify({
            name: "@template-fixture/library",
            exports: {
                ".": "./must-not-run.js",
                "./action/template.html": {
                    import: "./not-the-require-condition.html",
                    require: "./publisher.html",
                    default: "./not-the-default-condition.html",
                },
                "./action/template": "./publisher.html",
                "./missing.html": "./missing.html",
            },
        }),
    );
    return {
        ...app,
        filename,
        packageRoot,
        component: {
            ...app.component,
            template: "@template-fixture/library/action/template.html",
            sourceTagName: "library-action",
        },
    };
}

test("package templates resolve public require exports from the consuming configuration", async t => {
    const { directory, component, filename, packageRoot } = packageFixture(t);
    const result = await resolveComponentSources([component], {
        baseDir: directory,
        operation: "typescript",
    });
    assert.equal(result.components[0].template, filename);
    assert.equal(result.components[0].templateSpecifier, component.template);
    assert.ok(result.inputFiles.includes(filename));
    assert.ok(result.inputFiles.includes(path.join(packageRoot, "package.json")));
    const alias = await resolveComponentSources(
        [
            {
                ...component,
                template: "@template-fixture/library/action/template",
            },
        ],
        { baseDir: directory, operation: "ssr" },
    );
    assert.equal(alias.components[0].template, filename);
    assert.match(prepareComponentTemplate(alias.components[0]).source, /name="my-card"/);
    await assert.rejects(
        resolveComponentSources(
            [
                {
                    ...component,
                    template: "src/card.ts",
                },
            ],
            { baseDir: directory, operation: "ssr" },
        ),
        /Filesystem templates must use a \.html path/,
    );
    assert.equal(fs.existsSync(path.join(directory, component.generated)), false);
    for (const [template, code] of [
        ["@template-fixture/library/private.html", "ERR_PACKAGE_PATH_NOT_EXPORTED"],
        ["@template-fixture/library/missing.html", "MODULE_NOT_FOUND"],
        ["@missing-template-fixture/library/template.html", "MODULE_NOT_FOUND"],
    ]) {
        await assert.rejects(
            resolveComponentSources([{ ...component, template }], {
                baseDir: directory,
                operation: "ssr",
            }),
            error => error.message.includes(template) && error.cause.code === code,
        );
    }
    // Existing bare filesystem paths win over package-looking names.
    const local = await resolveComponentSources(
        [
            {
                ...component,
                template: "src/card.html",
                sourceTagName: undefined,
            },
        ],
        { baseDir: directory, operation: "ssr" },
    );
    assert.equal(local.components[0].template, path.join(directory, "src/card.html"));
});

test("shared preparation preserves ordinary styles bindings and requires explicit adaptation", async t => {
    const { directory, component, filename } = packageFixture(t);
    const resolved = (
        await resolveComponentSources([component], {
            baseDir: directory,
            operation: "ssr",
        })
    ).components[0];
    const original = fs.readFileSync(filename, "utf8");
    const prepared = prepareComponentTemplate(resolved);
    assert.match(prepared.source, /name="my-card"/);
    assert.match(prepared.source, /\{\{styles\}\}/);
    assert.match(prepared.source, /<library-icon><\/library-icon>/);
    const removed = prepareComponentTemplate({ ...resolved, stylePlaceholder: "styles" });
    assert.doesNotMatch(removed.source, /\{\{styles\}\}/);
    assert.match(removed.source, /<p>\{\{title\}\}<\/p>/);
    assert.throws(
        () =>
            prepareComponentTemplate({
                ...resolved,
                stylesheet: undefined,
                stylePlaceholder: "styles",
            }),
        /stylePlaceholder requires/,
    );
    assert.equal(fs.readFileSync(filename, "utf8"), original);
    assert.throws(
        () => prepareComponentTemplate({ ...resolved, sourceTagName: undefined }),
        /my-card.*must contain exactly one.*library-action/,
    );
    assert.throws(
        () => prepareComponentTemplate({ ...resolved, sourceTagName: "wrong-action" }),
        /wrong-action.*library-action/,
    );
    assert.throws(
        () =>
            validateComponentSources(
                [
                    {
                        tagName: "my-card",
                        template: component.template,
                        stylePlaceholder: "styles",
                    },
                ],
                "ssr",
            ),
        /stylePlaceholder requires/,
    );
});

test("package input preparation is shared by typed conversion, build and native artifacts", t => {
    const { directory, component, filename } = packageFixture(t);
    const original = fs.readFileSync(filename, "utf8");
    const adapted = { ...component, stylePlaceholder: "styles" };
    const converted = cli(directory, "convert", {
        syntax: "fast-v3-ts",
        components: [adapted],
    });
    assert.equal(converted.status, 0, converted.stderr);
    const output = fs.readFileSync(
        path.join(directory, component.generated, "my-card.template.ts"),
        "utf8",
    );
    assert.match(output, /html<MyCard>/);
    assert.match(output, /import type \{ MyCard \} from "\.\.\/card\.js"/);
    assert.doesNotMatch(output, /x\.styles|library-action/);
    assert.match(output, /library-icon/);
    const built = cli(directory, "build", {
        components: [adapted],
        entry: "index.html",
        state: "state.json",
        output: "rendered.html",
        "server-artifact": "cache/page.json",
    });
    assert.equal(built.status, 0, built.stderr);
    const html = fs.readFileSync(path.join(directory, "rendered.html"), "utf8");
    assert.match(html, /<my-card.*shadowrootmode="open".*Hello/s);
    assert.doesNotMatch(html, /\{\{styles\}\}|library-action/);
    assert.match(html, /library-icon/);
    fs.writeFileSync(
        path.join(directory, "state.json"),
        '{"title":"Hello","styles":"A normal state binding"}',
    );
    const binding = cli(directory, "build", {
        components: [component],
        entry: "index.html",
        state: "state.json",
        output: "binding.html",
    });
    assert.equal(binding.status, 0, binding.stderr);
    assert.match(
        fs.readFileSync(path.join(directory, "binding.html"), "utf8"),
        /A normal state binding/,
    );
    const artifact = cli(directory, "convert", {
        syntax: "server-native",
        components: [adapted],
        output: "cache/registry.json",
    });
    assert.equal(artifact.status, 0, artifact.stderr);
    assert.equal(fs.readFileSync(filename, "utf8"), original);
    const diagnostics = ts.getPreEmitDiagnostics(
        ts.createProgram({
            rootNames: [path.join(directory, component.generated, "my-card.template.ts")],
            options: {
                noEmit: true,
                strict: true,
                skipLibCheck: true,
                target: ts.ScriptTarget.ES2022,
                module: ts.ModuleKind.NodeNext,
                moduleResolution: ts.ModuleResolutionKind.NodeNext,
            },
        }),
    );
    assert.deepEqual(
        diagnostics.map(d => ts.flattenDiagnosticMessageText(d.messageText, "\n")),
        [],
    );
});

test("adapted-template diagnostics point back to original UTF-16 locations", async t => {
    const original =
        '<!-- 🙂 -->\r\n<f-template name="library-action"><template><i>🙂</i>{{styles}}<p>{{}}</p></template></f-template>';
    const { directory, component, filename } = packageFixture(t, original);
    const resolved = (
        await resolveComponentSources(
            [
                {
                    ...component,
                    stylePlaceholder: "styles",
                },
            ],
            { baseDir: directory, operation: "ssr" },
        )
    ).components[0];
    const prepared = prepareComponentTemplate(resolved);
    const converter = (await import("../wasm/convert/microsoft_fast_convert.js")).default;
    assert.throws(
        () => {
            try {
                converter.convert_template_with_options(
                    prepared.source,
                    "fast-v3-ts",
                    "MyCard",
                    "../card.js",
                    true,
                );
            } catch (error) {
                throw prepared.mapError(error);
            }
        },
        error => {
            assert.equal(error.filename, filename);
            assert.equal(error.line, 2);
            assert.equal(error.column, original.split("\r\n")[1].indexOf("{{}}") + 1);
            assert.match(error.message, /publisher\.html:2:/);
            return true;
        },
    );
    for (const [command, options] of [
        ["build", { entry: "index.html", output: "invalid.html" }],
        [
            "build",
            {
                entry: "index.html",
                output: "invalid.html",
                "server-artifact": "cache/invalid.json",
            },
        ],
        ["convert", { syntax: "server-native", output: "cache/invalid.json" }],
    ]) {
        const result = cli(directory, command, {
            ...options,
            components: [{ ...component, stylePlaceholder: "styles" }],
        });
        assert.notEqual(result.status, 0);
        assert.ok(
            result.stderr.includes(
                `${filename}:2:${original.split("\r\n")[1].indexOf("{{}}") + 1}`,
            ),
            result.stderr,
        );
    }
});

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
    assert.match(css, /ElementStyles/);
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
    assert.equal(fs.existsSync(path.join(directory, component.generated)), false);
    const artifact = path.join(directory, config["server-artifact"]);
    const modified = fs.statSync(artifact).mtimeMs;
    fs.writeFileSync(path.join(directory, "state.json"), '{"title":"Updated"}');
    assert.equal(cli(directory, "build", config).status, 0);
    assert.equal(fs.statSync(artifact).mtimeMs, modified);
    assert.match(fs.readFileSync(path.join(directory, config.output), "utf8"), /Updated/);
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
    const protectedInput = cli(directory, "build", {
        ...config,
        output: component.template,
    });
    assert.notEqual(protectedInput.status, 0);
    assert.match(protectedInput.stderr, /must not replace authored component inputs/);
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
    fs.writeFileSync(
        path.join(directory, component.template),
        '<f-template name="my-card"><p>{{title}}</p></f-template>',
    );
    const unwrapped = cli(directory, "build", {
        components: [{ tagName: component.tagName, template: component.template }],
        entry: "index.html",
        output: "unwrapped.html",
        state: "state.json",
    });
    assert.equal(unwrapped.status, 0, unwrapped.stderr);
    assert.match(
        fs.readFileSync(path.join(directory, "unwrapped.html"), "utf8"),
        /Hello/,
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
