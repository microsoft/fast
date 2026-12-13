import type { TypeContract } from "./wasm/convert/microsoft_fast_convert.js";

/** Component metadata currently consumed by build-time tooling. */
export interface ComponentMetadata {
    tagName: string;
    typeContract: TypeContract;
}

/**
 * Normalize CEM custom elements into component metadata keyed by tag name.
 * Unresolved types remain unknown. No modules or component code are evaluated.
 * CEM cannot prove field presence; supply application guarantees in type contracts.
 * Recognized type text must explicitly include null/undefined; normalize other dialects.
 * The result does not opt in to trusting the contract.
 */
export function componentMetadataFromCem(
    manifest: unknown,
): Record<string, ComponentMetadata>;
