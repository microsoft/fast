import { defineConfig, mergeConfig } from "vite";
import { sourceGenerationPlugin } from "./source-generation.mjs";

const PORT = process.env.PORT ? Number(process.env.PORT) : 3278;

const config = defineConfig({
    clearScreen: false,
    resolve: {
        conditions: ["test"],
    },
    server: {
        port: PORT,
        strictPort: true,
        debug: true,
    },
    esbuild: {
        tsconfigRaw: {
            compilerOptions: {
                // Needed for FAST's observable system
                useDefineForClassFields: false,
                experimentalDecorators: true,
            },
        },
    },
    build: {
        outDir: "./dist",
        minify: false,
        sourcemap: true,
    },
    optimizeDeps: {
        exclude: ["@microsoft/fast-element"],
    },
    preview: {
        port: PORT,
    },
});

/**
 * Extend the harness defaults, optionally generating TypeScript from HTML and CSS.
 */
export function createHarnessConfig(options = {}) {
    const { components, assets, css, ...viteOptions } = options;
    if (Object.hasOwn(options, "sources")) {
        throw new Error("Configure components directly instead of sources.");
    }
    if (Object.hasOwn(options, "inlineImports")) {
        throw new Error(
            "Top-level inlineImports is not supported; use css.inlineImports.",
        );
    }
    if (css !== undefined && (!css || typeof css !== "object" || Array.isArray(css))) {
        throw new Error("css must be an object.");
    }
    const { inlineImports, ...viteCss } = css ?? {};
    if (css !== undefined) {
        viteOptions.css = viteCss;
    }
    if (components !== undefined && !Array.isArray(components)) {
        throw new Error("components must be an array.");
    }
    if (
        assets !== undefined &&
        (!Array.isArray(assets) ||
            assets.some(asset => typeof asset !== "string" || !asset))
    ) {
        throw new Error("assets must be an array of nonempty file paths.");
    }
    if (inlineImports !== undefined && typeof inlineImports !== "boolean") {
        throw new Error("css.inlineImports must be a boolean.");
    }
    if ((assets !== undefined || inlineImports !== undefined) && !components?.length) {
        throw new Error("Asset processing requires configured components.");
    }
    if (inlineImports && assets === undefined) {
        throw new Error("css.inlineImports requires an explicit assets array.");
    }
    return mergeConfig(
        config,
        components?.length
            ? mergeConfig(viteOptions, {
                  plugins: [
                      sourceGenerationPlugin(components, {
                          assets,
                          css: { inlineImports },
                      }),
                  ],
              })
            : viteOptions,
    );
}

export default config;
