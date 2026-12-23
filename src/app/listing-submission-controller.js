/**
 * Coordinates the safe listing-draft + media-upload sequence.
 *
 * The draft is persisted first as unpublished. Media is then uploaded through
 * the UUID media service. If media fails part-way through, the controller
 * retains the remaining File objects and can resume without creating a second
 * listing draft.
 */
import { validateListingDraft } from "../features/listings/validation.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createListingSubmissionController({ listingService, mediaService, onState }) {
  if (!listingService || typeof listingService.createDraft !== "function" ||
      !mediaService || typeof mediaService.uploadForDraft !== "function" ||
      typeof onState !== "function") {
    throw new TypeError("Listing service, media service and state callback are required.");
  }

  let pending = false;
  let generation = 0;
  let savedDraftId = null;
  let pendingFiles = [];
  let nextFileIndex = 0;
  let uploadedMediaIds = [];

  const publish = (status, extra = {}) => {
    onState(Object.freeze({ status, ...extra }));
  };

  async function uploadRemaining(requestGeneration) {
    if (!savedDraftId || nextFileIndex >= pendingFiles.length) {
      publish("saved", {
        message: "پیش‌نویس و رسانه‌های انتخاب‌شده ذخیره شدند؛ آگهی هنوز منتشر نشده است.",
        draftId: savedDraftId,
        mediaIds: Object.freeze([...uploadedMediaIds]),
      });
      return Object.freeze({ submitted: true, draftId: savedDraftId,
        mediaIds: Object.freeze([...uploadedMediaIds]) });
    }

    try {
      const remaining = pendingFiles.slice(nextFileIndex);
      const ids = await mediaService.uploadForDraft({
        listingId: savedDraftId,
        files: remaining,
        startOrder: nextFileIndex,
      });
      if (requestGeneration !== generation) {
        return Object.freeze({ submitted: false, reason: "superseded" });
      }
      uploadedMediaIds.push(...ids);
      nextFileIndex = pendingFiles.length;
      pendingFiles = [];
      publish("saved", {
        message: "پیش‌نویس و همه رسانه‌ها ذخیره شدند؛ آگهی هنوز منتشر نشده است.",
        draftId: savedDraftId,
        mediaIds: Object.freeze([...uploadedMediaIds]),
      });
      return Object.freeze({ submitted: true, draftId: savedDraftId,
        mediaIds: Object.freeze([...uploadedMediaIds]) });
    } catch (error) {
      if (requestGeneration !== generation) {
        return Object.freeze({ submitted: false, reason: "superseded" });
      }
      if (Array.isArray(error?.completedMediaIds)) {
        uploadedMediaIds.push(...error.completedMediaIds);
      }
      if (Number.isInteger(error?.failedIndex) &&
          error.failedIndex >= nextFileIndex &&
          error.failedIndex < pendingFiles.length) {
        nextFileIndex = error.failedIndex;
      }
      publish("media-pending", {
        message: "پیش‌نویس ذخیره شد، اما بارگذاری همه رسانه‌ها کامل نشد. می‌توانی بدون ساخت آگهی تکراری دوباره تلاش کنی.",
        draftId: savedDraftId,
        uploadedCount: uploadedMediaIds.length,
        remainingCount: Math.max(0, pendingFiles.length - nextFileIndex),
        error: error?.message || "بارگذاری رسانه کامل نشد.",
      });
      return Object.freeze({ submitted: false, reason: "media-pending",
        draftId: savedDraftId, uploadedMediaIds: Object.freeze([...uploadedMediaIds]), error });
    }
  }

  return Object.freeze({
    async submit(input) {
      if (pending) return Object.freeze({ submitted: false, reason: "pending" });
      if (savedDraftId) {
        return Object.freeze({ submitted: false, reason: "draft-already-created",
          draftId: savedDraftId });
      }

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
      pendingFiles = [...validation.value.files];
      nextFileIndex = 0;
      uploadedMediaIds = [];
      publish("saving-draft", { message: "در حال ذخیره پیش‌نویس آگهی…" });

      try {
        // Keep the draft service's fail-closed media guard: this orchestration
        // explicitly removes files from the database payload and uploads them
        // only after receiving the server-generated listing UUID.
        const draftId = await listingService.createDraft({
          ...validation.value,
          files: [],
        });
        if (requestGeneration !== generation) {
          return Object.freeze({ submitted: false, reason: "superseded" });
        }
        if (typeof draftId !== "string" || !UUID.test(draftId)) {
          throw new Error("شناسه پیش‌نویس از سرور معتبر نیست.");
        }
        savedDraftId = draftId.toLowerCase();
        if (pendingFiles.length === 0) {
          pending = false;
          publish("saved", {
            message: "پیش‌نویس آگهی ذخیره شد؛ هنوز منتشر نشده است.",
            draftId: savedDraftId,
            mediaIds: Object.freeze([]),
          });
          return Object.freeze({ submitted: true, draftId: savedDraftId, mediaIds: Object.freeze([]) });
        }
        const result = await uploadRemaining(requestGeneration);
        pending = false;
        return result;
      } catch (error) {
        if (requestGeneration !== generation) {
          return Object.freeze({ submitted: false, reason: "superseded" });
        }
        pending = false;
        publish("error", {
          message: error?.message || "ذخیره پیش‌نویس انجام نشد؛ دوباره تلاش کن.",
        });
        return Object.freeze({ submitted: false, reason: "error", error });
      }
    },

    async retryMedia() {
      if (pending) return Object.freeze({ submitted: false, reason: "pending" });
      if (!savedDraftId || nextFileIndex >= pendingFiles.length) {
        return Object.freeze({ submitted: false, reason: "nothing-to-retry" });
      }
      pending = true;
      const requestGeneration = ++generation;
      publish("uploading-media", {
        message: "در حال ادامه بارگذاری رسانه‌های باقی‌مانده…",
        draftId: savedDraftId,
        uploadedCount: uploadedMediaIds.length,
      });
      const result = await uploadRemaining(requestGeneration);
      pending = false;
      return result;
    },

    reset() {
      generation += 1;
      pending = false;
      savedDraftId = null;
      pendingFiles = [];
      nextFileIndex = 0;
      uploadedMediaIds = [];
      publish("idle", { message: "فرم آماده ثبت آگهی تازه است." });
    },

    getState() {
      return Object.freeze({
        pending,
        savedDraftId,
        nextFileIndex,
        uploadedCount: uploadedMediaIds.length,
        remainingCount: Math.max(0, pendingFiles.length - nextFileIndex),
      });
    },
  });
}
