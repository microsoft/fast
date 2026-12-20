import type { AssetSourceOptions } from "./component-sources.js";

export interface CssProcessingOptions extends AssetSourceOptions {
    /** Exact config-relative files eligible for processing. Unlisted URLs are unchanged. */
    assets?: readonly string[];
    css?: {
        /** Flatten only listed imports. Defaults to false; unsafe base/order changes fail. */
        inlineImports?: boolean;
    };
}

export interface CssAssetDiagnostic {
    code: string;
    message: string;
    filename: string;
    line: number;
    column: number;
    url?: string;
    importChain?: string[];
}

export interface CssAssetError extends Error, CssAssetDiagnostic {
    cause?: unknown;
}

export interface ProcessedStylesheet {
    css: string;
    /** The entry stylesheet and used assets, including lexical/canonical aliases. */
    inputFiles: string[];
    warnings: CssAssetDiagnostic[];
}

/** Load UTF-8 CSS and inline eligible, explicitly declared local image/font assets. */
export function processStylesheet(
    stylesheet: string,
    options: CssProcessingOptions,
): Promise<ProcessedStylesheet>;
