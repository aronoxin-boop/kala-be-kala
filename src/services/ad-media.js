/**
 * Authenticated client orchestration for private ad-media uploads.
 *
 * The server creates the reservation and storage path; the browser never
 * chooses either. Storage objects remain private and are exposed only after
 * the finalizer verifies their bytes and commits metadata.
 */
import { validateMediaFiles } from "../features/media/validation.js";

function requireClient(client) {
  if (!client?.functions?.invoke || !client?.storage?.from ||
      typeof client.auth?.getUser !== "function") {
    throw new TypeError("An authenticated Supabase client is required.");
  }
}

const MEDIA_EXTENSIONS = Object.freeze({
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/webm": "webm",
});
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidReservation(reservation, userId, listingId, file) {
  if (!reservation || reservation.status !== "reserved" ||
      typeof reservation.reservationId !== "string" ||
      !UUID_PATTERN.test(reservation.reservationId) ||
      typeof reservation.storagePath !== "string") return false;
  const extension = MEDIA_EXTENSIONS[file.type];
  const parts = reservation.storagePath.split("/");
  if (!extension || parts.length !== 3 || parts[0] !== userId ||
      parts[1] !== listingId) return false;
  const fileParts = parts[2].split(".");
  return fileParts.length === 2 && UUID_PATTERN.test(fileParts[0]) &&
    fileParts[1].toLowerCase() === extension;
}

function unwrapFunctionResult(result, fallbackMessage) {
  if (result?.error) throw result.error;
  if (!result?.data || typeof result.data !== "object") {
    throw new Error(fallbackMessage);
  }
  return result.data;
}

export function createAdMediaService(client) {
  requireClient(client);

  return Object.freeze({
    async uploadForDraft({ adId, files }) {
      if (typeof adId !== "string" || !/^[1-9][0-9]{0,17}$/.test(adId)) {
        throw new TypeError("شناسه پیش‌نویس معتبر نیست.");
      }
      const validation = validateMediaFiles(files);
      if (!validation.valid) {
        throw new Error("فایل‌های انتخاب‌شده معتبر نیستند.");
      }
      const { data: userData, error: userError } = await client.auth.getUser();
      if (userError) throw userError;
      if (!userData?.user?.id) throw new Error("برای بارگذاری رسانه ابتدا وارد حساب شو.");

      const completed = [];
      for (let index = 0; index < validation.files.length; index += 1) {
        const file = validation.files[index];
        const reservationResult = await client.functions.invoke(
          "reserve-ad-media-upload",
          { body: { adId, mimeType: file.type, byteSize: file.size } },
        );
        const reservation = unwrapFunctionResult(
          reservationResult,
          "رزرو بارگذاری رسانه انجام نشد.",
        );
        if (!isValidReservation(reservation, userData.user.id, adId, file)) {
          throw new Error("پاسخ رزرو بارگذاری معتبر نیست؛ مسیر فایل با حساب یا آگهی تطابق ندارد.");
        }

        const { error: uploadError } = await client.storage
          .from("ad-media")
          .upload(reservation.storagePath, file, {
            contentType: file.type,
            upsert: false,
          });
        if (uploadError) throw uploadError;

        const finalizeResult = await client.functions.invoke(
          "finalize-ad-media",
          { body: { adId, storagePath: reservation.storagePath, sortOrder: index } },
        );
        const finalized = unwrapFunctionResult(
          finalizeResult,
          "تأیید نهایی رسانه انجام نشد؛ فایل برای پاک‌سازی امن علامت‌گذاری خواهد شد.",
        );
        if (finalized.status !== "finalized" || typeof finalized.mediaId !== "string") {
          throw new Error("پاسخ تأیید نهایی رسانه معتبر نیست.");
        }
        completed.push(finalized.mediaId);
      }
      return Object.freeze(completed);
    },
  });
}
