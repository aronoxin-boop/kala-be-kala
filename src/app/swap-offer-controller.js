const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MESSAGES = Object.freeze({
  closed: "",
  loading: "در حال دریافت آگهی‌های فعال خودت…",
  ready: "یک یا چند آگهی از دارایی‌های خودت انتخاب کن. مالکیت همه آگهی‌ها پیش از ثبت پیشنهاد در سرور بررسی می‌شود.",
  submitting: "در حال ثبت پیشنهاد معاوضه…",
  success: "پیشنهاد ثبت شد. تا پاسخ طرف مقابل، توافقی شکل نگرفته است.",
  empty: "برای پیشنهاد معاوضه، ابتدا باید حداقل یک آگهی فعال و منتشرشده داشته باشی.",
  ownTarget: "نمی‌توانی برای آگهی خودت پیشنهاد معاوضه ثبت کنی.",
  auth: "برای ثبت پیشنهاد باید وارد حساب کاربری واقعی شوی.",
  error: "ثبت پیشنهاد انجام نشد؛ ممکن است آگهی دیگر فعال نباشد یا دسترسی کافی وجود نداشته باشد.",
});
export function createSwapOfferController({ offersService, myListingsService, onState = () => {} } = {}) {
  if (!offersService || typeof offersService.submit !== "function" ||
      !myListingsService || typeof myListingsService.listActive !== "function" ||
      typeof onState !== "function") throw new TypeError("Offer and own-listing services are required.");
  let status = "closed", targetListingId = null, ownListings = [], submittedOfferId = null, disposed = false, token = 0;
  const listeners = new Set();
  function snapshot() {
    return Object.freeze({
      status, message: MESSAGES[status] ?? MESSAGES.error,
      targetListingId, ownListings: Object.freeze(ownListings.map(item => Object.freeze({ ...item }))),
      submittedOfferId, busy: ["loading", "submitting"].includes(status),
      canSubmit: status === "ready" && ownListings.length > 0,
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
    async open(listingId) {
      if (disposed || status === "loading" || status === "submitting" ||
          typeof listingId !== "string" || !UUID_PATTERN.test(listingId)) return false;
      const current = ++token;
      targetListingId = listingId.toLowerCase();
      ownListings = [];
      submittedOfferId = null;
      publish("loading");
      try {
        const rows = await myListingsService.listActive();
        if (disposed || current !== token) return false;
        if (rows.some(row => row.id === targetListingId)) {
          ownListings = [];
          publish("ownTarget");
          return false;
        }
        ownListings = rows;
        publish(ownListings.length ? "ready" : "empty");
        return true;
      } catch (error) {
        if (disposed || current !== token) return false;
        publish(error?.code === "AUTH_REQUIRED" ? "auth" : "error");
        return false;
      }
    },
    close() {
      if (disposed || status === "submitting") return false;
      token++;
      targetListingId = null; ownListings = []; submittedOfferId = null;
      publish("closed");
      return true;
    },
    async submit({ proposerListingIds, cash = null } = {}) {
      if (disposed || status !== "ready" || !targetListingId || !Array.isArray(proposerListingIds)) return false;
      const allowed = new Set(ownListings.map(item => item.id));
      const ids = [...new Set(proposerListingIds)];
      if (ids.length < 1 || ids.length > 9 || ids.some(id => typeof id !== "string" || !allowed.has(id))) return false;
      const current = ++token;
      publish("submitting");
      try {
        const id = await offersService.submit({
          targetListingId,
          proposerListingIds: ids,
          recipientListingIds: [targetListingId],
          cash,
        });
        if (disposed || current !== token) return false;
        submittedOfferId = id;
        publish("success");
        return true;
      } catch (error) {
        if (disposed || current !== token) return false;
        publish(error?.code === "AUTH_REQUIRED" ? "auth" : "error");
        return false;
      }
    },
    dispose() {
      disposed = true; token++; targetListingId = null; ownListings = [];
      submittedOfferId = null; listeners.clear(); status = "closed";
    },
  });
}
