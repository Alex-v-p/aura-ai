export const EXPERIMENT_VARIANT_MIN = 2;
export const EXPERIMENT_VARIANT_MAX = 16;
export const PROMOTION_CONFIRMATION = 'PROMOTE_IMMUTABLE_BASELINE';

export function hasValidExperimentVariants(variants: ReadonlyArray<{ readonly variantId: string }>): boolean {
  const ids = variants.map((variant) => variant.variantId);
  return ids.length >= EXPERIMENT_VARIANT_MIN && ids.length <= EXPERIMENT_VARIANT_MAX && ids.every((value) => /^[A-Za-z0-9._-]{1,64}$/.test(value)) && new Set(ids).size === ids.length;
}

/** Variant ("version name") ids the API accepts: short, no spaces. */
export const VARIANT_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * What the owner types in the "Make baseline" dialog (OBS-Q-25). A match is sent as the exact
 * API confirmation `PROMOTION_CONFIRMATION`, which stays the header value the service checks.
 */
export const PROMOTION_TYPED_PHRASE = 'make baseline';

export function promotionPhraseMatches(typed: string): boolean {
  return typed.trim().toLowerCase() === PROMOTION_TYPED_PHRASE;
}
