const ALLOWED_MEDIA_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "video/webm",
]);

export const MAX_MEDIA_FILES = 8;
export const MAX_MEDIA_FILE_BYTES = 50 * 1024 * 1024;

const ERROR_MESSAGES = Object.freeze({
  invalid_input: "انتخاب فایل معتبر نیست؛ دوباره تلاش کن.",
  too_many_files: `حداکثر می‌توانی ${MAX_MEDIA_FILES} فایل انتخاب کنی.`,
  unsupported_file: "یکی از فایل‌ها فرمت پشتیبانی‌نشده، اندازه نامعتبر یا حجم بیشتر از ۵۰ مگابایت دارد.",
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
  }

  return Object.freeze({
    valid: true,
    code: null,
    files: Object.freeze(files),
    errors: Object.freeze([]),
  });
}
