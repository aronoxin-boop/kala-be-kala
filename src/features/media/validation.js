const MEDIA_FORMATS = Object.freeze([
  { kind: "image", extensions: ["jpg", "jpeg"], mimeTypes: ["image/jpeg"] },
  { kind: "image", extensions: ["png"], mimeTypes: ["image/png"] },
  { kind: "image", extensions: ["webp"], mimeTypes: ["image/webp"] },
  { kind: "image", extensions: ["heic"], mimeTypes: ["image/heic", "image/heic-sequence"] },
  { kind: "image", extensions: ["heif"], mimeTypes: ["image/heif", "image/heif-sequence"] },
  { kind: "image", extensions: ["avif"], mimeTypes: ["image/avif"] },
  { kind: "image", extensions: ["dng"], mimeTypes: ["image/x-adobe-dng", "image/dng", "image/tiff"] },
  { kind: "image", extensions: ["tif", "tiff"], mimeTypes: ["image/tiff"] },
  { kind: "video", extensions: ["mp4"], mimeTypes: ["video/mp4"] },
  { kind: "video", extensions: ["webm"], mimeTypes: ["video/webm"] },
  { kind: "video", extensions: ["mov"], mimeTypes: ["video/quicktime"] },
  { kind: "video", extensions: ["3gp", "3gpp"], mimeTypes: ["video/3gpp"] },
  { kind: "video", extensions: ["3g2", "3gpp2"], mimeTypes: ["video/3gpp2"] },
  { kind: "video", extensions: ["m4v"], mimeTypes: ["video/x-m4v", "video/mp4"] },
]);

const FORMAT_BY_EXTENSION = new Map(
  MEDIA_FORMATS.flatMap((format) => format.extensions.map((extension) => [extension, format])),
);
const FORMAT_BY_MIME = new Map(
  MEDIA_FORMATS.flatMap((format) => format.mimeTypes.map((mime) => [mime, format])),
);

export const MEDIA_ACCEPT = [
  ...new Set(MEDIA_FORMATS.flatMap((format) => [
    ...format.mimeTypes,
    ...format.extensions.map((extension) => `.${extension}`),
  ])),
].join(",");

export const MAX_MEDIA_FILES = 8;
export const MAX_MEDIA_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_MEDIA_TOTAL_BYTES = 120 * 1024 * 1024;

const ERROR_MESSAGES = Object.freeze({
  invalid_input: "انتخاب فایل معتبر نیست؛ دوباره تلاش کن.",
  too_many_files: `حداکثر می‌توانی ${MAX_MEDIA_FILES} فایل انتخاب کنی.`,
  too_many_bytes: "حجم مجموع فایل‌های انتخابی نباید بیشتر از ۱۲۰ مگابایت باشد.",
  unsupported_file: "یکی از فایل‌ها فرمت پشتیبانی‌نشده، اندازه نامعتبر یا حجم بیشتر از ۵۰ مگابایت دارد.",
  extension_mismatch: "پسوند نام یکی از فایل‌ها با نوع اعلام‌شده آن سازگار نیست.",
});

function getExtension(file) {
  return typeof file?.name === "string" ? file.name.split(".").pop()?.toLowerCase() : "";
}

/** Returns the broad media kind for UI preview selection; not a security check. */
export function getMediaKind(file) {
  const byMime = FORMAT_BY_MIME.get(String(file?.type ?? "").toLowerCase());
  const byExtension = FORMAT_BY_EXTENSION.get(getExtension(file));
  if (byMime && byExtension && byMime.kind !== byExtension.kind) return "unknown";
  return byMime?.kind ?? byExtension?.kind ?? "unknown";
}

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

  let totalBytes = 0;
  for (const file of files) {
    if (!file || typeof file !== "object"
      || !Number.isSafeInteger(file.size)
      || file.size <= 0
      || file.size > MAX_MEDIA_FILE_BYTES) {
      return invalid("unsupported_file");
    }
    totalBytes += file.size;
    if (!Number.isSafeInteger(totalBytes) || totalBytes > MAX_MEDIA_TOTAL_BYTES) {
      return invalid("too_many_bytes");
    }

    const extension = getExtension(file);
    const byExtension = FORMAT_BY_EXTENSION.get(extension);
    const mime = String(file.type ?? "").toLowerCase();
    const byMime = FORMAT_BY_MIME.get(mime);

    // Some mobile browsers return an empty MIME type. In that case, the
    // allowlisted extension is a usability fallback, never server validation.
    if (!byExtension || (mime && (!byMime || byMime.kind !== byExtension.kind))) {
      return invalid(byExtension ? "extension_mismatch" : "unsupported_file");
    }
  }

  return Object.freeze({
    valid: true,
    code: null,
    files: Object.freeze(files),
    errors: Object.freeze([]),
  });
}
