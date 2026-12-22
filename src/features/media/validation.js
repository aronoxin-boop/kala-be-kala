const ALLOWED_MEDIA_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "video/webm",
]);

export const MAX_MEDIA_FILES = 8;
export const MAX_MEDIA_FILE_BYTES = 50 * 1024 * 1024;

/**
 * Browser-side preflight only. The server must independently inspect file
 * signatures, ownership, quota, and Storage metadata before finalization.
 */
export function validateMediaFiles(input) {
  let files;
  try {
    files = Array.from(input ?? []);
  } catch {
    return Object.freeze({ valid: false, code: "invalid_input", files: [] });
  }

  if (files.length > MAX_MEDIA_FILES) {
    return Object.freeze({ valid: false, code: "too_many_files", files: [] });
  }

  for (const file of files) {
    if (!file || typeof file !== "object"
      || !ALLOWED_MEDIA_TYPES.has(file.type)
      || !Number.isSafeInteger(file.size)
      || file.size <= 0
      || file.size > MAX_MEDIA_FILE_BYTES) {
      return Object.freeze({ valid: false, code: "unsupported_file", files: [] });
    }
  }

  return Object.freeze({ valid: true, code: null, files });
}
