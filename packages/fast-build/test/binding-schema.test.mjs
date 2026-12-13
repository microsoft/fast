import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import typescript from "typescript";
import { bindingSchemaFromCem } from "../cem.js";
import convert from "../wasm/convert/microsoft_fast_convert.js";

const bin = fileURLToPath(new URL("../bin/fast.js", import.meta.url));
const source =
    '<f-template name="my-card"><template>{{user.name}}</template></f-template>';
const schema = {
    version: 1,
    components: {
        "my-card": {
            type: "object",
            properties: {
                user: { type: "object", nullable: false, optional: false },
            },
        },
    },
};

function converted(options = {}) {
    const result = convert.convert_template_with_options(
        source,
        "fast-v3-ts",
        undefined,
        undefined,
        undefined,
        options.schema === undefined ? undefined : JSON.stringify(options.schema),
        options.trust,
    );
    try {
        return result.output;
    } finally {
        result.free();
    }
}

function callback(output) {
    return new Function(
        "html",
        output.replace(/^import .*;\n/gm, "").replace("export const", "const") +
            "\nreturn template;",
    )((strings, binding) => binding);
}

test("binding contracts only change runtime behavior with explicit trust", () => {
    const normal = converted();
    assert.equal(converted({ schema }), normal);
    assert.equal(callback(normal)({ user: null }), undefined);
    const trusted = converted({ schema, trust: true });
    assert.match(trusted, /x => x\.user\.name/);
    assert.equal(callback(trusted)({ user: { name: "Ada" } }), "Ada");
    assert.throws(() => callback(trusted)({ user: null }), TypeError);
    assert.throws(
        () => converted({ trust: true }),
        error => error.code === "invalid-binding-schema",
    );
    assert.throws(
        () => converted({ schema: { version: 2, components: {} } }),
        error => error.code === "invalid-binding-schema",
    );
});

test("CEM adaptation follows local references and nullable array items without using defaults", () => {
    const manifest = {
        modules: [
            {
                path: "card.js",
                declarations: [
                    {
                        kind: "class",
                        name: "Card",
                        tagName: "my-card",
                        members: [
                            {
                                kind: "field",
                                name: "user",
                                type: {
                                    text: "User",
                                    references: [{ name: "User", module: "models.js" }],
                                },
                            },
                            {
                                kind: "field",
                                name: "people",
                                type: {
                                    text: "ReadonlyArray<User | null> | undefined",
                                    references: [{ name: "User", module: "models.js" }],
                                },
                            },
                            { kind: "field", name: "defaultOnly", default: "new User()" },
                            {
                                kind: "field",
                                name: "uncertain",
                                type: { text: "User | Other" },
                            },
                            {
                                kind: "field",
                                name: "external",
                                type: {
                                    text: "User",
                                    references: [
                                        { name: "User", package: "other-package" },
                                    ],
                                },
                            },
                            {
                                kind: "field",
                                name: "privateValue",
                                privacy: "private",
                                type: { text: "string" },
                            },
                            {
                                kind: "field",
                                name: "staticValue",
                                static: true,
                                type: { text: "string" },
                            },
                        ],
                    },
                ],
                exports: [
                    {
                        kind: "custom-element-definition",
                        name: "my-card",
                        declaration: { name: "Card" },
                    },
                ],
            },
            {
                path: "models.js",
                declarations: [
                    {
                        kind: "class",
                        name: "User",
                        members: [
                            { kind: "field", name: "name", type: { text: "string" } },
                        ],
                    },
                ],
            },
        ],
    };
    const adapted = bindingSchemaFromCem(manifest, "my-card");
    const fields = adapted.components["my-card"].properties;
    assert.equal(fields.user.properties.name.type, "string");
    assert.equal(fields.user.optional, undefined);
    assert.equal(fields.people.type, "array");
    assert.equal(fields.people.optional, true);
    assert.equal(fields.people.items.nullable, true);
    assert.equal(fields.people.items.properties.name.type, "string");
    assert.deepEqual(fields.defaultOnly, { type: "unknown", default: "new User()" });
    assert.equal(fields.uncertain.type, "unknown");
    assert.equal(fields.external.type, "unknown");
    assert.equal(Object.hasOwn(fields, "privateValue"), false);
    assert.equal(Object.hasOwn(fields, "staticValue"), false);
    assert.equal(converted({ schema: adapted }), converted());
    assert.equal(converted({ schema: adapted, trust: true }), converted());
    fields.user.optional = false;
    assert.match(converted({ schema: adapted, trust: true }), /x => x\.user\.name/);
});

test("CEM recursive, ambiguous and unsupported types remain unknown", () => {
    const record = { kind: "class", name: "User", members: [] };
    record.members.push({
        kind: "field",
        name: "self",
        type: { text: "User", references: [{ name: "User" }] },
    });
    const manifest = {
        modules: [
            {
                path: "card.js",
                declarations: [
                    {
                        kind: "class",
                        name: "Card",
                        tagName: "my-card",
                        members: [
                            {
                                kind: "field",
                                name: "user",
                                type: {
                                    text: "(User | null)[]",
                                    references: [{ name: "User" }],
                                },
                            },
                            {
                                kind: "field",
                                name: "duplicate",
                                type: { text: "string" },
                            },
                            {
                                kind: "field",
                                name: "duplicate",
                                type: { text: "number" },
                            },
                            { kind: "field", name: "closure", type: { text: "!User" } },
                            {
                                kind: "field",
                                name: "invalidArray",
                                type: { text: "Array<string><number>" },
                            },
                        ],
                    },
                    record,
                ],
            },
        ],
    };
    const fields = bindingSchemaFromCem(manifest, "my-card").components["my-card"]
        .properties;
    assert.equal(fields.user.items.properties.self.type, "unknown");
    assert.equal(fields.user.items.nullable, true);
    assert.equal(fields.duplicate.type, "unknown");
    assert.equal(fields.closure.type, "unknown");
    assert.equal(fields.invalidArray.type, "unknown");
    assert.throws(() => bindingSchemaFromCem(manifest, "missing-card"), /exactly one/);
    manifest.modules[0].declarations.push({
        kind: "class",
        name: "Other",
        tagName: "my-card",
    });
    assert.throws(() => bindingSchemaFromCem(manifest, "my-card"), /exactly one/);
});

test("CEM adaptation bounds expansion of shared nested type graphs", () => {
    const declarations = Array.from({ length: 70 }, (_, index) => ({
        kind: "class",
        name: `Level${index}`,
        ...(index === 0 ? { tagName: "my-card" } : {}),
        members: ["left", "right"].map(name => ({
            kind: "field",
            name,
            type: {
                text: `Level${index + 1}`,
                references: [{ name: `Level${index + 1}` }],
            },
        })),
    }));
    const adapted = bindingSchemaFromCem(
        {
            modules: [{ path: "models.js", declarations }],
        },
        "my-card",
    );
    assert.ok(JSON.stringify(adapted).length < 1_000_000);
    assert.equal(converted({ schema: adapted }), converted());
});

test("published CEM and WASM declarations support the binding contract API", t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "fast-binding-types-"));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const modulePath = name =>
        JSON.stringify(
            fileURLToPath(new URL(name, import.meta.url)).replaceAll("\\", "/"),
        );
    const file = path.join(directory, "api.mts");
    fs.writeFileSync(
        file,
        `
        import { bindingSchemaFromCem } from ${modulePath("../cem.js")};
        import { convert_template_with_options, type BindingSchema } from ${modulePath("../wasm/convert/microsoft_fast_convert.js")};
        const schema: BindingSchema = bindingSchemaFromCem({}, "my-card");
        const version: 1 = schema.version;
        convert_template_with_options("", "fast-v3-ts", undefined, undefined,
            undefined, JSON.stringify(schema), true).free();
    `,
    );
    const program = typescript.createProgram([file], {
        target: typescript.ScriptTarget.ESNext,
        module: typescript.ModuleKind.NodeNext,
        moduleResolution: typescript.ModuleResolutionKind.NodeNext,
        strict: true,
        noEmit: true,
        types: [],
    });
    assert.deepEqual(
        typescript
            .getPreEmitDiagnostics(program)
            .map(diagnostic =>
                typescript.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
            ),
        [],
    );
});

test("CLI schema paths are config-relative and trust can be disabled explicitly", t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "fast-binding-schema-"));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const configDirectory = path.join(directory, "config");
    fs.mkdirSync(configDirectory);
    fs.writeFileSync(path.join(configDirectory, "template.html"), source);
    fs.writeFileSync(path.join(configDirectory, "bindings.json"), JSON.stringify(schema));
    fs.writeFileSync(
        path.join(configDirectory, "fast-convert.config.json"),
        JSON.stringify({
            syntax: "fast-v3-ts",
            templates: "./template.html",
            output: "./template.ts",
            "binding-schema": "./bindings.json",
            "trust-binding-schema": true,
        }),
    );
    const configArg = "--config=./config/fast-convert.config.json";
    execFileSync(process.execPath, [bin, "convert", configArg], { cwd: directory });
    const output = path.join(configDirectory, "template.ts");
    assert.match(fs.readFileSync(output, "utf8"), /x => x\.user\.name/);
    execFileSync(
        process.execPath,
        [bin, "convert", configArg, "--overwrite", "--trust-binding-schema=false"],
        { cwd: directory },
    );
    assert.match(fs.readFileSync(output, "utf8"), /x => x\.user\?\.name/);
    const failed = spawnSync(
        process.execPath,
        [bin, "convert", "--syntax=fast-v3-ts", "--trust-binding-schema"],
        { cwd: directory, encoding: "utf8" },
    );
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /requires --binding-schema/);
});

test("component generation consumes binding contracts without importing its class", t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "fast-binding-components-"));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    fs.writeFileSync(path.join(directory, "card.html"), source);
    fs.writeFileSync(
        path.join(directory, "other.html"),
        source.replace("my-card", "other-card"),
    );
    fs.writeFileSync(
        path.join(directory, "card.ts"),
        'throw new Error("must not execute");',
    );
    fs.writeFileSync(path.join(directory, "bindings.json"), JSON.stringify(schema));
    fs.writeFileSync(
        path.join(directory, "fast-convert.config.json"),
        JSON.stringify({
            syntax: "fast-v3-ts",
            "binding-schema": "./bindings.json",
            "trust-binding-schema": true,
            components: [
                {
                    tagName: "my-card",
                    template: "./card.html",
                    clientModule: "./card.ts",
                    className: "Card",
                    generated: "./generated",
                },
                {
                    tagName: "other-card",
                    template: "./other.html",
                    clientModule: "./card.ts",
                    className: "Card",
                    generated: "./other-generated",
                },
            ],
        }),
    );
    execFileSync(process.execPath, [bin, "convert"], { cwd: directory });
    assert.match(
        fs.readFileSync(path.join(directory, "generated/my-card.template.ts"), "utf8"),
        /x => x\.user\.name/,
    );
    assert.match(
        fs.readFileSync(
            path.join(directory, "other-generated/other-card.template.ts"),
            "utf8",
        ),
        /x => x\.user\?\.name/,
    );
});

test("CLI rejects unsupported targets and protects schema files through output aliases", t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "fast-binding-protection-"));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    fs.writeFileSync(path.join(directory, "card.html"), source);
    const contract = JSON.stringify(schema);
    fs.writeFileSync(path.join(directory, "contract.ts"), contract);
    const output = process.platform === "win32" ? "contract.ts" : "output.ts";
    if (process.platform !== "win32") {
        fs.symlinkSync("contract.ts", path.join(directory, output));
    }
    const failed = spawnSync(
        process.execPath,
        [
            bin,
            "convert",
            "--syntax=fast-v3-ts",
            "--templates=card.html",
            "--binding-schema=contract.ts",
            `--output=${output}`,
            "--overwrite",
        ],
        { cwd: directory, encoding: "utf8" },
    );
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /input/i);
    assert.equal(fs.readFileSync(path.join(directory, "contract.ts"), "utf8"), contract);
    fs.mkdirSync(path.join(directory, "generated"));
    const componentContract = path.join(directory, "generated/my-card.template.ts");
    fs.writeFileSync(componentContract, contract);
    fs.writeFileSync(path.join(directory, "card.ts"), "export class Card {}");
    fs.writeFileSync(
        path.join(directory, "fast-convert.config.json"),
        JSON.stringify({
            syntax: "fast-v3-ts",
            "binding-schema": "./generated/my-card.template.ts",
            components: [
                {
                    tagName: "my-card",
                    template: "./card.html",
                    clientModule: "./card.ts",
                    className: "Card",
                    generated: "./generated",
                },
            ],
        }),
    );
    const componentFailure = spawnSync(
        process.execPath,
        [bin, "convert", "--overwrite"],
        { cwd: directory, encoding: "utf8" },
    );
    assert.notEqual(componentFailure.status, 0);
    assert.match(componentFailure.stderr, /input/i);
    assert.equal(fs.readFileSync(componentContract, "utf8"), contract);
    for (const syntax of ["server-native", "webui-prerelease"]) {
        const unsupported = spawnSync(
            process.execPath,
            [bin, "convert", `--syntax=${syntax}`, "--binding-schema=contract.ts"],
            { cwd: directory, encoding: "utf8" },
        );
        assert.notEqual(unsupported.status, 0);
        assert.match(unsupported.stderr, /only supported for syntax 'fast-v3-ts'/);
    }
});
