import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_MEDIA_FILE_BYTES,
  MAX_MEDIA_TOTAL_BYTES,
  MAX_MEDIA_FILES,
  MEDIA_ACCEPT,
  getMediaKind,
  validateMediaFiles,
} from "../src/features/media/validation.js";

const file = (type = "image/jpeg", size = 1024, name = type.startsWith("video/") ? "sample.mp4" : type.startsWith("image/") ? "sample.jpg" : "sample.bin") => ({ type, size, name });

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
  assert.equal(validateMediaFiles([file("image/png", 0, "empty.png")]).code, "unsupported_file");
  assert.equal(validateMediaFiles([file("application/pdf", 100, "sample.pdf")]).code, "unsupported_file");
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
  assert.equal(validateMediaFiles([file("video/mp4", 1024, "clip.exe")]).code, "unsupported_file");
});

test("accepts common phone photo formats including HEIC, HEIF, AVIF and RAW DNG", () => {
  const cases = [
    ["image/heic", "photo.heic"],
    ["image/heif", "photo.heif"],
    ["image/avif", "photo.avif"],
    ["image/x-adobe-dng", "photo.dng"],
    ["image/tiff", "photo.dng"],
    ["image/tiff", "photo.tiff"],
  ];
  for (const [type, name] of cases) {
    const candidate = file(type, 2048, name);
    assert.equal(validateMediaFiles([candidate]).valid, true, name);
    assert.equal(getMediaKind(candidate), "image", name);
  }
});

test("accepts common mobile video containers and identifies them as video", () => {
  const cases = [
    ["video/quicktime", "clip.mov"],
    ["video/3gpp", "clip.3gp"],
    ["video/3gpp2", "clip.3g2"],
    ["video/x-m4v", "clip.m4v"],
  ];
  for (const [type, name] of cases) {
    const candidate = file(type, 2048, name);
    assert.equal(validateMediaFiles([candidate]).valid, true, name);
    assert.equal(getMediaKind(candidate), "video", name);
  }
});

test("uses a known filename extension when a mobile browser omits the MIME type", () => {
  const candidate = file("", 2048, "photo.heic");
  assert.equal(validateMediaFiles([candidate]).valid, true);
  assert.equal(getMediaKind(candidate), "image");
  assert.ok(MEDIA_ACCEPT.includes("image/heic"));
  assert.ok(MEDIA_ACCEPT.includes(".mov"));
});

test("rejects mismatched image and video types even when the extension is allowed", () => {
  assert.equal(validateMediaFiles([file("video/quicktime", 2048, "photo.heic")]).valid, false);
  assert.equal(validateMediaFiles([file("image/heic", 2048, "clip.mov")]).valid, false);
});


test("enforces the 120 MiB aggregate media boundary", () => {
  assert.equal(MAX_MEDIA_TOTAL_BYTES, 120 * 1024 * 1024);
  const within = [file("video/mp4", 50 * 1024 * 1024, "a.mp4"), file("video/mp4", 50 * 1024 * 1024, "b.mp4"), file("video/mp4", 20 * 1024 * 1024, "c.mp4")];
  assert.equal(validateMediaFiles(within).valid, true);
  const over = [...within, file("image/jpeg", 1, "d.jpg")];
  assert.equal(validateMediaFiles(over).code, "too_many_bytes");
  assert.match(validateMediaFiles(over).errors[0], /۱۲۰ مگابایت/);
});
