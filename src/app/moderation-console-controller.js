const MESSAGES = Object.freeze({
  idle: "صف گزارش‌ها هنوز بارگذاری نشده است.",
  loading: "در حال دریافت گزارش‌های قابل رسیدگی…",
  ready: "گزارش‌ها بارگذاری شدند.",
  empty: "در حال حاضر گزارش بازی برای رسیدگی وجود ندارد.",
  resolving: "در حال ثبت تصمیم بازبینی…",
  error: "عملیات بازبینی انجام نشد؛ دسترسی و اتصال را بررسی کن و دوباره تلاش کن.",
});

export function createModerationConsoleController({ moderationService, onState = () => {} } = {}) {
  if (!moderationService ||
      typeof moderationService.listQueue !== "function" ||
      typeof moderationService.resolve !== "function" ||
      typeof onState !== "function") {
    throw new TypeError("Moderation service and state callback are required.");
  }

  let reports = [];
  let status = "idle";
  let activeReportId = null;
  let disposed = false;
  const listeners = new Set();

  function snapshot() {
    return Object.freeze({
      status,
      message: MESSAGES[status] ?? MESSAGES.error,
      reports: Object.freeze([...reports]),
      activeReportId,
      busy: status === "loading" || status === "resolving",
    });
  }

  function publish(nextStatus, nextActiveReportId = null) {
    status = nextStatus;
    activeReportId = nextActiveReportId;
    if (!disposed) {
      const state = snapshot();
      onState(state);
      for (const listener of listeners) listener(state);
    }
  }

  return Object.freeze({
    getState: snapshot,

    subscribe(listener) {
      if (disposed || typeof listener !== "function") {
        throw new TypeError("A live controller and listener are required.");
      }
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async load({ limit = 50 } = {}) {
      if (disposed || status === "loading" || status === "resolving") return false;
      publish("loading");
      try {
        const nextReports = await moderationService.listQueue({ limit });
        if (disposed) return false;
        reports = nextReports;
        publish(reports.length ? "ready" : "empty");
        return true;
      } catch {
        if (!disposed) publish("error");
        return false;
      }
    },

    async resolve(input) {
      if (disposed || status === "loading" || status === "resolving") return false;
      const reportId = input?.reportId;
      if (typeof reportId !== "string" || !reports.some(report => report.reportId === reportId)) {
        return false;
      }

      publish("resolving", reportId);
      try {
        await moderationService.resolve(input);
        if (disposed) return false;
        reports = reports.filter(report => report.reportId !== reportId);
        publish(reports.length ? "ready" : "empty");
        return true;
      } catch {
        if (!disposed) publish("error");
        return false;
      }
    },

    dispose() {
      disposed = true;
      reports = [];
      status = "idle";
      activeReportId = null;
      listeners.clear();
    },
  });
}
