const fs = require("node:fs/promises");
const path = require("node:path");
const { fileURLToPath, pathToFileURL } = require("node:url");
const { resolveAssetSources } = require("./component-sources.js");

function failure(code, message, filename, reference, cause, importChain) {
    const detail = {
        code,
        filename,
        line: reference?.line ?? 1,
        column: reference?.column ?? 1,
        url: reference?.url,
    };
    const error = Object.assign(
        new Error(`${filename}:${detail.line}:${detail.column}: ${message}`, { cause }),
        detail,
    );
    if (importChain?.length > 1) {
        error.importChain = importChain;
        error.message += `\nImport chain: ${importChain.join(" -> ")}`;
    }
    return error;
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
    if (Object.hasOwn(options, "inlineImports")) {
        throw new TypeError(
            "Top-level inlineImports is not supported; use css.inlineImports.",
        );
    }
    const css = options.css;
    if (css !== undefined && (!css || typeof css !== "object" || Array.isArray(css))) {
        throw new TypeError("css must be an object.");
    }
    if (css?.inlineImports !== undefined && typeof css.inlineImports !== "boolean") {
        throw new TypeError("css.inlineImports must be a boolean.");
    }
    const inlineImports = css?.inlineImports === true;
    const assets = options.assets === undefined ? [] : options.assets;
    if (
        !Array.isArray(assets) ||
        assets.some(asset => typeof asset !== "string" || !asset)
    ) {
        throw new TypeError("assets must be an array of nonempty file paths.");
    }
    const filename = path.resolve(options.baseDir, stylesheet);
    const readStylesheet = async file => {
        const bytes = await fs.readFile(file);
        return inlineImports && assets.length
            ? new TextDecoder("utf-8", { fatal: true }).decode(bytes)
            : bytes.toString("utf8");
    };
    let canonical;
    let source;
    try {
        canonical = await fs.realpath(filename);
        source = await readStylesheet(canonical);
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
    let processor;
    try {
        processor = new CssAssetProcessor(canonical, source, inlineImports);
    } catch (error) {
        throw failure(error.code, error.message, canonical, error, error);
    }
    const advance = response => {
        const step = JSON.parse(
            processor.advance(
                response === undefined ? undefined : JSON.stringify(response),
            ),
        );
        if (step.kind === "error") {
            const detail = step.error;
            throw failure(
                detail.code,
                detail.message,
                detail.filename,
                detail,
                undefined,
                detail.importChain,
            );
        }
        return step;
    };
    try {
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
        let step = advance();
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
                        step.importChain,
                    );
                }
                step = advance({ kind: "content", content: bytes.toString("base64") });
            } else if (step.kind === "read-stylesheet") {
                let css;
                try {
                    css = await readStylesheet(step.id);
                } catch (error) {
                    throw failure(
                        "css-source-error",
                        `Cannot read stylesheet: ${error.message}`,
                        step.id,
                        undefined,
                        error,
                        step.importChain,
                    );
                }
                inputFiles.add(step.id);
                step = advance({ kind: "content", content: css });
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
