import type { BindingSchema } from "./wasm/convert/microsoft_fast_convert.js";

/**
 * Adapt one CEM custom element's public instance fields to a generic binding contract.
 * Unresolved types remain unknown. No modules or component code are evaluated.
 * CEM cannot prove field presence; supply requiredness in the returned generic schema.
 * Recognized type text must explicitly include null/undefined; normalize other dialects.
 * The result does not opt in to trusting the contract.
 */
export function bindingSchemaFromCem(manifest: unknown, tagName: string): BindingSchema;
