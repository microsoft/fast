const fs = require("node:fs/promises");
const path = require("node:path");
const { fileURLToPath, pathToFileURL } = require("node:url");
const { resolveAssetSources } = require("./component-sources.js");

function failure(code, message, filename, reference, cause) {
    const detail = {
        code,
        filename,
        line: reference?.line ?? 1,
        column: reference?.column ?? 1,
        url: reference?.url,
    };
    return Object.assign(
        new Error(`${filename}:${detail.line}:${detail.column}: ${message}`, { cause }),
        detail,
    );
}

/**
 * Load explicitly declared resources for the Rust CSS processor.
 * @param {string} stylesheet
 * @param {import("./css-assets.js").CssProcessingOptions} options
 * @returns {Promise<import("./css-assets.js").ProcessedStylesheet>}
 */
async function processStylesheet(stylesheet, options) {
    if (typeof options?.baseDir !== "string" || !path.isAbsolute(options.baseDir)) {
        throw new TypeError("CSS processing requires an explicit absolute baseDir.");
    }
    const assets = options.assets === undefined ? [] : options.assets;
    if (
        !Array.isArray(assets) ||
        assets.some(asset => typeof asset !== "string" || !asset)
    ) {
        throw new TypeError("assets must be an array of nonempty file paths.");
    }
    const filename = path.resolve(options.baseDir, stylesheet);
    let canonical;
    let source;
    try {
        canonical = await fs.realpath(filename);
        source = await fs.readFile(canonical, "utf8");
    } catch (error) {
        throw failure(
            "css-source-error",
            `Cannot read stylesheet: ${error.message}`,
            filename,
            undefined,
            error,
        );
    }
    const inputFiles = new Set([filename, canonical]);
    if (assets.length === 0) {
        return { css: source, inputFiles: [...inputFiles], warnings: [] };
    }
    const { CssAssetProcessor } = require("./wasm/convert/microsoft_fast_convert.js");
    const processor = new CssAssetProcessor(canonical, source);
    const advance = response => {
        const step = JSON.parse(
            processor.advance(
                response === undefined ? undefined : JSON.stringify(response),
            ),
        );
        if (step.kind === "error") {
            const detail = step.error;
            throw failure(detail.code, detail.message, detail.filename, detail);
        }
        return step;
    };
    try {
        let step = advance();
        let manifest;
        try {
            manifest = await resolveAssetSources(assets, options);
        } catch (error) {
            const reference = JSON.parse(processor.references()).find(reference => {
                try {
                    return (
                        fileURLToPath(
                            new URL(reference.url, pathToFileURL(canonical)),
                        ) === error.filename
                    );
                } catch {
                    return false;
                }
            });
            throw failure(
                "invalid-asset-source",
                error.message,
                canonical,
                reference,
                error,
            );
        }
        const declared = new Set(manifest.assets);
        const aliases = new Map(manifest.assets.map(asset => [asset, new Set([asset])]));
        const knownPaths = new Map();
        for (const alias of manifest.inputFiles) {
            const target = await fs.realpath(alias);
            aliases.get(target)?.add(alias);
            knownPaths.set(alias, target);
        }
        while (step.kind !== "complete") {
            if (step.kind === "resolve") {
                let lexical;
                try {
                    lexical = fileURLToPath(
                        new URL(step.reference.url, pathToFileURL(step.filename)),
                    );
                } catch {
                    step = advance({ kind: "invalid-url" });
                    continue;
                }
                const asset =
                    knownPaths.get(lexical) ??
                    (await fs.realpath(lexical).catch(() => undefined));
                if (!declared.has(asset)) {
                    step = advance({ kind: "missing" });
                    continue;
                }
                inputFiles.add(lexical);
                for (const alias of aliases.get(asset)) inputFiles.add(alias);
                step = advance({
                    kind: "resolved",
                    id: asset,
                    extension: path.extname(lexical),
                });
            } else if (step.kind === "read-asset") {
                let bytes;
                try {
                    bytes = await fs.readFile(step.id);
                } catch (error) {
                    throw failure(
                        "asset-read-error",
                        `Cannot read "${step.reference.url}" (${step.id}): ${error.message}`,
                        step.filename,
                        step.reference,
                        error,
                    );
                }
                step = advance({ kind: "content", content: bytes.toString("base64") });
            } else {
                throw new Error(`Unknown CSS processing request: ${step.kind}`);
            }
        }
        return { css: step.css, inputFiles: [...inputFiles], warnings: step.warnings };
    } finally {
        processor.free();
    }
}

exports.processStylesheet = processStylesheet;
