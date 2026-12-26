const READY_STATUSES = new Set(["ready", "converted", "video_ready"]);

export function summarizeMediaQueue(entries = []) {
  const summary = {
    total: 0,
    ready: 0,
    processing: 0,
    queued: 0,
    failed: 0,
    conversionRequired: 0,
    totalBytes: 0,
  };

  for (const entry of Array.from(entries ?? [])) {
    summary.total += 1;
    const size = Number(entry?.source?.size);
    if (Number.isSafeInteger(size) && size > 0) summary.totalBytes += size;

    if (READY_STATUSES.has(entry?.status)) summary.ready += 1;
    else if (entry?.status === "processing") summary.processing += 1;
    else if (entry?.status === "queued") summary.queued += 1;
    else if (entry?.status === "conversion_required") summary.conversionRequired += 1;
    else if (entry?.status === "failed") summary.failed += 1;
  }

  return Object.freeze(summary);
}

export function formatMediaQueueSummary(summary, capacity = 8) {
  const number = new Intl.NumberFormat("fa-IR");
  const megabytes = summary.totalBytes / (1024 * 1024);
  const sizeLabel = megabytes >= 1
    ? number.format(Number(megabytes.toFixed(1))) + " مگابایت"
    : number.format(Math.max(0, Math.round(summary.totalBytes / 1024))) + " کیلوبایت";

  return [
    number.format(summary.total) + " از " + number.format(capacity) + " فایل",
    "آماده: " + number.format(summary.ready),
    "در حال پردازش: " + number.format(summary.processing),
    "در صف: " + number.format(summary.queued),
    "نیازمند تبدیل: " + number.format(summary.conversionRequired),
    "ناموفق: " + number.format(summary.failed),
    "حجم کل: " + sizeLabel,
  ].join(" | ");
}
