const { lstat, readlink, realpath, stat } = require("node:fs/promises");
const { readFileSync } = require("node:fs");
const { createRequire, findPackageJSON } = require("node:module");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

function contains(directory, filename) {
    const relative = path.relative(directory, filename);
    return (
        relative !== ".." &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative)
    );
}

function pathKey(filename) {
    return process.platform === "win32" ? filename.toLowerCase() : filename;
}

function packageTemplate(specifier) {
    return (
        specifier.length > 0 &&
        !path.isAbsolute(specifier) &&
        !specifier.startsWith(".") &&
        !specifier.startsWith("#") &&
        !/[\\:]/.test(specifier)
    );
}

/**
 * Validate explicit component records without accessing files or loading a compiler.
 * @param {readonly import("./component-sources.js").ComponentSource[]} components
 * @param {"ssr" | "typescript" | "html"} operation
 */
function validateComponentSources(components, operation) {
    if (!["ssr", "typescript", "html"].includes(operation)) {
        throw new Error("Component source operation must be ssr, typescript, or html.");
    }
    if (!Array.isArray(components)) {
        throw new Error("components must be an array.");
    }
    const outputs = new Set();
    for (const component of components) {
        if (
            !component ||
            typeof component.tagName !== "string" ||
            !/^[a-z][a-z0-9._-]*$/.test(component.tagName) ||
            !component.tagName.includes("-") ||
            typeof component.template !== "string" ||
            (!component.template.endsWith(".html") &&
                !packageTemplate(component.template)) ||
            (component.sourceTagName !== undefined &&
                (typeof component.sourceTagName !== "string" ||
                    !/^[a-z][a-z0-9._-]*$/.test(component.sourceTagName) ||
                    !component.sourceTagName.includes("-"))) ||
            (component.stylePlaceholder !== undefined &&
                (typeof component.stylePlaceholder !== "string" ||
                    !/^[A-Za-z_$][\w$]*$/.test(component.stylePlaceholder) ||
                    component.stylesheet === undefined)) ||
            (component.stylesheet !== undefined &&
                (typeof component.stylesheet !== "string" ||
                    !component.stylesheet.endsWith(".css"))) ||
            (component.clientModule !== undefined &&
                (typeof component.clientModule !== "string" ||
                    !component.clientModule.endsWith(".ts"))) ||
            (component.className !== undefined &&
                (typeof component.className !== "string" ||
                    !/^[A-Za-z_$][\w$]*$/.test(component.className))) ||
            (component.generated !== undefined &&
                (typeof component.generated !== "string" || !component.generated)) ||
            (operation === "typescript" &&
                (component.clientModule === undefined ||
                    component.className === undefined)) ||
            (operation !== "ssr" && component.generated === undefined)
        ) {
            throw new Error(
                "Each component requires a custom-element tagName and template HTML path or package-export specifier; " +
                    "TypeScript generation also requires clientModule, named className, and generated directory. " +
                    "HTML conversion requires a generated directory. " +
                    "clientModule must be a .ts path when provided. " +
                    "stylesheet must be a CSS path when provided. " +
                    "sourceTagName must be a custom-element name; stylePlaceholder requires a binding identifier and stylesheet.",
            );
        }
        if (
            [
                "srcDir",
                "root",
                "templates",
                "stylesheets",
                "templateTypes",
                "outDir",
                "components",
            ].some(name => Object.hasOwn(component, name))
        ) {
            throw new Error(
                "Components accept exact source paths and generated instead of nested mappings or glob settings.",
            );
        }
        const output =
            operation === "ssr"
                ? component.tagName
                : JSON.stringify([component.generated, component.tagName]);
        if (outputs.has(output)) {
            throw new Error(`Duplicate component output: ${component.tagName}`);
        }
        outputs.add(output);
    }
}

async function canonicalDirectory(directory) {
    const segments = [];
    const links = new Set();
    let current = directory;
    while (true) {
        let info;
        try {
            info = await lstat(current);
        } catch (error) {
            if (error.code !== "ENOENT" || path.dirname(current) === current) {
                throw error;
            }
            segments.unshift(path.basename(current));
            current = path.dirname(current);
            continue;
        }
        let canonical;
        try {
            canonical = await realpath(current);
        } catch (error) {
            if (!info.isSymbolicLink() || error.code !== "ENOENT") {
                throw error;
            }
            if (links.has(pathKey(current))) {
                throw new Error(`Circular generated directory symlink: ${current}`);
            }
            links.add(pathKey(current));
            const target = await readlink(current);
            // Keep .. segments until their existing symlink prefixes are canonicalized.
            current = path.isAbsolute(target)
                ? target
                : `${path.dirname(current)}${path.sep}${target}`;
            continue;
        }
        if (!(await stat(canonical)).isDirectory()) {
            throw new Error(`Generated directory parent is not a directory: ${current}`);
        }
        return path.resolve(canonical, ...segments);
    }
}

/**
 * Resolve component files and planned outputs without importing client modules or writing files.
 * @param {readonly import("./component-sources.js").ComponentSource[]} components
 * @param {import("./component-sources.js").ComponentSourceOptions} options
 * @returns {Promise<import("./component-sources.js").ComponentSourceResolution>}
 */
async function resolveComponentSources(components, options) {
    validateComponentSources(components, options?.operation);
    if (typeof options.baseDir !== "string" || !path.isAbsolute(options.baseDir)) {
        throw new Error("Component sources require an explicit absolute baseDir.");
    }
    if (options.operation === "html") {
        if (
            typeof options.templateSuffix !== "string" ||
            !/^\.[a-z0-9.-]+$/.test(options.templateSuffix) ||
            !options.templateSuffix.endsWith(".html")
        ) {
            throw new Error("HTML conversion requires a templateSuffix ending in .html.");
        }
    } else if (options.templateSuffix !== undefined) {
        throw new Error("templateSuffix applies only to HTML conversion.");
    }
    const resolved = [];
    const inputFiles = new Set();
    const generatedDirectories = new Set();
    const canonicalOutputs = new Map();
    for (const component of components) {
        const source = { ...component };
        for (const field of ["template", "stylesheet", "clientModule"]) {
            if (component[field] === undefined) {
                continue;
            }
            let filename = path.resolve(options.baseDir, component[field]);
            try {
                if (
                    field === "template" &&
                    !path.isAbsolute(component.template) &&
                    !component.template.startsWith(".")
                ) {
                    let local = true;
                    try {
                        await lstat(filename);
                    } catch (error) {
                        if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error;
                        local = false;
                    }
                    if (!local) {
                        const anchor = path.join(
                            options.baseDir,
                            "__fast_component_sources__.cjs",
                        );
                        filename = createRequire(anchor).resolve(component.template);
                        source.templateSpecifier = component.template;
                        const segments = component.template.split("/");
                        const packageName = segments
                            .slice(0, component.template.startsWith("@") ? 2 : 1)
                            .join("/");
                        const manifest = findPackageJSON(
                            packageName,
                            pathToFileURL(anchor),
                        );
                        if (manifest) {
                            inputFiles.add(manifest);
                            inputFiles.add(await realpath(manifest));
                        }
                    } else if (!component.template.endsWith(".html")) {
                        throw new Error("Filesystem templates must use a .html path.");
                    }
                }
                const canonical = await realpath(filename);
                if (!(await stat(canonical)).isFile()) {
                    throw new Error("Expected a regular file.");
                }
                source[field] = canonical;
                inputFiles.add(filename);
                inputFiles.add(canonical);
            } catch (error) {
                throw new Error(
                    `Component "${component.tagName}" ${field} "${filename}": ${error.message}`,
                    { cause: error },
                );
            }
        }
        if (component.generated !== undefined) {
            const directory = path.resolve(options.baseDir, component.generated);
            source.generated =
                options.operation === "ssr"
                    ? directory
                    : await canonicalDirectory(directory);
            if (options.operation !== "ssr") {
                generatedDirectories.add(directory);
                generatedDirectories.add(source.generated);
                canonicalOutputs.set(pathKey(source.generated), source.generated);
            }
        }
        resolved.push(source);
    }
    for (const directory of generatedDirectories) {
        if ([...inputFiles].some(filename => contains(directory, filename))) {
            throw new Error("A generated directory must not contain component inputs.");
        }
    }
    const directories = [...canonicalOutputs.values()];
    for (let index = 0; index < directories.length; index++) {
        const directory = directories[index];
        if (
            directories
                .slice(index + 1)
                .some(other => contains(directory, other) || contains(other, directory))
        ) {
            throw new Error("Source generation output directories must not overlap.");
        }
    }
    const outputs = new Set();
    for (const component of resolved) {
        if (options.operation === "ssr") {
            continue;
        }
        const suffix =
            options.operation === "typescript" ? ".template.ts" : options.templateSuffix;
        component.templateOutput = path.join(
            component.generated,
            component.tagName + suffix,
        );
        if (options.operation === "typescript") {
            let specifier = path.relative(component.generated, component.clientModule);
            if (path.isAbsolute(specifier)) {
                throw new Error(
                    `Cannot derive a relative type import for "${component.tagName}" across filesystem roots.`,
                );
            }
            specifier = specifier.split(path.sep).join("/").replace(/\.ts$/, ".js");
            component.typeSourceImport =
                specifier.startsWith("./") || specifier.startsWith("../")
                    ? specifier
                    : `./${specifier}`;
            if (component.stylesheet !== undefined) {
                component.stylesheetOutput = path.join(
                    component.generated,
                    component.tagName + ".styles.ts",
                );
            }
        }
        for (const output of [
            component.templateOutput,
            component.stylesheetOutput,
        ].filter(Boolean)) {
            const key = pathKey(output);
            if (outputs.has(key)) {
                throw new Error(`Multiple sources generate the same output: ${output}`);
            }
            outputs.add(key);
        }
    }
    return {
        components: resolved,
        inputFiles: [...inputFiles],
        generatedDirectories: [...generatedDirectories],
    };
}

function offsetAt(source, line, column) {
    let start = 0;
    let current = 1;
    for (const match of source.matchAll(/\r\n|\r|\n/g)) {
        if (current === line) break;
        start = match.index + match[0].length;
        current++;
    }
    return Math.min(source.length, start + column - 1);
}

function positionAt(source, offset) {
    const prefix = source.slice(0, offset);
    const lines = prefix.split(/\r\n|\r|\n/);
    return { line: lines.length, column: lines.at(-1).length + 1 };
}

/**
 * Prepare one resolved HTML input without evaluating component modules.
 * @param {import("./component-sources.js").ResolvedComponentSource} component
 * @returns {import("./component-sources.js").PreparedComponentTemplate}
 */
function prepareComponentTemplate(component) {
    let original;
    let prepared;
    function mapError(error, content = false) {
        let fields = error instanceof Error ? error : new Error(String(error));
        if (prepared && fields.line && fields.column) {
            const map = offset => {
                let delta = 0;
                for (const edit of prepared.edits) {
                    const start = edit.start + delta;
                    if (offset < start) break;
                    if (offset < start + edit.text.length) {
                        return edit.start;
                    }
                    delta += edit.text.length - (edit.end - edit.start);
                }
                return offset - delta;
            };
            const contentOffset = content ? prepared.contentOffset : 0;
            const generated =
                prepared.sourceOffset +
                contentOffset +
                offsetAt(prepared.html.slice(contentOffset), fields.line, fields.column);
            const start = map(generated);
            fields = Object.assign(new Error(fields.message, { cause: error }), fields, {
                ...positionAt(original, start),
                length: map(generated + (fields.length ?? 0)) - start,
            });
        }
        const location = fields.line ? `:${fields.line}:${fields.column}` : "";
        return Object.assign(
            new Error(`${component.template}${location}: ${fields.message}`, {
                cause: error,
            }),
            fields,
            { filename: component.template },
        );
    }
    try {
        if (
            component.stylePlaceholder !== undefined &&
            component.stylesheet === undefined
        ) {
            throw new Error(
                "stylePlaceholder requires a separately authored stylesheet.",
            );
        }
        original = readFileSync(component.template, "utf8");
        const wasm = require("./wasm/microsoft_fast_build.js");
        prepared = JSON.parse(
            wasm.prepare_template_input(
                original,
                component.tagName,
                component.sourceTagName,
                component.stylePlaceholder,
            ),
        );
        const definitions = JSON.parse(wasm.parse_f_templates(prepared.html));
        if (definitions.length !== 1 || definitions[0].name !== component.tagName) {
            throw new Error(
                `Expected exactly one <f-template name="${component.tagName}"> definition.`,
            );
        }
        const { name, ...definition } = definitions[0];
        return { source: prepared.html, definition, mapError };
    } catch (error) {
        throw mapError(error);
    }
}

/**
 * Resolve an explicit asset manifest without reading contents or discovering files.
 * @param {readonly string[]} assets
 * @param {import("./component-sources.js").AssetSourceOptions} options
 * @returns {Promise<import("./component-sources.js").AssetSourceResolution>}
 */
async function resolveAssetSources(assets, options) {
    if (
        !Array.isArray(assets) ||
        assets.some(asset => typeof asset !== "string" || asset.length === 0)
    ) {
        throw new TypeError("assets must be an array of nonempty file paths.");
    }
    if (typeof options?.baseDir !== "string" || !path.isAbsolute(options.baseDir)) {
        throw new TypeError("Asset sources require an explicit absolute baseDir.");
    }
    const outputs = options.generatedDirectories ?? [];
    if (
        !Array.isArray(outputs) ||
        outputs.some(output => typeof output !== "string" || !path.isAbsolute(output))
    ) {
        throw new TypeError("generatedDirectories must be absolute directory paths.");
    }
    const directories = await Promise.all(outputs.map(canonicalDirectory));
    const files = new Set();
    const inputFiles = new Set();
    for (const asset of assets) {
        const filename = path.resolve(options.baseDir, asset);
        try {
            const canonical = await realpath(filename);
            if (!(await stat(canonical)).isFile()) {
                throw new Error("Expected a regular file.");
            }
            if (
                directories.some(
                    directory =>
                        contains(directory, filename) || contains(directory, canonical),
                )
            ) {
                throw new Error("A generated directory must not contain asset inputs.");
            }
            files.add(canonical);
            inputFiles.add(filename);
            inputFiles.add(canonical);
        } catch (error) {
            throw Object.assign(
                new Error(
                    `Asset "${asset}" resolved to "${filename}": ${error.message}`,
                    {
                        cause: error,
                    },
                ),
                { code: "invalid-asset-source", filename },
            );
        }
    }
    return { assets: [...files], inputFiles: [...inputFiles] };
}

exports.validateComponentSources = validateComponentSources;
exports.resolveComponentSources = resolveComponentSources;
exports.prepareComponentTemplate = prepareComponentTemplate;
exports.resolveAssetSources = resolveAssetSources;
