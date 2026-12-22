/**
 * Coordinates the user-facing lifecycle of an unpublished listing draft.
 * This controller never publishes an ad; the service persists a draft only.
 */
import { validateListingDraft } from "../features/listings/validation.js";

export function createListingDraftController({ listingService, onState }) {
  if (!listingService || typeof listingService.createDraft !== "function"
    || typeof onState !== "function") {
    throw new TypeError("Listing service and state callback are required.");
  }

  let pending = false;
  let generation = 0;
  let lastResult = null;

  const publish = (status, extra = {}) => {
    onState(Object.freeze({ status, ...extra }));
  };

  return Object.freeze({
    async submit(input) {
      if (pending) return Object.freeze({ submitted: false, reason: "pending" });

      const validation = validateListingDraft(input);
      if (!validation.valid) {
        publish("invalid", {
          message: "اطلاعات آگهی را بررسی و موارد مشخص‌شده را اصلاح کن.",
          errors: validation.errors,
        });
        return Object.freeze({ submitted: false, reason: "invalid", errors: validation.errors });
      }

      pending = true;
      const requestGeneration = ++generation;
      lastResult = null;
      publish("saving", { message: "در حال ذخیره پیش‌نویس آگهی…" });

      try {
        const result = await listingService.createDraft(input);
        if (requestGeneration !== generation) {
          return Object.freeze({ submitted: false, reason: "superseded" });
        }
        pending = false;
        lastResult = result;
        publish("saved", {
          message: "پیش‌نویس آگهی ذخیره شد؛ هنوز منتشر نشده است.",
          result,
        });
        return Object.freeze({ submitted: true, result });
      } catch (error) {
        if (requestGeneration !== generation) {
          return Object.freeze({ submitted: false, reason: "superseded" });
        }
        pending = false;
        publish("error", {
          message: error?.message || "ذخیره پیش‌نویس انجام نشد؛ دوباره تلاش کن.",
          errors: error?.validation ?? null,
        });
        return Object.freeze({ submitted: false, reason: "error", error });
      }
    },

    reset() {
      generation += 1;
      pending = false;
      lastResult = null;
      publish("idle", { message: "فرم آماده ثبت آگهی تازه است." });
    },

    getState() {
      return Object.freeze({ pending, lastResult });
    },
  });
}
