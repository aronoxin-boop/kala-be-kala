/**
 * Narrow bridge between the current DOM form and the tested submission
 * controller. This module does not construct Supabase clients or publish ads.
 */
import { serializeListingForm } from "./listing-form-adapter.js";

export function createListingFormSubmission({ controller, onState } = {}) {
  if (!controller || typeof controller.submit !== "function") {
    throw new TypeError("A listing submission controller is required.");
  }
  if (onState !== undefined && typeof onState !== "function") {
    throw new TypeError("onState must be a function.");
  }

  return Object.freeze({
    async submit(form, options = {}) {
      let input;
      try {
        input = serializeListingForm(form, options);
      } catch (error) {
        const result = Object.freeze({
          submitted: false,
          reason: "invalid-form",
          error,
        });
        // Keep parser/DOM details out of user-facing state; the returned
        // result retains the error for controlled internal diagnostics.
        onState?.(Object.freeze({
          status: "invalid",
          message: "فرم ثبت آگهی کامل بارگذاری نشده؛ صفحه را تازه‌سازی کن.",
        }));
        return result;
      }

      const result = await controller.submit(input);
      return result;
    },
  });
}
