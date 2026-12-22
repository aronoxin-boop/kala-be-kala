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
});

test("rejects malformed iterable input safely", () => {
  assert.equal(validateMediaFiles({ [Symbol.iterator]: 1 }).code, "invalid_input");
});
