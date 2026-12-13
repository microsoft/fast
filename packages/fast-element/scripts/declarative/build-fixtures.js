#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverFixtures, extractFTemplates } from "./build-fixtures.utilities.js";

// Pass-through CLI arguments (forwarded to every fast-build invocation).
const passthroughArgs = process.argv.slice(2);

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturesDir = resolve(__dirname, "../../test/declarative/fixtures");
const fixtures = discoverFixtures(fixturesDir);
const convertedRoot = resolve(__dirname, "../../temp/converted-templates");

const require = createRequire(import.meta.url);
const fastBin = require.resolve("@microsoft/fast-build/bin/fast.js");
const converter = require(
    require.resolve("@microsoft/fast-build/wasm/convert/microsoft_fast_convert.js"),
);
rmSync(convertedRoot, { recursive: true, force: true });

for (const fixtureName of fixtures) {
    const fixtureDir = resolve(__dirname, "../../test/declarative/fixtures", fixtureName);
    const configFile = join(fixtureDir, "fast-build.config.json");
    const templatesFile = join(fixtureDir, "templates.html");
    const outputFile = join(fixtureDir, "index.html");

    // Step 1: render shadow DOM via fast-build CLI using config file
    execFileSync(
        process.execPath,
        [
            fastBin,
            "build",
            `--config=${configFile}`,
            `--native-addon=${resolve(__dirname, "../../../../crates/microsoft-fast-build/target/node-host/fast-build.node")}`,
            ...passthroughArgs,
        ],
        { stdio: "inherit" },
    );

    // Step 2: inject <f-template> declarations from templates.html before <script>
    const fTemplates = readFileSync(templatesFile, "utf8").trim();
    // Apply the same `<code>`-sample escape the entry HTML goes through, so
    // author-written code samples inside `<f-template>` (literal `{{...}}`,
    // `<f-when>`, `<f-repeat>`) survive into the rendered page as text
    // instead of being interpreted by the client-side template parser.
    const wasm = require(
        require.resolve("@microsoft/fast-build/wasm/microsoft_fast_build.js"),
    );
    const escapedFTemplates = wasm.escape_code_samples(fTemplates);
    const rawHtml = readFileSync(outputFile, "utf8");

    if (!rawHtml.includes('<script type="module"')) {
        throw new Error(
            `Fixture "${fixtureName}": could not find '<script type="module"' in "${outputFile}". Template injection failed.`,
        );
    }

    const html = rawHtml.replace(
        /(\s*)<script type="module"/,
        `\n${escapedFTemplates}\n$1<script type="module"`,
    );

    writeFileSync(outputFile, html);
    const convertedDir = resolve(convertedRoot, fixtureName);
    mkdirSync(convertedDir, { recursive: true });
    const bindingSchemaFile = join(fixtureDir, "binding-schema.json");
    const bindingSchema = existsSync(bindingSchemaFile)
        ? readFileSync(bindingSchemaFile, "utf8")
        : undefined;
    for (const { name, source } of extractFTemplates(escapedFTemplates)) {
        let result;
        try {
            result = converter.convert_template_with_options(
                source,
                "fast-v3-ts",
                undefined,
                undefined,
                undefined,
                bindingSchema,
                bindingSchema !== undefined,
            );
        } catch (error) {
            const diagnostic = String(error);
            writeFileSync(
                join(convertedDir, `${name}.error.json`),
                JSON.stringify({ diagnostic }),
            );
            process.stderr.write(
                `Conversion failed for "${fixtureName}/${name}": ${diagnostic}\n`,
            );
            continue;
        }
        try {
            writeFileSync(join(convertedDir, `${name}.ts`), result.output);
        } finally {
            result.free();
        }
    }
    process.stdout.write(`Fixture "${fixtureName}" built successfully.\n`);
}
