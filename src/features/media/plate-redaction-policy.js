export const VEHICLE_CATEGORY_SLUG = "vehicles";
export const REDACTED_MEDIA_STATUS = "ready_redacted";

/**
 * Public media must fail closed for vehicle listings until a processed,
 * independently verified redacted derivative exists.
 *
 * Non-vehicle categories retain the existing media-delivery behavior.
 */
export function canDeliverPublicListingMedia(
  categorySlug: unknown,
  redactionStatus: unknown = null,
): boolean {
  if (typeof categorySlug !== "string" || categorySlug.length === 0) return false;
  if (categorySlug !== VEHICLE_CATEGORY_SLUG) return true;
  return redactionStatus === REDACTED_MEDIA_STATUS;
}
