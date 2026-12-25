import test from "node:test";
import assert from "node:assert/strict";
import { getMediaPreparationErrorMessage } from "../src/features/media/preparation-errors.js";

test("maps browser storage quota errors to actionable Persian guidance", () => {
  const error = new DOMException("quota exceeded", "QuotaExceededError");
  assert.match(getMediaPreparationErrorMessage(error), /فضای ذخیره‌سازی/);
  assert.match(getMediaPreparationErrorMessage("The quota has been exceeded."), /فضای ذخیره‌سازی/);
});

test("maps memory allocation failures without exposing runtime details", () => {
  const message = getMediaPreparationErrorMessage(new Error("Failed to allocate 4096 bytes"));
  assert.match(message, /حافظه دستگاه/);
  assert.doesNotMatch(message, /4096|allocate/i);
});

test("recognizes legacy quota error codes", () => {
  assert.match(getMediaPreparationErrorMessage({ code: 22 }), /فضای ذخیره‌سازی/);
});

test("uses a safe generic message for unknown errors", () => {
  const message = getMediaPreparationErrorMessage(new Error("internal path /private/user/file"));
  assert.match(message, /آماده‌سازی این فایل/);
  assert.doesNotMatch(message, /private|internal path/);
});
