import test from "node:test";
import assert from "node:assert/strict";
import { isValidIranianMobile, normalizeIranianMobile, normalizeIranianOtp } from "../src/services/iranian-phone.js";

test("normalizes common Iranian mobile formats to E.164", () => {
  for (const input of [
    "09123456789",
    "+989123456789",
    "989123456789",
    "00989123456789",
    "۰۹۱۲۳۴۵۶۷۸۹",
    "٠٩١٢٣٤٥٦٧٨٩",
    "0912 345 6789",
    "(0912) 345-6789",
  ]) {
    assert.equal(normalizeIranianMobile(input), "+989123456789", input);
  }
});

test("rejects foreign, landline, malformed and ambiguous numbers", () => {
  for (const input of [
    "02112345678",
    "+12025550123",
    "0912345678",
    "091234567890",
    "00972123456789",
    "++989123456789",
    "phone 09123456789",
    "",
    null,
    9123456789,
  ]) {
    assert.equal(normalizeIranianMobile(input), null, String(input));
  }
});

test("validity helper agrees with normalization", () => {
  assert.equal(isValidIranianMobile("۰۹۱۲۳۴۵۶۷۸۹"), true);
  assert.equal(isValidIranianMobile("02112345678"), false);
});

test("normalizes six-digit OTP entered with Persian and Arabic numerals", () => {
  assert.equal(normalizeIranianOtp("۱۲۳۴۵۶"), "123456");
  assert.equal(normalizeIranianOtp("١٢٣٤٥٦"), "123456");
  assert.equal(normalizeIranianOtp("12345"), null);
  assert.equal(normalizeIranianOtp("12ab56"), null);
});
