import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSearchText } from "../src/features/search/normalize-search-text.js";

test("normalizes Arabic Yeh and Kaf to Persian equivalents", () => {
  assert.equal(normalizeSearchText("سيارات كيا"), "سیارات کیا");
});

test("ignores diacritics and tatweel", () => {
  assert.equal(normalizeSearchText("مُـعاوَضه"), "معاوضه");
});

test("treats Persian and Arabic-Indic digits as searchable English digits", () => {
  assert.equal(normalizeSearchText("مدل ۱۴۰۵"), "مدل 1405");
  assert.equal(normalizeSearchText("مدل ١٤٠٥"), "مدل 1405");
});

test("normalizes ZWNJ and repeated whitespace without changing original data", () => {
  assert.equal(normalizeSearchText("زمین‌کشاورزی   شمال"), "زمینکشاورزی شمال");
});

test("handles nullish and non-string values safely", () => {
  assert.equal(normalizeSearchText(null), "");
  assert.equal(normalizeSearchText(123), "123");
});
