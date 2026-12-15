const fs = require("node:fs/promises");
const path = require("node:path");
const { fileURLToPath, pathToFileURL } = require("node:url");
const { resolveAssetSources } = require("./component-sources.js");

const imageTypes = new Map([
    [".svg", "image/svg+xml"],
    [".png", "image/png"],
    [".apng", "image/apng"],
    [".jpg", "image/jpeg"],
    [".jpeg", "image/jpeg"],
    [".gif", "image/gif"],
    [".webp", "image/webp"],
    [".avif", "image/avif"],
    [".bmp", "image/bmp"],
    [".ico", "image/x-icon"],
    [".cur", "image/x-icon"],
]);

function isRelativeUrl(url) {
    const value = url.trim();
    return (
        value.length > 0 && !/^[#/\\]/.test(value) && !/^[a-z][a-z\d+.-]*:/i.test(value)
    );
}

function localUrl(url, stylesheet) {
    if (!isRelativeUrl(url)) {
        return undefined;
    }
    const resolved = new URL(url, pathToFileURL(stylesheet));
    return {
        filename: fileURLToPath(resolved),
        suffix: resolved.search + resolved.hash,
    };
}

function diagnostic(code, message, filename, reference) {
    return {
        code,
        message,
        filename,
        line: reference?.line ?? 1,
        column: reference?.column ?? 1,
        url: reference?.url,
    };
}

function failure(code, message, filename, reference, cause) {
    const detail = diagnostic(code, message, filename, reference);
    return Object.assign(
        new Error(`${filename}:${detail.line}:${detail.column}: ${message}`, { cause }),
        detail,
        { message: `${filename}:${detail.line}:${detail.column}: ${message}` },
    );
}

function applyEdits(source, edits) {
    let result = source;
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
        result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
    }
    return result;
}

/**
 * Process only explicitly declared assets, without choosing stylesheet delivery.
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
    const warnings = [];
    if (assets.length === 0) {
        return { css: source, inputFiles: [...inputFiles], warnings };
    }
    const converter = require("./wasm/convert/microsoft_fast_convert.js");
    let analysis;
    try {
        analysis = JSON.parse(converter.analyze_stylesheet(source));
    } catch (error) {
        throw failure("invalid-css", error.message, canonical, error, error);
    }
    let manifest;
    try {
        manifest = await resolveAssetSources(assets, options);
    } catch (error) {
        const reference = analysis.references.find(reference => {
            try {
                return localUrl(reference.url, canonical)?.filename === error.filename;
            } catch {
                return false;
            }
        });
        throw failure("invalid-asset-source", error.message, canonical, reference, error);
    }
    const declared = new Set(manifest.assets);
    const aliases = new Map(manifest.assets.map(asset => [asset, new Set([asset])]));
    const knownPaths = new Map();
    for (const alias of manifest.inputFiles) {
        const target = await fs.realpath(alias);
        aliases.get(target)?.add(alias);
        knownPaths.set(alias, target);
    }
    const edits = [];
    const encoded = new Map();
    for (const reference of analysis.references) {
        if (reference.kind === "custom-property") {
            if (isRelativeUrl(reference.url)) {
                warnings.push(
                    diagnostic(
                        "custom-property-url",
                        `Preserved custom-property URL "${reference.url}"; its base can depend on the consuming stylesheet.`,
                        canonical,
                        reference,
                    ),
                );
            }
        }
        if (reference.kind !== "url" && reference.kind !== "custom-property") {
            continue;
        }
        let url;
        try {
            url = localUrl(reference.url, canonical);
        } catch {
            warnings.push(
                diagnostic(
                    "invalid-asset-url",
                    `Preserved unsupported URL "${reference.url}".`,
                    canonical,
                    reference,
                ),
            );
            continue;
        }
        if (!url) {
            continue;
        }
        let asset;
        try {
            asset = knownPaths.get(url.filename) ?? (await fs.realpath(url.filename));
        } catch {
            continue;
        }
        if (!declared.has(asset)) {
            continue;
        }
        inputFiles.add(url.filename);
        for (const alias of aliases.get(asset)) {
            inputFiles.add(alias);
        }
        if (reference.kind === "custom-property") {
            continue;
        }
        if (url.suffix) {
            warnings.push(
                diagnostic(
                    "asset-url-suffix",
                    `Preserved "${reference.url}"; query/fragment semantics are not changed by data-URI substitution.`,
                    canonical,
                    reference,
                ),
            );
            continue;
        }
        const mime = imageTypes.get(path.extname(url.filename).toLowerCase());
        if (!mime) {
            warnings.push(
                diagnostic(
                    "unsupported-asset-type",
                    `Preserved unsupported asset "${reference.url}".`,
                    canonical,
                    reference,
                ),
            );
            continue;
        }
        const cacheKey = `${mime}:${asset}`;
        if (!encoded.has(cacheKey)) {
            try {
                encoded.set(
                    cacheKey,
                    `data:${mime};base64,${(await fs.readFile(asset)).toString("base64")}`,
                );
            } catch (error) {
                throw failure(
                    "asset-read-error",
                    `Cannot read "${reference.url}" (${asset}): ${error.message}`,
                    canonical,
                    reference,
                    error,
                );
            }
        }
        const value = encoded.get(cacheKey);
        edits.push({
            start: reference.span.start,
            end: reference.span.end,
            text:
                reference.syntax === "string" ? JSON.stringify(value) : `url("${value}")`,
        });
    }
    return { css: applyEdits(source, edits), inputFiles: [...inputFiles], warnings };
}

exports.processStylesheet = processStylesheet;
