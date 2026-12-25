/**
 * Safe presentation adapter for authenticated listing workflow states.
 *
 * This module is deliberately DOM-injected: importing it has no browser,
 * network, Supabase, or page side effects. The preview-only page must not
 * instantiate the backend workflow until deployment gates are approved.
 */

const MESSAGES = Object.freeze({
  idle: "فرم آماده ثبت آگهی تازه است.",
  invalid: "اطلاعات یا فایل‌ها معتبر نیستند؛ موارد مشخص‌شده را اصلاح کن.",
  "saving-draft": "در حال ذخیره پیش‌نویس آگهی…",
  "uploading-media": "در حال بارگذاری رسانه‌ها…",
  "recovering-draft": "در حال بازیابی وضعیت پیش‌نویس…",
  "draft-recovered": "پیش‌نویس بازیابی شد؛ فایل‌های باقی‌مانده را برای ادامه انتخاب کن.",
  "media-pending": "پیش‌نویس ذخیره شد، اما بارگذاری همه رسانه‌ها کامل نشد. می‌توانی دوباره تلاش کنی.",
  saved: "پیش‌نویس و رسانه‌ها ذخیره شدند؛ آگهی هنوز منتشر نشده است.",
  error: "ذخیره پیش‌نویس انجام نشد؛ وضعیت اتصال و اطلاعات را بررسی کن.",
  "recovery-error": "بازیابی پیش‌نویس انجام نشد؛ وضعیت اتصال و دسترسی را بررسی کن.",
});

const BUSY_STATUSES = new Set([
  "saving-draft",
  "uploading-media",
  "recovering-draft",
]);

/**
 * Converts an internal workflow state into a minimal, non-sensitive UI model.
 * Raw backend errors and arbitrary state fields are never copied to the view.
 */
export function getListingWorkflowPresentation(state) {
  const status = typeof state?.status === "string" ? state.status : "error";
  const message = MESSAGES[status] ?? MESSAGES.error;
  const busy = BUSY_STATUSES.has(status);
  const retryable = status === "media-pending";

  const counts = {};
  for (const key of ["uploadedCount", "remainingCount", "remainingSlots"]) {
    if (Number.isInteger(state?.[key]) && state[key] >= 0 && state[key] <= 8) {
      counts[key] = state[key];
    }
  }

  return Object.freeze({
    status: MESSAGES[status] ? status : "error",
    message,
    busy,
    retryable,
    counts: Object.freeze(counts),
    draftId: typeof state?.draftId === "string" ? state.draftId : null,
    unpublished: status === "saved" || status === "media-pending" || status === "draft-recovered",
  });
}

/**
 * Renders through injected DOM nodes using textContent and standard attributes.
 * No raw exception, user content, or backend response is rendered.
 */
export function renderListingWorkflowState({
  state,
  submitButton,
  statusElement,
  retryButton,
} = {}) {
  if (!submitButton || !statusElement) {
    throw new TypeError("Submit button and status element are required.");
  }

  const view = getListingWorkflowPresentation(state);
  submitButton.disabled = view.busy || view.status === "saved" || view.status === "media-pending";
  submitButton.setAttribute?.("aria-busy", String(view.busy));
  statusElement.textContent = view.message;
  statusElement.setAttribute?.("role", view.status === "invalid" || view.status === "error" || view.status === "recovery-error" ? "alert" : "status");
  statusElement.setAttribute?.("aria-live", view.status === "invalid" || view.status === "error" || view.status === "recovery-error" ? "assertive" : "polite");

  if (retryButton) {
    retryButton.hidden = !view.retryable;
    retryButton.disabled = view.busy || !view.retryable;
  }

  return view;
}
