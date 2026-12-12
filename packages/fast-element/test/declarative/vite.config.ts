import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, normalizePath } from "vite";

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(__dirname, "fixtures");
const packageName = "@microsoft/fast-element";
const packageRoot = join(__dirname, "../..");
const distRoot = `${normalizePath(join(packageRoot, "dist/esm"))}/`;
const sourceRoot = `${normalizePath(join(packageRoot, "src"))}/`;
const convertedRoot = normalizePath(join(packageRoot, "temp/converted-templates"));
const convertedTemplateId = "\0fast-converted-fixture-template";

function discoverFixtureInputs(): Record<string, string> {
    const inputs: Record<string, string> = {
        index: join(__dirname, "index.html"),
    };

    for (const category of readdirSync(fixturesDir, { withFileTypes: true })) {
        if (!category.isDirectory()) {
            continue;
        }

        const categoryDir = join(fixturesDir, category.name);

        for (const fixture of readdirSync(categoryDir, { withFileTypes: true })) {
            if (!fixture.isDirectory()) {
                continue;
            }

            const key = `${category.name}/${fixture.name}`;
            inputs[key] = join(categoryDir, fixture.name, "index.html");
        }
    }

    return inputs;
}

export default defineConfig({
    plugins: [
        {
            name: "fast-element-source",
            enforce: "pre",
            async resolveId(id, importer) {
                if (
                    process.env.FAST_TEMPLATE_MODE === "converted" &&
                    id === `${packageName}/declarative.js` &&
                    importer?.startsWith(normalizePath(fixturesDir))
                ) {
                    return convertedTemplateId;
                }
                if (id !== packageName && !id.startsWith(`${packageName}/`)) {
                    return;
                }

                const resolved = await this.resolve(id, importer, { skipSelf: true });
                const resolvedPath = resolved && normalizePath(resolved.id);

                if (
                    !resolvedPath?.startsWith(distRoot) ||
                    !resolvedPath.endsWith(".js")
                ) {
                    return;
                }

                const sourcePath = resolvedPath.slice(distRoot.length, -".js".length);
                return `${sourceRoot}${sourcePath}.ts`;
            },
            load(id) {
                if (id !== convertedTemplateId) {
                    return;
                }
                return `
                    import { declarativeTemplate as original } from ${JSON.stringify(`${sourceRoot}declarative/template.ts`)};
                    export function declarativeTemplate() {
                        const resolve = original();
                        return async definition => {
                            await resolve(definition);
                            const fixture = location.pathname.replace(/^\\/fixtures\\//, "").replace(/\\/(?:index\\.html)?$/, "");
                            const { template } = await import(/* @vite-ignore */ ${JSON.stringify(`/@fs${convertedRoot}/`)} + fixture + "/" + definition.name + ".ts");
                            (globalThis.convertedTemplateNames ??= []).push(definition.name);
                            return template;
                        };
                    }
                `;
            },
        },
        {
            name: "html-toc",
            transformIndexHtml(html) {
                const inputs = discoverFixtureInputs();
                const toc = Object.keys(inputs)
                    .filter(key => key !== "index")
                    .sort()
                    .map(key => `<li><a href="/fixtures/${key}/">${key}</a></li>`)
                    .join("");

                return html.replace("<!--TOC-->", toc);
            },
        },
    ],
    build: {
        rollupOptions: {
            input: discoverFixtureInputs(),
        },
    },
});
