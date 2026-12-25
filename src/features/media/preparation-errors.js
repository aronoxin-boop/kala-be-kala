const GENERIC_MESSAGE = "آماده‌سازی این فایل انجام نشد؛ دوباره تلاش کن یا فایل دیگری انتخاب کن.";
const STORAGE_MESSAGE = "فضای ذخیره‌سازی دستگاه کافی نیست؛ چند فایل یا برنامه را ببند و دوباره تلاش کن.";
const MEMORY_MESSAGE = "حافظه دستگاه برای آماده‌سازی این فایل کافی نیست؛ فایل کوچک‌تری انتخاب کن و دوباره تلاش کن.";

/**
 * Converts browser/runtime failures into safe Persian guidance.
 * Raw exception text is intentionally never shown to the user.
 */
export function getMediaPreparationErrorMessage(error) {
  const name = String(error?.name ?? "").toLowerCase();
  const code = String(error?.code ?? "").toLowerCase();
  const message = String(typeof error === "string" ? error : error?.message ?? "").toLowerCase();
  const combined = [name, code, message].join(" ");

  if (name === "quotaexceedederror" || code === "22"
    || combined.includes("quota_exceeded") || combined.includes("quota exceeded")
    || combined.includes("storage quota") || combined.includes("quota has been exceeded")
    || combined.includes("exceeded the quota")) {
    return STORAGE_MESSAGE;
  }

  if (combined.includes("out of memory") || combined.includes("outofmemory")
    || combined.includes("allocation failed") || combined.includes("failed to allocate")
    || combined.includes("insufficient memory")) {
    return MEMORY_MESSAGE;
  }

  return GENERIC_MESSAGE;
}
