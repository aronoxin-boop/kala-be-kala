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

test("non-vehicle categories keep the existing public media behavior", () => {
  for (const slug of ["real-estate", "digital", "home-appliances", "agriculture-industry", "business", "other"]) {
    assert.equal(canDeliverPublicListingMedia(slug), true, slug);
  }
});

test("unknown category fails closed", () => {
  assert.equal(canDeliverPublicListingMedia(null), false);
  assert.equal(canDeliverPublicListingMedia(""), false);
  assert.equal(canDeliverPublicListingMedia(undefined), false);
});
