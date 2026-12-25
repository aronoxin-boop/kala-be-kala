import test from "node:test";
import assert from "node:assert/strict";
import {
  canDeliverPublicListingMedia,
  REDACTED_MEDIA_STATUS,
  VEHICLE_CATEGORY_SLUG,
} from "../src/features/media/plate-redaction-policy.js";

test("vehicle media is blocked until a verified redacted derivative is ready", () => {
  assert.equal(canDeliverPublicListingMedia(VEHICLE_CATEGORY_SLUG), false);
  assert.equal(canDeliverPublicListingMedia(VEHICLE_CATEGORY_SLUG, "uploaded_private"), false);
  assert.equal(canDeliverPublicListingMedia(VEHICLE_CATEGORY_SLUG, "processing"), false);
  assert.equal(canDeliverPublicListingMedia(VEHICLE_CATEGORY_SLUG, "needs_review"), false);
  assert.equal(canDeliverPublicListingMedia(VEHICLE_CATEGORY_SLUG, "failed"), false);
  assert.equal(canDeliverPublicListingMedia(VEHICLE_CATEGORY_SLUG, REDACTED_MEDIA_STATUS), true);
});

test("only explicitly supported non-vehicle categories retain public media behavior", () => {
  for (const slug of ["real-estate", "digital", "home-appliances", "agriculture-industry", "business", "other"]) {
    assert.equal(canDeliverPublicListingMedia(slug), true, slug);
  }
});

test("unknown, malformed, and unconfigured categories fail closed", () => {
  for (const slug of [null, "", undefined, "vehicles-old", "unknown", "VEHICLES", "   "]) {
    assert.equal(canDeliverPublicListingMedia(slug), false, String(slug));
  }
});
