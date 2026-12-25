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
  const validFile = { type: "image/webp", size: 1024 };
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
  const validFile = { type: "image/jpeg", size: 1024 };
  assert.deepEqual(validateMediaFiles([validFile]), {
    valid: true,
    errors: [],
    files: [validFile],
  });
  assert.equal(validateMediaFiles(Array(9).fill(validFile)).valid, false);
  assert.ok(validateMediaFiles(Array(9).fill(validFile)).errors.length > 0);
  assert.equal(validateMediaFiles({ [Symbol.iterator]: 1 }).valid, false);
});
