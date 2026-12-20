declare module "@microsoft/fast-test-harness/vite.config.mjs" {
    export interface SourceComponent {
        /** Custom-element name, also used to name the generated modules. */
        tagName: string;
        /** Config-relative HTML file or public package-export specifier. */
        template: string;
        /** Explicit upstream publisher; descendants are never renamed. */
        sourceTagName?: string;
        /** Remove one standalone {{identifier}} text binding; requires stylesheet. */
        stylePlaceholder?: string;
        /** Optional exact CSS file path, relative to the Vite config file. */
        stylesheet?: string;
        /** Module exporting the element class, relative to the Vite config file. */
        clientModule: string;
        /** Named class export used for template binding checks. */
        className: string;
        /** Dedicated generated-output directory, relative to the Vite config file. */
        generated: string;
    }

    export type HarnessConfig = import("vite").UserConfig & {
        /** Explicit component inputs. Omit or pass an empty array to disable generation. */
        components?: SourceComponent[];
        /** Exact config-relative files eligible for shared CSS asset processing. */
        assets?: string[];
        css?: import("vite").UserConfig["css"] & {
            /** Flatten only declared local CSS imports. Defaults to false. */
            inlineImports?: boolean;
        };
    };

    /** Preserve the harness defaults and optionally enable automatic source generation. */
    export function createHarnessConfig(
        options?: HarnessConfig,
    ): import("vite").UserConfig;

    const config: import("vite").UserConfig;
    export default config;
}

declare module "virtual:fast-component-template/*" {
    /** Prepared HTML for the configured tag, shared with client generation. */
    export const template: string;
}
