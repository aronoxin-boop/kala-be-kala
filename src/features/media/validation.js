const ALLOWED_MEDIA_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "video/webm",
]);

const EXTENSIONS_BY_TYPE = Object.freeze({
  "image/jpeg": new Set(["jpg", "jpeg"]),
  "image/png": new Set(["png"]),
  "image/webp": new Set(["webp"]),
  "video/mp4": new Set(["mp4"]),
  "video/webm": new Set(["webm"]),
});

export const MAX_MEDIA_FILES = 8;
export const MAX_MEDIA_FILE_BYTES = 50 * 1024 * 1024;

const ERROR_MESSAGES = Object.freeze({
  invalid_input: "انتخاب فایل معتبر نیست؛ دوباره تلاش کن.",
  too_many_files: `حداکثر می‌توانی ${MAX_MEDIA_FILES} فایل انتخاب کنی.`,
  unsupported_file: "یکی از فایل‌ها فرمت پشتیبانی‌نشده، اندازه نامعتبر یا حجم بیشتر از ۵۰ مگابایت دارد.",
  extension_mismatch: "پسوند نام یکی از فایل‌ها با نوع اعلام‌شده آن سازگار نیست.",
});

function invalid(code) {
  return Object.freeze({
    valid: false,
    code,
    files: Object.freeze([]),
    errors: Object.freeze([ERROR_MESSAGES[code]]),
  });
}

/**
 * Browser-side preflight only. The server must independently inspect file
 * signatures, ownership, quota, and Storage metadata before finalization.
 */
export function validateMediaFiles(input) {
  let files;
  try {
    files = Array.from(input ?? []);
  } catch {
    return invalid("invalid_input");
  }

  if (files.length > MAX_MEDIA_FILES) return invalid("too_many_files");

  for (const file of files) {
    if (!file || typeof file !== "object"
      || !ALLOWED_MEDIA_TYPES.has(file.type)
      || !Number.isSafeInteger(file.size)
      || file.size <= 0
      || file.size > MAX_MEDIA_FILE_BYTES) {
      return invalid("unsupported_file");
    }

    const extension = typeof file.name === "string"
      ? file.name.split(".").pop()?.toLowerCase()
      : "";
    if (!EXTENSIONS_BY_TYPE[file.type].has(extension)) {
      return invalid("extension_mismatch");
    }
  }

  return Object.freeze({
    valid: true,
    code: null,
    files: Object.freeze(files),
    errors: Object.freeze([]),
  });
}
