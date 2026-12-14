import type { TypeContract } from "./wasm/convert/microsoft_fast_convert.js";

/** Component metadata currently consumed by build-time tooling. */
export interface ComponentMetadata {
    tagName: string;
    typeContract: TypeContract;
}

/**
 * Normalize CEM custom elements into component metadata keyed by tag name.
 * Unresolved types remain unknown. No modules or component code are evaluated.
 * Field presence stays unknown where CEM cannot prove it.
 * Recognized type text must explicitly include null/undefined; normalize other dialects.
 * Normalization does not verify component initialization or lifetime guarantees.
 */
export function componentMetadataFromCem(
    manifest: unknown,
): Record<string, ComponentMetadata>;
