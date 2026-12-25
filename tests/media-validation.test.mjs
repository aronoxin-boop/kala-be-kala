import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_MEDIA_FILE_BYTES,
  MAX_MEDIA_FILES,
  validateMediaFiles,
} from "../src/features/media/validation.js";

const file = (type = "image/jpeg", size = 1024, name = "sample.jpg") => ({ type, size, name });

test("allows an empty selection and valid supported media", () => {
  assert.equal(validateMediaFiles([]).valid, true);
  const files = [file(), file("video/mp4", 2048, "clip.mp4")];
  const result = validateMediaFiles(files);
  assert.equal(result.valid, true);
  assert.deepEqual(result.files, files);
});

test("accepts exactly eight files and rejects a ninth", () => {
  assert.equal(MAX_MEDIA_FILES, 8);
  assert.equal(validateMediaFiles(Array.from({ length: 8 }, () => file())).valid, true);
  assert.equal(validateMediaFiles(Array.from({ length: 9 }, () => file())).code, "too_many_files");
});

test("enforces the 50 MiB per-file boundary", () => {
  assert.equal(MAX_MEDIA_FILE_BYTES, 50 * 1024 * 1024);
  assert.equal(validateMediaFiles([file("video/mp4", MAX_MEDIA_FILE_BYTES)]).valid, true);
  assert.equal(validateMediaFiles([file("video/mp4", MAX_MEDIA_FILE_BYTES + 1)]).code, "unsupported_file");
});

test("rejects empty, unknown, and malformed file metadata", () => {
  assert.equal(validateMediaFiles([file("image/png", 0)]).code, "unsupported_file");
  assert.equal(validateMediaFiles([file("application/pdf", 100)]).code, "unsupported_file");
  assert.equal(validateMediaFiles([{ type: "image/jpeg", size: Number.NaN }]).code, "unsupported_file");
  assert.equal(validateMediaFiles([null]).code, "unsupported_file");
  assert.equal(validateMediaFiles([null]).errors.length, 1);
  assert.match(validateMediaFiles([null]).errors[0], /فرمت پشتیبانی‌نشده/);
});

test("rejects malformed iterable input safely", () => {
  const result = validateMediaFiles({ [Symbol.iterator]: 1 });
  assert.equal(result.code, "invalid_input");
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /انتخاب فایل معتبر نیست/);
});

test("returns a clear user-facing message when the file count exceeds the limit", () => {
  const result = validateMediaFiles(Array.from({ length: 9 }, () => file()));
  assert.equal(result.code, "too_many_files");
  assert.match(result.errors[0], /حداکثر می‌توانی 8 فایل/);
});

test("valid results expose an immutable empty error list", () => {
  const result = validateMediaFiles([file()]);
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
  assert.equal(Object.isFrozen(result.errors), true);
});

test("accepts only filename extensions compatible with the declared media type", () => {
  assert.equal(validateMediaFiles([file("image/jpeg", 1024, "PHOTO.JPEG")]).valid, true);
  assert.equal(validateMediaFiles([file("image/png", 1024, "photo.png")]).valid, true);
  assert.equal(validateMediaFiles([file("video/webm", 1024, "clip.webm")]).valid, true);
  const mismatch = validateMediaFiles([file("image/jpeg", 1024, "photo.png")]);
  assert.equal(mismatch.code, "extension_mismatch");
  assert.match(mismatch.errors[0], /پسوند نام یکی از فایل‌ها/);
  assert.equal(validateMediaFiles([file("video/mp4", 1024, "clip.exe")]).code, "extension_mismatch");
});
