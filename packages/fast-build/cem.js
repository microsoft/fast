/**
 * @param {unknown} manifest
 * @returns {Record<string, import("./cem.js").ComponentMetadata>}
 */
function componentMetadataFromCem(manifest) {
    if (!manifest || !Array.isArray(manifest.modules)) {
        throw new Error("A CEM manifest must contain a modules array.");
    }
    const modules = new Map();
    const declarations = [];
    let remainingTypes = 4096;
    for (const module of manifest.modules) {
        if (typeof module?.path !== "string" || modules.has(module.path)) {
            throw new Error("CEM modules require unique paths.");
        }
        modules.set(module.path, module);
        for (const declaration of module.declarations || []) {
            declarations.push({ declaration, module });
        }
    }

    function resolve(reference, module) {
        if (!reference || reference.package !== undefined) return undefined;
        const owner =
            reference.module === undefined ? module : modules.get(reference.module);
        const matches = declarations.filter(
            record =>
                record.module === owner && record.declaration.name === reference.name,
        );
        return matches.length === 1 ? matches[0] : undefined;
    }

    function objectType(record, seen) {
        const properties = Object.create(null);
        for (const member of record.declaration.members || []) {
            if (remainingTypes <= 0) break;
            if (
                member.kind !== "field" ||
                member.static ||
                (member.privacy && member.privacy !== "public") ||
                typeof member.name !== "string"
            )
                continue;
            const value = type(
                member.type?.text,
                member.type?.references || [],
                record.module,
                seen,
            ) || { type: "unknown" };
            // Standard CEM fields do not encode requiredness separately from their type.
            if (value.optional === false) delete value.optional;
            if (member.default !== undefined) value.default = member.default;
            properties[member.name] = Object.hasOwn(properties, member.name)
                ? { type: "unknown" }
                : value;
        }
        return { type: "object", nullable: false, optional: false, properties };
    }

    function type(text, references, module, seen) {
        if (remainingTypes-- <= 0 || typeof text !== "string" || seen.size >= 32) {
            return { type: "unknown" };
        }
        text = text.trim();
        const union = splitUnion(text);
        if (!union) return undefined;
        if (union.length > 1) {
            const values = union.filter(part => part !== "null" && part !== "undefined");
            const types = values.map(value => type(value, references, module, seen));
            if (types.some(value => !value)) return undefined;
            if (values.length !== 1) return { type: "unknown" };
            const [value] = types;
            return {
                ...value,
                nullable: value.nullable === true || union.includes("null"),
                optional: value.optional === true || union.includes("undefined"),
            };
        }
        if (text.startsWith("(") && text.endsWith(")")) {
            return type(text.slice(1, -1), references, module, new Set([...seen, text]));
        }
        const array = /^(?:Array|ReadonlyArray)<(.+)>$/.exec(text);
        if (text.endsWith("[]") || array) {
            const items = type(
                array ? array[1] : text.slice(0, -2),
                references,
                module,
                new Set([...seen, text]),
            );
            if (!items) return undefined;
            return {
                type: "array",
                nullable: false,
                optional: false,
                items,
            };
        }
        if (["string", "number", "boolean", "object"].includes(text)) {
            return { type: text, nullable: false, optional: false };
        }
        if (!/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(text)) return undefined;
        const refs = references.filter(reference => reference.name === text);
        const record = refs.length === 1 ? resolve(refs[0], module) : undefined;
        if (!record || seen.has(record) || record.declaration.kind !== "class") {
            return { type: "unknown" };
        }
        return objectType(record, new Set([...seen, record]));
    }

    const components = new Map();
    function register(tagName, record) {
        if (typeof tagName !== "string" || !tagName) {
            throw new Error("CEM custom elements require a tag name.");
        }
        if (!record || record.declaration.kind !== "class") {
            throw new Error(`CEM cannot resolve a local class for "${tagName}".`);
        }
        if (components.has(tagName) && components.get(tagName) !== record) {
            throw new Error(
                `CEM must identify exactly one local declaration for "${tagName}".`,
            );
        }
        components.set(tagName, record);
    }
    for (const record of declarations) {
        if (record.declaration.tagName !== undefined) {
            register(record.declaration.tagName, record);
        }
    }
    for (const module of modules.values()) {
        for (const exported of module.exports || []) {
            if (exported.kind === "custom-element-definition") {
                const record = resolve(exported.declaration, module);
                register(exported.name, record);
            }
        }
    }
    return Object.fromEntries(
        [...components].map(([tagName, record]) => {
            return [
                tagName,
                { tagName, typeContract: objectType(record, new Set([record])) },
            ];
        }),
    );
}

function splitUnion(text) {
    const parts = [];
    const stack = [];
    let start = 0;
    for (let index = 0; index < text.length; index++) {
        const character = text[index];
        if ("(<[".includes(character)) {
            stack.push(character);
        } else if (")>]".includes(character)) {
            if (stack.pop() !== { ")": "(", ">": "<", "]": "[" }[character])
                return undefined;
        } else if (character === "|" && stack.length === 0) {
            parts.push(text.slice(start, index).trim());
            start = index + 1;
        }
    }
    if (stack.length) return undefined;
    parts.push(text.slice(start).trim());
    return parts.every(Boolean) ? parts : undefined;
}

module.exports = { componentMetadataFromCem };
