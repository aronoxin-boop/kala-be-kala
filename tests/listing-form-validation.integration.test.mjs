import test from "node:test";
import assert from "node:assert/strict";
import { serializeListingForm } from "../src/app/listing-form-adapter.js";
import { validateListingDraft } from "../src/features/listings/validation.js";

function makeForm(overrides = {}, wants = [" زمین کشاورزی "], files = []) {
  const values = {
    "#adTitle": "معاوضه خودرو با زمین",
    "#adCategory": "ملک و زمین",
    "#adProvince": "خوزستان",
    "#adCity": "اهواز",
    "#adOffered": "خودروی سواری",
    "#cashDirection": "pay",
    "#cashAmount": "250000",
    "#adDescription": "توضیحات نمونه",
    "#mediaFiles": { files },
    ...overrides,
  };

  return {
    querySelector(selector) {
      if (!(selector in values)) return null;
      const value = values[selector];
      return typeof value === "string" ? { value } : value;
    },
    querySelectorAll(selector) {
      return selector === ".wanted-input" ? wants.map((value) => ({ value })) : [];
    },
  };
}

test("the actual form adapter output passes the shared listing validation contract", () => {
  const form = makeForm({}, [" زمین کشاورزی ", "واحد مسکونی"], [
    { type: "image/jpeg", size: 1024, name: "photo.jpg" },
  ]);
  const result = validateListingDraft(serializeListingForm(form));

  assert.equal(result.valid, true);
  assert.equal(result.value.title, "معاوضه خودرو با زمین");
  assert.deepEqual(result.value.wants, ["زمین کشاورزی", "واحد مسکونی"]);
  assert.equal(result.value.cashDirection, "pay");
  assert.equal(result.value.cashAmount, 250000);
  assert.equal(result.value.files.length, 1);
});

test("the shared validation reports missing barter wants from serialized form data", () => {
  const result = validateListingDraft(serializeListingForm(makeForm({}, ["  "])));

  assert.equal(result.valid, false);
  assert.match(result.errors.wants, /بین ۱ تا ۵ خواسته/);
});

test("the shared validation rejects missing cash amount and unsupported media from the form", () => {
  const form = makeForm(
    { "#cashAmount": "" },
    ["زمین کشاورزی"],
    [{ type: "image/svg+xml", size: 2048, name: "unsafe.svg" }],
  );
  const result = validateListingDraft(serializeListingForm(form));

  assert.equal(result.valid, false);
  assert.ok(result.errors.cashAmount);
  assert.ok(result.errors.media);
});
