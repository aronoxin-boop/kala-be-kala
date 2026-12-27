const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TARGET_KINDS = new Set(["listing", "message"]);
const REASONS = new Set([
  "sexualized_listing", "sexual_solicitation", "fetish_or_sexualized_exchange",
  "unwanted_sexual_message", "explicit_or_nudity", "harassment_or_pressure",
  "threat_or_blackmail", "minor_safety", "spam_or_scam", "other",
]);
const MESSAGES = Object.freeze({
  closed: "",
  open: "گزارش را با دقت و فقط درباره همین محتوا ثبت کن. گزارش به‌تنهایی باعث حذف خودکار نمی‌شود.",
  submitting: "در حال ثبت گزارش…",
  success: "گزارش ثبت شد. از همراهی تو برای امن‌ترشدن فضا ممنونیم.",
  auth: "برای ثبت گزارش باید ابتدا وارد یک حساب کاربری واقعی شوی.",
  error: "ثبت گزارش انجام نشد؛ اتصال یا دسترسی را بررسی کن و دوباره تلاش کن.",
});

export function createContentReportController({ reportService, onState = () => {} } = {}) {
  if (!reportService || typeof reportService.submit !== "function" || typeof onState !== "function") {
    throw new TypeError("Content report service and state callback are required.");
  }
  let status = "closed";
  let target = null;
  let disposed = false;
  const listeners = new Set();
  function snapshot() {
    return Object.freeze({
      status,
      message: MESSAGES[status] ?? MESSAGES.error,
      target: target ? Object.freeze({ ...target }) : null,
      busy: status === "submitting",
      canSubmit: status === "open" || status === "error" || status === "auth",
    });
  }
  function publish(next) {
    status = next;
    if (disposed) return;
    const state = snapshot();
    onState(state);
    for (const listener of listeners) listener(state);
  }
  return Object.freeze({
    getState: snapshot,
    subscribe(listener) {
      if (disposed || typeof listener !== "function") throw new TypeError("A live controller and listener are required.");
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    open(input) {
      if (disposed || !input || !TARGET_KINDS.has(input.targetKind) ||
          typeof input.targetId !== "string" || !UUID_PATTERN.test(input.targetId)) return false;
      target = { targetKind: input.targetKind, targetId: input.targetId };
      publish("open");
      return true;
    },
    close() {
      if (disposed || status === "submitting") return false;
      target = null;
      publish("closed");
      return true;
    },
    async submit({ reasonCode, details = null } = {}) {
      if (disposed || status === "submitting" || !target || !REASONS.has(reasonCode) ||
          (details !== null && (typeof details !== "string" || details.trim().length > 1000))) return false;
      publish("submitting");
      try {
        await reportService.submit({
          ...target,
          reasonCode,
          details: typeof details === "string" ? details.trim() || null : null,
        });
        if (disposed) return false;
        publish("success");
        return true;
      } catch (error) {
        if (disposed) return false;
        publish(error?.code === "AUTH_REQUIRED" ? "auth" : "error");
        return false;
      }
    },
    dispose() {
      disposed = true;
      target = null;
      listeners.clear();
      status = "closed";
    },
  });
}
