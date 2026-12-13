import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import typescript from "typescript";
import { componentMetadataFromCem } from "../cem.js";
import convert from "../wasm/convert/microsoft_fast_convert.js";

const bin = fileURLToPath(new URL("../bin/fast.js", import.meta.url));
const source =
    '<f-template name="my-card"><template>{{user.name}}</template></f-template>';
const contracts = {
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

function contractsFromMetadata(metadata) {
    return {
        version: 1,
        components: Object.fromEntries(
            Object.values(metadata).map(component => [
                component.tagName,
                component.typeContract,
            ]),
        ),
    };
}

function manifestFor(userType = "User") {
    return {
        schemaVersion: "1.0.0",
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
                                    text: userType,
                                    references: [{ name: "User" }],
                                },
                            },
                            {
                                kind: "field",
                                name: "people",
                                type: {
                                    text: "User[]",
                                    references: [{ name: "User" }],
                                },
                            },
                        ],
                    },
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
}

function converted(options = {}) {
    const result = convert.convert_template_with_options(
        source,
        "fast-v3-ts",
        undefined,
        undefined,
        undefined,
        options.contracts === undefined ? undefined : JSON.stringify(options.contracts),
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

test("type contracts only change runtime behavior with explicit trust", () => {
    const normal = converted();
    assert.equal(converted({ contracts }), normal);
    assert.equal(callback(normal)({ user: null }), undefined);
    const trusted = converted({ contracts, trust: true });
    assert.match(trusted, /x => x\.user\.name/);
    assert.equal(callback(trusted)({ user: { name: "Ada" } }), "Ada");
    assert.throws(() => callback(trusted)({ user: null }), TypeError);
    assert.throws(
        () => converted({ trust: true }),
        error => error.code === "invalid-type-contracts",
    );
    assert.throws(
        () => converted({ contracts: { version: 2, components: {} } }),
        error => error.code === "invalid-type-contracts",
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
    const metadata = componentMetadataFromCem(manifest);
    assert.equal(metadata["my-card"].tagName, "my-card");
    delete manifest.modules[0].declarations[0].tagName;
    const [registration] = manifest.modules[0].exports;
    delete manifest.modules[0].exports;
    manifest.modules.push({
        path: "registration.js",
        exports: [{ ...registration, declaration: { name: "Card", module: "card.js" } }],
    });
    assert.deepEqual(componentMetadataFromCem(manifest), metadata);
    const adapted = contractsFromMetadata(metadata);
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
    assert.equal(converted({ contracts: adapted }), converted());
    assert.equal(converted({ contracts: adapted, trust: true }), converted());
    fields.user.optional = false;
    assert.match(converted({ contracts: adapted, trust: true }), /x => x\.user\.name/);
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
    const fields = componentMetadataFromCem(manifest)["my-card"].typeContract.properties;
    assert.equal(fields.user.items.properties.self.type, "unknown");
    assert.equal(fields.user.items.nullable, true);
    assert.equal(fields.duplicate.type, "unknown");
    assert.equal(fields.closure.type, "unknown");
    assert.equal(fields.invalidArray.type, "unknown");
    assert.equal(componentMetadataFromCem(manifest)["missing-card"], undefined);
    manifest.modules[0].declarations.push({
        kind: "class",
        name: "Other",
        tagName: "my-card",
    });
    assert.throws(() => componentMetadataFromCem(manifest), /exactly one/);
});

test("CEM adaptation bounds expansion of shared nested type graphs", () => {
    const declarations = Array.from({ length: 70 }, (_, index) => ({
        kind: "class",
        name: `Level${index}`,
        ...(index < 10 ? { tagName: index === 0 ? "my-card" : `level-${index}` } : {}),
        members: ["left", "right"].map(name => ({
            kind: "field",
            name,
            type: {
                text: `Level${index + 1}`,
                references: [{ name: `Level${index + 1}` }],
            },
        })),
    }));
    const adapted = contractsFromMetadata(
        componentMetadataFromCem({
            modules: [{ path: "models.js", declarations }],
        }),
    );
    assert.ok(JSON.stringify(adapted).length < 1_000_000);
    assert.equal(converted({ contracts: adapted }), converted());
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
        import { componentMetadataFromCem } from ${modulePath("../cem.js")};
        import { convert_template_with_options, type TypeContracts } from ${modulePath("../wasm/convert/microsoft_fast_convert.js")};
        const metadata = componentMetadataFromCem({ modules: [] });
        const contracts: TypeContracts = { version: 1, components: {} };
        for (const component of Object.values(metadata)) {
            contracts.components[component.tagName] = component.typeContract;
        }
        const version: 1 = contracts.version;
        convert_template_with_options("", "fast-v3-ts", undefined, undefined,
            undefined, JSON.stringify(contracts), true).free();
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

test("CLI contracts paths are config-relative and trust can be disabled explicitly", t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "fast-type-contracts-"));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const configDirectory = path.join(directory, "config");
    fs.mkdirSync(configDirectory);
    fs.writeFileSync(path.join(configDirectory, "template.html"), source);
    fs.writeFileSync(
        path.join(configDirectory, "bindings.json"),
        JSON.stringify(contracts),
    );
    fs.writeFileSync(
        path.join(configDirectory, "fast-convert.config.json"),
        JSON.stringify({
            syntax: "fast-v3-ts",
            templates: "./template.html",
            output: "./template.ts",
            "type-contracts": "./bindings.json",
            "trust-type-contracts": true,
        }),
    );
    const configArg = "--config=./config/fast-convert.config.json";
    execFileSync(process.execPath, [bin, "convert", configArg], { cwd: directory });
    const output = path.join(configDirectory, "template.ts");
    assert.match(fs.readFileSync(output, "utf8"), /x => x\.user\.name/);
    execFileSync(
        process.execPath,
        [bin, "convert", configArg, "--overwrite", "--trust-type-contracts=false"],
        { cwd: directory },
    );
    assert.match(fs.readFileSync(output, "utf8"), /x => x\.user\?\.name/);
    const failed = spawnSync(
        process.execPath,
        [bin, "convert", "--syntax=fast-v3-ts", "--trust-type-contracts"],
        { cwd: directory, encoding: "utf8" },
    );
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /requires --cem or --type-contracts/);
});

test("CEM is a config-relative metadata source with independent trust and application overrides", t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "fast-cem-cli-"));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const configDirectory = path.join(directory, "config");
    fs.mkdirSync(configDirectory);
    fs.writeFileSync(
        path.join(configDirectory, "template.html"),
        source.replace(
            "</template>",
            '<f-repeat value="{{person in people}}">{{person.name}}</f-repeat></template>',
        ),
    );
    const cemFile = path.join(configDirectory, "custom-elements.json");
    fs.writeFileSync(cemFile, JSON.stringify(manifestFor()));
    fs.writeFileSync(
        path.join(configDirectory, "fast-convert.config.json"),
        JSON.stringify({
            syntax: "fast-v3-ts",
            templates: "./template.html",
            output: "./template.ts",
            cem: "./custom-elements.json",
        }),
    );
    const run = (...args) =>
        execFileSync(
            process.execPath,
            [
                bin,
                "convert",
                "--config=./config/fast-convert.config.json",
                "--overwrite",
                ...args,
            ],
            { cwd: directory },
        );
    const output = () =>
        fs.readFileSync(path.join(configDirectory, "template.ts"), "utf8");
    run();
    const normal = output();
    assert.match(normal, /x => x\?\.name/);
    run("--trust-type-contracts");
    assert.match(output(), /x => x\.name/);
    assert.match(output(), /x => x\.user\?\.name/);
    for (const [user, expected] of [
        [{ optional: false }, /x => x\.user\.name/],
        [{ optional: false, nullable: true }, /x => x\.user\?\.name/],
        [{ type: "unknown", optional: false, nullable: false }, /x => x\.user\?\.name/],
    ]) {
        fs.writeFileSync(
            path.join(directory, "presence.json"),
            JSON.stringify({
                version: 1,
                components: { "my-card": { type: "object", properties: { user } } },
            }),
        );
        run("--type-contracts=./presence.json", "--trust-type-contracts");
        assert.match(output(), expected);
        run("--type-contracts=./presence.json", "--trust-type-contracts=false");
        assert.equal(output(), normal);
    }
    fs.writeFileSync(
        path.join(directory, "presence.json"),
        '{"version":2,"components":{}}',
    );
    const invalid = spawnSync(
        process.execPath,
        [
            bin,
            "convert",
            "--config=./config/fast-convert.config.json",
            "--overwrite",
            "--type-contracts=./presence.json",
        ],
        { cwd: directory, encoding: "utf8" },
    );
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /unsupported version 2/);
    fs.writeFileSync(cemFile, JSON.stringify(manifestFor("User | null")));
    run("--trust-type-contracts");
    assert.match(output(), /x => x\.user\?\.name/);
    fs.writeFileSync(cemFile, '{"modules":[]}');
    run("--trust-type-contracts");
    assert.equal(output(), normal);
});

test("component generation consumes CEM and presence guarantees without importing its class", t => {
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
    fs.writeFileSync(path.join(directory, "bindings.json"), JSON.stringify(contracts));
    fs.writeFileSync(
        path.join(directory, "custom-elements.json"),
        JSON.stringify(manifestFor()),
    );
    fs.writeFileSync(
        path.join(directory, "fast-convert.config.json"),
        JSON.stringify({
            syntax: "fast-v3-ts",
            cem: "./custom-elements.json",
            "type-contracts": "./bindings.json",
            "trust-type-contracts": true,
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

test("CLI rejects unsupported targets and protects contracts files through output aliases", t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "fast-binding-protection-"));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    fs.writeFileSync(path.join(directory, "card.html"), source);
    const contract = JSON.stringify(contracts);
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
            "--type-contracts=contract.ts",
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
    const componentConfig = {
        syntax: "fast-v3-ts",
        "type-contracts": "./generated/my-card.template.ts",
        components: [
            {
                tagName: "my-card",
                template: "./card.html",
                clientModule: "./card.ts",
                className: "Card",
                generated: "./generated",
            },
        ],
    };
    fs.writeFileSync(
        path.join(directory, "fast-convert.config.json"),
        JSON.stringify(componentConfig),
    );
    const componentFailure = spawnSync(
        process.execPath,
        [bin, "convert", "--overwrite"],
        { cwd: directory, encoding: "utf8" },
    );
    assert.notEqual(componentFailure.status, 0);
    assert.match(componentFailure.stderr, /input/i);
    assert.equal(fs.readFileSync(componentContract, "utf8"), contract);
    const cem = JSON.stringify(manifestFor());
    fs.writeFileSync(path.join(directory, "contract.ts"), cem);
    fs.writeFileSync(path.join(directory, "fast-convert.config.json"), "{}");
    const cemFailure = spawnSync(
        process.execPath,
        [
            bin,
            "convert",
            "--syntax=fast-v3-ts",
            "--templates=card.html",
            "--cem=contract.ts",
            `--output=${output}`,
            "--overwrite",
        ],
        { cwd: directory, encoding: "utf8" },
    );
    assert.notEqual(cemFailure.status, 0);
    assert.match(cemFailure.stderr, /input/i);
    assert.equal(fs.readFileSync(path.join(directory, "contract.ts"), "utf8"), cem);
    fs.writeFileSync(componentContract, cem);
    delete componentConfig["type-contracts"];
    componentConfig.cem = "./generated/my-card.template.ts";
    fs.writeFileSync(
        path.join(directory, "fast-convert.config.json"),
        JSON.stringify(componentConfig),
    );
    const componentCemFailure = spawnSync(
        process.execPath,
        [bin, "convert", "--overwrite"],
        { cwd: directory, encoding: "utf8" },
    );
    assert.notEqual(componentCemFailure.status, 0);
    assert.match(componentCemFailure.stderr, /input/i);
    assert.equal(fs.readFileSync(componentContract, "utf8"), cem);
    for (const syntax of ["server-native", "webui-prerelease"]) {
        for (const option of ["cem", "type-contracts"]) {
            const unsupported = spawnSync(
                process.execPath,
                [bin, "convert", `--syntax=${syntax}`, `--${option}=contract.ts`],
                { cwd: directory, encoding: "utf8" },
            );
            assert.notEqual(unsupported.status, 0);
            assert.match(unsupported.stderr, /only supported for syntax 'fast-v3-ts'/);
        }
    }
});
