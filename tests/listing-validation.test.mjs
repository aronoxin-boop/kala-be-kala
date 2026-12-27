import test from "node:test";
import assert from "node:assert/strict";
import {
  LISTING_CATEGORIES,
  MEDIA_LIMITS,
  validateListingDraft,
  validateMediaFiles,
} from "../src/features/listings/validation.js";

const validDraft = {
  title: "معاوضه خودرو با زمین",
  category: LISTING_CATEGORIES[0],
  province: "خوزستان",
  city: "اهواز",
  offeredItem: "خودروی سواری",
  wants: ["زمین کشاورزی", "واحد مسکونی"],
  description: "توضیحات نمونه",
  cashDirection: "none",
};

test("accepts a complete barter listing with multiple wants", () => {
  const result = validateListingDraft(validDraft);
  assert.equal(result.valid, true);
  assert.deepEqual(result.value.wants, validDraft.wants);
});

test("rejects missing wants and unsupported categories", () => {
  const result = validateListingDraft({ ...validDraft, wants: [], category: "نامعتبر" });
  assert.equal(result.valid, false);
  assert.ok(result.errors.wants);
  assert.ok(result.errors.category);
});

test("requires a positive safe integer for cash difference", () => {
  assert.equal(validateListingDraft({ ...validDraft, cashDirection: "pay", cashAmount: 0 }).valid, false);
  assert.equal(validateListingDraft({ ...validDraft, cashDirection: "receive", cashAmount: 125000 }).valid, true);
  assert.equal(validateListingDraft({ ...validDraft, cashDirection: "pay", cashAmount: 1.5 }).valid, false);
  assert.equal(validateListingDraft({ ...validDraft, cashDirection: "pay", cashAmount: "0x10" }).valid, false);
  assert.equal(validateListingDraft({ ...validDraft, cashDirection: "pay", cashAmount: "1e3" }).valid, false);
  assert.equal(validateListingDraft({ ...validDraft, cashDirection: "pay", cashAmount: "125000" }).valid, true);
});

test("enforces file count, MIME type and per-file size", () => {
  const validFile = { name: "valid.webp", type: "image/webp", size: 1024 };
  assert.equal(validateMediaFiles([validFile]).valid, true);
  assert.equal(validateMediaFiles(Array(9).fill(validFile)).valid, false);
  assert.equal(validateMediaFiles([{ type: "image/svg+xml", size: 100 }]).valid, false);
  assert.equal(validateMediaFiles([{ type: "video/mp4", size: MEDIA_LIMITS.maxBytesPerFile + 1 }]).valid, false);
});

test("trims text and rejects overlong fields", () => {
  const result = validateListingDraft({ ...validDraft, title: "  تست معاوضه  ", description: "x".repeat(3001) });
  assert.equal(result.value.title, "تست معاوضه");
  assert.ok(result.errors.description);
});

test("uses the shared media preflight contract and fails closed on malformed input", () => {
  const validFile = { name: "valid.jpg", type: "image/jpeg", size: 1024 };
  assert.deepEqual(validateMediaFiles([validFile]), {
    valid: true,
    errors: [],
    files: [validFile],
  });
  assert.equal(validateMediaFiles(Array(9).fill(validFile)).valid, false);
  assert.ok(validateMediaFiles(Array(9).fill(validFile)).errors.length > 0);
  assert.equal(validateMediaFiles({ [Symbol.iterator]: 1 }).valid, false);
});

test("validates optional category attributes against the selected category schema", () => {
  const valid = validateListingDraft({
    ...validDraft,
    category: "خودرو",
    categoryAttributes: { make: "پژو", model: "۲۰۶", year: "۱۳۹۸", gearbox: "manual" },
  });
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.value.categoryAttributes, {
    make: "پژو",
    model: "۲۰۶",
    year: 1398,
    gearbox: "manual",
  });
});

test("rejects out-of-range numbers, unknown fields and invalid select options", () => {
  const invalid = validateListingDraft({
    ...validDraft,
    category: "خودرو",
    categoryAttributes: { year: "1200", gearbox: "spaceship", private_note: "not allowed" },
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.categoryAttributes.year);
  assert.ok(invalid.errors.categoryAttributes.gearbox);
  assert.ok(invalid.errors.categoryAttributes.private_note);
});

test("category-specific attributes remain optional and do not leak across categories", () => {
  const empty = validateListingDraft({ ...validDraft, category: "خودرو" });
  assert.equal(empty.valid, true);
  assert.deepEqual(empty.value.categoryAttributes, {});
  const mismatch = validateListingDraft({
    ...validDraft,
    category: "خودرو",
    categoryAttributes: { property_type: "land" },
  });
  assert.equal(mismatch.valid, false);
});
