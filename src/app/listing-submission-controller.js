/**
 * Coordinates the safe listing-draft + media-upload sequence.
 *
 * The draft is persisted first as unpublished. Media is then uploaded through
 * the UUID media service. If media fails part-way through, the controller
 * retains the remaining File objects and can resume without creating a second
 * listing draft.
 */
import { validateListingDraft } from "../features/listings/validation.js";
import { validateMediaFiles } from "../features/media/validation.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createListingSubmissionController({ listingService, mediaService, onState, onDraftCreated }) {
  if (!listingService || typeof listingService.createDraft !== "function" ||
      !mediaService || typeof mediaService.uploadForDraft !== "function" ||
      typeof mediaService.getDraftMediaProgress !== "function" ||
      typeof onState !== "function" || (onDraftCreated !== undefined && typeof onDraftCreated !== "function")) {
    throw new TypeError("Listing service, media service and state callback are required.");
  }

  let pending = false;
  let draftCreationInFlight = false;
  let mediaUploadInFlight = false;
  let generation = 0;
  let savedDraftId = null;
  let pendingFiles = [];
  let pendingLocalMediaIds = null;
  let draftIdentityPersisted = false;
  let nextFileIndex = 0;
  let baseFileOrder = 0;
  let uploadedMediaIds = [];
  let recoveredDraft = false;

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
      let ids;
      mediaUploadInFlight = true;
      publish("uploading-media", {
        message: "در حال بارگذاری رسانه‌ها…",
        draftId: savedDraftId,
        uploadedCount: uploadedMediaIds.length,
        remainingCount: remaining.length,
      });
      try {
        const uploadOptions = {
          listingId: savedDraftId,
          files: remaining,
          startOrder: baseFileOrder + nextFileIndex,
          onProgress: progress => {
            if (requestGeneration !== generation || !Number.isInteger(progress?.completedCount) ||
                progress.completedCount < 1 || progress.completedCount > remaining.length) return;
            publish("uploading-media", {
              message: "در حال بارگذاری رسانه‌ها…",
              draftId: savedDraftId,
              uploadedCount: uploadedMediaIds.length + progress.completedCount,
              remainingCount: Math.max(0, remaining.length - progress.completedCount),
            });
          },
        };
        if (pendingLocalMediaIds) uploadOptions.localMediaIds = pendingLocalMediaIds.slice(nextFileIndex);
        ids = await mediaService.uploadForDraft(uploadOptions);
      } finally {
        mediaUploadInFlight = false;
      }
      if (requestGeneration !== generation) {
        return Object.freeze({ submitted: false, reason: "superseded" });
      }
      uploadedMediaIds.push(...ids);
      nextFileIndex = pendingFiles.length;
      pendingFiles = [];
      pendingLocalMediaIds = null;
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
          error.failedIndex >= baseFileOrder + nextFileIndex &&
          error.failedIndex < baseFileOrder + pendingFiles.length) {
        nextFileIndex = error.failedIndex - baseFileOrder;
      }
      publish("media-pending", {
        message: "پیش‌نویس ذخیره شد، اما بارگذاری همه رسانه‌ها کامل نشد. می‌توانی بدون ساخت آگهی تکراری دوباره تلاش کنی.",
        draftId: savedDraftId,
        uploadedCount: uploadedMediaIds.length,
        remainingCount: Math.max(0, pendingFiles.length - nextFileIndex),
        recoveredDraft,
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

      // Apply the strict media preflight before creating a database draft.
      // The form validator is intentionally user-friendly; this is the final
      // client-side gate for actual File/Blob objects and integer byte sizes.
      const mediaValidation = validateMediaFiles(validation.value.files);
      if (!mediaValidation.valid) {
        const errors = Object.freeze({
          ...validation.errors,
          media: Object.freeze(["یکی از فایل‌ها معتبر نیست؛ فایل واقعی و با حجم صحیح انتخاب کن."]),
        });
        publish("invalid", {
          message: "فایل‌های انتخاب‌شده معتبر نیستند؛ پیش‌نویس ساخته نشد.",
          errors,
        });
        return Object.freeze({ submitted: false, reason: "invalid", errors });
      }

      pending = true;
      const requestGeneration = ++generation;
      pendingFiles = [...mediaValidation.files];
      if (input.localMediaIds !== undefined && (!Array.isArray(input.localMediaIds) ||
          input.localMediaIds.length !== mediaValidation.files.length ||
          input.localMediaIds.some(id => !Number.isSafeInteger(id) || id < 1) ||
          new Set(input.localMediaIds).size !== input.localMediaIds.length)) {
        pending = false;
        publish("invalid", { message: "شناسه فایل‌های محلی معتبر نیست." });
        return Object.freeze({ submitted: false, reason: "invalid-local-media-ids" });
      }
      pendingLocalMediaIds = input.localMediaIds === undefined ? null : [...input.localMediaIds];
      nextFileIndex = 0;
      baseFileOrder = 0;
      uploadedMediaIds = [];
      publish("saving-draft", { message: "در حال ذخیره پیش‌نویس آگهی…" });

      try {
        // Keep the draft service's fail-closed media guard: this orchestration
        // explicitly removes files from the database payload and uploads them
        // only after receiving the server-generated listing UUID.
        draftCreationInFlight = true;
        let draftId;
        try {
          draftId = await listingService.createDraft({
            ...validation.value,
            files: [],
          });
        } finally {
          draftCreationInFlight = false;
        }
        if (requestGeneration !== generation) {
          return Object.freeze({ submitted: false, reason: "superseded" });
        }
        if (typeof draftId !== "string" || !UUID.test(draftId)) {
          throw new Error("شناسه پیش‌نویس از سرور معتبر نیست.");
        }
        savedDraftId = draftId.toLowerCase();
        if (onDraftCreated) {
          await onDraftCreated(savedDraftId);
          draftIdentityPersisted = true;
        }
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
          message: "ذخیره پیش‌نویس انجام نشد؛ وضعیت اتصال و اطلاعات را بررسی کن و دوباره تلاش کن.",
        });
        return Object.freeze({ submitted: false, reason: "error", error });
      }
    },

    async recoverDraft({ draftId, files = [], localMediaIds }) {
      if (pending) return Object.freeze({ submitted: false, reason: "pending" });
      if (savedDraftId) return Object.freeze({ submitted: false, reason: "draft-already-loaded", draftId: savedDraftId });
      if (typeof draftId !== "string" || !UUID.test(draftId)) {
        return Object.freeze({ submitted: false, reason: "invalid-draft-id" });
      }
      const fileValidation = validateMediaFiles(files);
      if (!fileValidation.valid || (localMediaIds !== undefined && (!Array.isArray(localMediaIds) ||
          localMediaIds.length !== fileValidation.files.length ||
          localMediaIds.some(id => !Number.isSafeInteger(id) || id < 1) ||
          new Set(localMediaIds).size !== localMediaIds.length))) {
        return Object.freeze({ submitted: false, reason: "invalid-files" });
      }

      pending = true;
      const requestGeneration = ++generation;
      publish("recovering-draft", { message: "در حال بازیابی وضعیت پیش‌نویس…" });
      try {
        const progress = await mediaService.getDraftMediaProgress({ listingId: draftId });
        if (requestGeneration !== generation) return Object.freeze({ submitted: false, reason: "superseded" });
        if (!progress || typeof progress.listingId !== "string" ||
            progress.listingId.toLowerCase() !== draftId.toLowerCase() ||
            !Array.isArray(progress.uploadedMediaIds) ||
            progress.uploadedMediaIds.length > 8 ||
            progress.nextSortOrder !== progress.uploadedMediaIds.length ||
            progress.remainingSlots !== 8 - progress.uploadedMediaIds.length) {
          throw new Error("وضعیت بازیابی پیش‌نویس معتبر نیست.");
        }
        if (progress.uploadedMediaIds.some(id => typeof id !== "string" || !UUID.test(id)) ||
            new Set(progress.uploadedMediaIds.map(id => id.toLowerCase())).size !== progress.uploadedMediaIds.length) {
          throw new Error("شناسه رسانه‌های بازیابی‌شده معتبر نیست.");
        }
        if (localMediaIds === undefined && fileValidation.files.length > progress.remainingSlots) {
          throw new Error("تعداد فایل‌های انتخابی از ظرفیت باقی‌مانده بیشتر است.");
        }
        if (localMediaIds !== undefined && progress.nextSortOrder > fileValidation.files.length) {
          throw new Error("فایل‌های محلی با ترتیب رسانه‌های پیش‌نویس مطابقت ندارند.");
        }

        savedDraftId = draftId.toLowerCase();
        draftIdentityPersisted = true;
        uploadedMediaIds = progress.uploadedMediaIds.map(id => id.toLowerCase());
        baseFileOrder = progress.nextSortOrder;
        pendingFiles = localMediaIds === undefined
          ? [...fileValidation.files]
          : fileValidation.files.slice(progress.nextSortOrder);
        pendingLocalMediaIds = localMediaIds === undefined
          ? null
          : localMediaIds.slice(progress.nextSortOrder);
        nextFileIndex = 0;
        recoveredDraft = true;
        pending = false;
        const fullyRecovered = localMediaIds !== undefined && pendingFiles.length === 0;
        publish(fullyRecovered ? "saved" : "draft-recovered", {
          message: fullyRecovered
            ? "پیش‌نویس و همه رسانه‌های آن بازیابی شدند؛ آگهی هنوز منتشر نشده است."
            : "پیش‌نویس بازیابی شد. فایل‌های قبلی محفوظ‌اند؛ برای ادامه، فایل‌های باقی‌مانده را انتخاب کن.",
          draftId: savedDraftId,
          mediaIds: Object.freeze([...uploadedMediaIds]),
          uploadedCount: uploadedMediaIds.length,
          remainingSlots: progress.remainingSlots,
          remainingFiles: pendingFiles.length,
        });
        return Object.freeze({
          submitted: true,
          draftId: savedDraftId,
          mediaIds: Object.freeze([...uploadedMediaIds]),
          remainingSlots: progress.remainingSlots,
          remainingFiles: pendingFiles.length,
        });
      } catch (error) {
        if (requestGeneration !== generation) return Object.freeze({ submitted: false, reason: "superseded" });
        pending = false;
        publish("recovery-error", { message: "بازیابی پیش‌نویس انجام نشد؛ وضعیت اتصال و دسترسی را بررسی کن." });
        return Object.freeze({ submitted: false, reason: "recovery-error", error });
      }
    },

    async uploadRecoveredFiles(files, localMediaIds) {
      if (pending) return Object.freeze({ submitted: false, reason: "pending" });
      if (!recoveredDraft || !savedDraftId) return Object.freeze({ submitted: false, reason: "no-recovered-draft" });
      const fileValidation = validateMediaFiles(files);
      if (!fileValidation.valid || fileValidation.files.length < 1 ||
          fileValidation.files.length > 8 - uploadedMediaIds.length ||
          (localMediaIds !== undefined && (!Array.isArray(localMediaIds) ||
            localMediaIds.length !== fileValidation.files.length ||
            localMediaIds.some(id => !Number.isSafeInteger(id) || id < 1) ||
            new Set(localMediaIds).size !== localMediaIds.length))) {
        return Object.freeze({ submitted: false, reason: "invalid-files" });
      }
      pendingFiles = [...fileValidation.files];
      pendingLocalMediaIds = localMediaIds === undefined ? null : [...localMediaIds];
      nextFileIndex = 0;
      pending = true;
      const requestGeneration = ++generation;
      publish("uploading-media", {
        message: "در حال بارگذاری رسانه‌های انتخاب‌شده برای پیش‌نویس بازیابی‌شده…",
        draftId: savedDraftId,
        uploadedCount: uploadedMediaIds.length,
      });
      const result = await uploadRemaining(requestGeneration);
      pending = false;
      return result;
    },

    async retryMedia() {
      if (pending) return Object.freeze({ submitted: false, reason: "pending" });
      if (!savedDraftId || nextFileIndex >= pendingFiles.length) {
        return Object.freeze({ submitted: false, reason: "nothing-to-retry" });
      }
      pending = true;
      const requestGeneration = ++generation;
      if (onDraftCreated && !draftIdentityPersisted) {
        try {
          await onDraftCreated(savedDraftId);
          draftIdentityPersisted = true;
        } catch (error) {
          pending = false;
          publish("error", { message: "ذخیره شناسه پیش‌نویس برای بازیابی بعدی انجام نشد؛ دوباره تلاش کن." });
          return Object.freeze({ submitted: false, reason: "draft-identity-pending", error });
        }
      }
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
      // Do not discard the only local handle while the server may still be
      // creating a draft; doing so could permit a duplicate draft on retry.
      if (draftCreationInFlight || mediaUploadInFlight) return false;
      generation += 1;
      pending = false;
      savedDraftId = null;
      pendingFiles = [];
      pendingLocalMediaIds = null;
      draftIdentityPersisted = false;
      nextFileIndex = 0;
      baseFileOrder = 0;
      uploadedMediaIds = [];
      recoveredDraft = false;
      publish("idle", { message: "فرم آماده ثبت آگهی تازه است." });
      return true;
    },

    getState() {
      return Object.freeze({
        pending,
        savedDraftId,
        nextFileIndex,
        uploadedCount: uploadedMediaIds.length,
        remainingCount: Math.max(0, pendingFiles.length - nextFileIndex),
        recoveredDraft,
      });
    },
  });
}
