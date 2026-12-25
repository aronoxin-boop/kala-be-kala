import test from "node:test";
import assert from "node:assert/strict";
import { serializeListingForm } from "../src/app/listing-form-adapter.js";

function makeForm(overrides = {}) {
  const values = {
    "#adTitle": "  معاوضه خودرو با زمین  ",
    "#adCategory": "ملک و زمین",
    "#adProvince": " خوزستان ",
    "#adCity": "اهواز",
    "#adOffered": "خودروی سواری",
    "#cashDirection": "pay",
    "#cashAmount": "250000",
    "#adDescription": " توضیحات ",
    "#mediaFiles": { files: [{ name: "photo.jpg" }, { name: "clip.mp4" }] },
    ...overrides,
  };
  return {
    querySelector(selector) {
      if (!(selector in values)) return null;
      const value = values[selector];
      return typeof value === "string" ? { value } : value;
    },
    querySelectorAll(selector) {
      return selector === ".wanted-input"
        ? [{ value: " زمین کشاورزی " }, { value: " " }, { value: "واحد مسکونی" }]
        : [];
    },
  };
}

test("maps form fields to the listing domain contract and trims user text", () => {
  const input = serializeListingForm(makeForm());
  assert.equal(input.title, "معاوضه خودرو با زمین");
  assert.equal(input.province, "خوزستان");
  assert.deepEqual(input.wants, ["زمین کشاورزی", "واحد مسکونی"]);
  assert.equal(input.cashDirection, "pay");
  assert.equal(input.cashAmount, "250000");
  assert.equal(input.files.length, 2);
  assert.ok(Object.isFrozen(input));
  assert.ok(Object.isFrozen(input.wants));
  assert.ok(Object.isFrozen(input.files));
});

test("normalizes the amount to null when no cash difference is selected", () => {
  const input = serializeListingForm(makeForm({
    "#cashDirection": "none",
    "#cashAmount": "should be ignored",
  }));
  assert.equal(input.cashAmount, null);
});

test("keeps an empty amount for validation when cash difference is required", () => {
  const input = serializeListingForm(makeForm({
    "#cashDirection": "receive",
    "#cashAmount": "",
  }));
  assert.equal(input.cashAmount, "");
});

test("rejects a missing form or required field instead of silently creating partial data", () => {
  assert.throws(() => serializeListingForm(null), /form element is required/);
  const form = makeForm();
  const broken = {
    ...form,
    querySelector(selector) {
      return selector === "#adCity" ? null : form.querySelector(selector);
    },
  };
  assert.throws(() => serializeListingForm(broken), /#adCity/);
});

test("serializes only active category-specific attribute controls", () => {
  const form = makeForm({ "#adCategory": "خودرو" });
  const original = form.querySelector;
  form.querySelector = selector => {
    if (selector === '[data-category-attribute="make"]') return { value: " پژو " };
    if (selector === '[data-category-attribute="year"]') return { value: "۱۳۹۸" };
    if (selector === '[data-category-attribute="property_type"]') return { value: "land" };
    return original(selector);
  };
  const input = serializeListingForm(form);
  assert.deepEqual(input.categoryAttributes, { make: "پژو", year: "۱۳۹۸" });
});


test("serializes the prepared media queue when provided by the form controller", () => {
  const prepared = [{ name: "normalized.webp" }, { name: "clip.mp4" }];
  const input = serializeListingForm(makeForm(), { files: prepared });
  assert.deepEqual(input.files, prepared);
});
