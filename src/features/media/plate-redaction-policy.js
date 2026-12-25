export const VEHICLE_CATEGORY_SLUG = "vehicles";
export const REDACTED_MEDIA_STATUS = "ready_redacted";

const PUBLIC_MEDIA_CATEGORY_SLUGS = new Set([
  "real-estate",
  VEHICLE_CATEGORY_SLUG,
  "digital",
  "home-appliances",
  "agriculture-industry",
  "business",
  "other",
]);

/**
 * Public media is fail-closed for unknown categories and for vehicle listings
 * until an independently verified redacted derivative exists.
 */
export function canDeliverPublicListingMedia(
  categorySlug,
  redactionStatus = null,
) {
  if (
    typeof categorySlug !== "string" ||
    !PUBLIC_MEDIA_CATEGORY_SLUGS.has(categorySlug)
  ) return false;

  if (categorySlug === VEHICLE_CATEGORY_SLUG) {
    return redactionStatus === REDACTED_MEDIA_STATUS;
  }

  return true;
}
