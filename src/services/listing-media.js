/**
 * UUID listing-media client orchestration.
 *
 * The server derives owner identity and storage paths. This service is kept
 * separate from the legacy numeric ad-media service and is not wired to the
 * listing form until the full media lifecycle is integration-tested.
 */
import { getMediaKind, validateMediaFiles } from "../features/media/validation.js";

const BUCKET = "listing-media";
const MEDIA_EXTENSIONS = Object.freeze({
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
});
const IMAGE_MIME_BY_EXTENSION = Object.freeze({ jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function requireClient(client) {
  if (!client?.functions?.invoke || !client?.storage?.from ||
      typeof client.auth?.getUser !== "function") {
    throw new TypeError("An authenticated Supabase client is required.");
  }
}

function unwrap(result, message) {
  if (result?.error) throw result.error;
  if (!result?.data || typeof result.data !== "object") throw new Error(message);
  return result.data;
}

function uploadMimeType(file) {
  const declared = String(file?.type ?? "").toLowerCase();
  if (Object.hasOwn(MEDIA_EXTENSIONS, declared)) return declared;
  const extension = typeof file?.name === "string" ? file.name.split(".").pop()?.toLowerCase() : "";
  return IMAGE_MIME_BY_EXTENSION[extension] ?? null;
}

function validReservation(value, userId, listingId, file, mimeType) {
  if (!value || value.status !== "reserved" ||
      typeof value.reservationId !== "string" || !UUID.test(value.reservationId) ||
      typeof value.storagePath !== "string") return false;
  const parts = value.storagePath.split("/");
  return parts.length === 3 && parts[0].toLowerCase() === userId.toLowerCase() &&
    parts[1].toLowerCase() === listingId.toLowerCase() &&
    UUID.test(parts[2].slice(0, parts[2].lastIndexOf("."))) &&
    parts[2].slice(parts[2].lastIndexOf(".") + 1).toLowerCase() === MEDIA_EXTENSIONS[mimeType];
}

async function sameBlobBytes(blob, file) {
  if (!(blob instanceof Blob) || blob.size !== file.size) return false;
  const [existingBytes, selectedBytes] = await Promise.all([
    blob.arrayBuffer(), file.arrayBuffer(),
  ]);
  const left = new Uint8Array(existingBytes);
  const right = new Uint8Array(selectedBytes);
  return left.length === right.length && left.every((byte, offset) => byte === right[offset]);
}

function validListingId(value) {
  return typeof value === "string" && UUID.test(value);
}

function requirePermanentUser(userData, message) {
  const user = userData?.user;
  if (!user?.id || user.is_anonymous !== false) throw new Error(message);
  return user.id;
}

export function createListingMediaService(client, options = {}) {
  requireClient(client);
  const recoveryStore = options.recoveryStore ?? null;
  if (recoveryStore !== null && (!recoveryStore.available ||
      typeof recoveryStore.ensure !== "function" || typeof recoveryStore.update !== "function")) {
    throw new TypeError("A durable listing media recovery store is required.");
  }
  return Object.freeze({
    async uploadForDraft({ listingId, files, startOrder = 0, onProgress, localMediaIds }) {
      if (!validListingId(listingId)) throw new TypeError("شناسه پیش‌نویس معتبر نیست.");
      if (!Number.isInteger(startOrder) || startOrder < 0 || startOrder > 7) {
        throw new TypeError("ترتیب رسانه معتبر نیست.");
      }
      const validation = validateMediaFiles(files);
      if (!validation.valid) throw new Error("فایل‌های انتخاب‌شده معتبر نیستند.");
      const uploadFiles = validation.files.map((file) => ({ file, mimeType: uploadMimeType(file) }));
      const unsupported = uploadFiles.find((item) => item.mimeType === null);
      if (unsupported) {
        if (getMediaKind(unsupported.file) === "video") {
          throw new Error("بارگذاری ویدئو هنوز فعال نیست؛ فعلاً فقط تصویرهای JPG، PNG و WebP قابل بارگذاری‌اند.");
        }
        throw new Error("فعلاً فقط تصویرهای JPG، PNG و WebP قابل بارگذاری‌اند.");
      }
      if (localMediaIds !== undefined && (!Array.isArray(localMediaIds) ||
          localMediaIds.length !== validation.files.length ||
          localMediaIds.some(id => !Number.isSafeInteger(id) || id < 1) ||
          new Set(localMediaIds).size !== localMediaIds.length)) {
        throw new TypeError("شناسه فایل‌های محلی معتبر نیست.");
      }
      if (startOrder + validation.files.length > 8) {
        throw new TypeError("تعداد رسانه‌ها از سقف مجاز بیشتر است.");
      }

      const { data: userData, error: userError } = await client.auth.getUser();
      if (userError) throw userError;
      const userId = requirePermanentUser(userData, "برای بارگذاری رسانه ابتدا وارد حساب دائمی شو.");

      const completed = [];
      for (let index = 0; index < validation.files.length; index += 1) {
        const { file, mimeType } = uploadFiles[index];
        try {
        const sortOrder = startOrder + index;
        const localMediaId = localMediaIds?.[index] ?? sortOrder + 1;
        const journal = recoveryStore
          ? await recoveryStore.ensure({
            listingId, localMediaId, sortOrder, mimeType, byteSize: file.size,
          })
          : null;
        if (journal?.status === "finalized") {
          completed.push(journal.mediaId);
          if (typeof onProgress === "function") {
            try {
              onProgress(Object.freeze({
                completedCount: completed.length,
                totalCount: validation.files.length,
                sortOrder,
                mediaId: journal.mediaId,
              }));
            } catch { /* Presentation callbacks cannot interrupt recovery. */ }
          }
          continue;
        }
        let reservation;
        if (journal && journal.status !== "prepared") {
          reservation = {
            status: "reserved",
            reservationId: journal.reservationId,
            storagePath: journal.storagePath,
          };
        } else {
          const clientRequestId = journal?.clientRequestId ?? globalThis.crypto.randomUUID();
          reservation = unwrap(
            await client.functions.invoke("reserve-listing-media-upload", {
              body: { listingId, clientRequestId, mimeType, byteSize: file.size },
            }),
            "رزرو بارگذاری رسانه انجام نشد.",
          );
          if (reservation.status === "finalized" && UUID.test(reservation.mediaId)) {
            if (journal) {
              await recoveryStore.update({
                listingId, localMediaId,
                patch: { status: "reserved", reservationId: reservation.reservationId, storagePath: reservation.storagePath },
              });
              await recoveryStore.update({
                listingId, localMediaId, patch: { status: "uploaded" },
              });
              await recoveryStore.update({
                listingId, localMediaId, patch: { status: "finalized", mediaId: reservation.mediaId },
              });
            }
            completed.push(reservation.mediaId);
            continue;
          }
          if (!validReservation(reservation, userId, listingId, file, mimeType)) {
            throw new Error("پاسخ رزرو بارگذاری معتبر نیست؛ مسیر فایل با حساب یا آگهی تطابق ندارد.");
          }
          if (journal) {
            await recoveryStore.update({
              listingId, localMediaId,
              patch: {
                status: "reserved",
                reservationId: reservation.reservationId,
                storagePath: reservation.storagePath,
              },
            });
          }
        }
        if (!validReservation(reservation, userId, listingId, file, mimeType)) {
          throw new Error("رزرو ذخیره‌شده با حساب، آگهی یا نوع فایل تطابق ندارد.");
        }

        if (journal?.status === "uploaded") {
          if (typeof client.storage.from(BUCKET).download !== "function") {
            throw new Error("برای تأیید فایل بازیابی‌شده، بررسی امن Storage در دسترس نیست.");
          }
          const { data: existing, error: downloadError } =
            await client.storage.from(BUCKET).download(reservation.storagePath);
          if (downloadError || !await sameBlobBytes(existing, file)) {
            throw new Error("فایل محلی با نسخه بارگذاری‌شده یکسان نیست؛ برای جلوگیری از نهایی‌سازی فایل اشتباه، بازیابی متوقف شد.");
          }
        } else {
          const { error: uploadError } = await client.storage.from(BUCKET).upload(
            reservation.storagePath,
            file,
            { contentType: mimeType, upsert: false },
          );
          if (uploadError) {
            // A previous upload may have succeeded even when its response was
            // lost. Reuse the immutable object only after byte-for-byte proof.
            if (typeof client.storage.from(BUCKET).download !== "function") throw uploadError;
            const { data: existing, error: downloadError } =
              await client.storage.from(BUCKET).download(reservation.storagePath);
            if (downloadError || !await sameBlobBytes(existing, file)) {
              throw new Error("فایل ذخیره‌شده با نسخه محلی یکسان نیست؛ برای جلوگیری از جایگزینی ناامن، بازیابی متوقف شد.");
            }
          }
          if (journal) {
            await recoveryStore.update({
              listingId, localMediaId, patch: { status: "uploaded" },
            });
          }
        }

        const finalized = unwrap(
          await client.functions.invoke("finalize-listing-media", {
            body: {
              listingId,
              storagePath: reservation.storagePath,
              sourceByteSize: file.size,
              sortOrder,
            },
          }),
          "تأیید نهایی رسانه انجام نشد؛ وضعیت برای تلاش مجدد حفظ خواهد شد.",
        );
        if (finalized.status !== "finalized" || typeof finalized.mediaId !== "string" ||
            !UUID.test(finalized.mediaId)) {
          throw new Error("پاسخ تأیید نهایی رسانه معتبر نیست.");
        }
        if (journal) {
          await recoveryStore.update({
            listingId, localMediaId,
            patch: { status: "finalized", mediaId: finalized.mediaId },
          });
        }
        completed.push(finalized.mediaId);
        if (typeof onProgress === "function") {
          try {
            onProgress(Object.freeze({
              completedCount: completed.length,
              totalCount: validation.files.length,
              sortOrder: startOrder + index,
              mediaId: finalized.mediaId,
            }));
          } catch {
            // A presentation callback must never interrupt a successful upload.
          }
        }
        } catch (cause) {
          const error = new Error(cause?.message || "بارگذاری یکی از رسانه‌ها کامل نشد.");
          error.cause = cause;
          error.completedMediaIds = Object.freeze([...completed]);
          error.failedIndex = startOrder + index;
          error.listingId = listingId;
          throw error;
        }
      }
      return Object.freeze(completed);
    },

    async getDraftMediaProgress({ listingId }) {
      if (!validListingId(listingId)) throw new TypeError("شناسه پیش‌نویس معتبر نیست.");
      const { data: userData, error: userError } = await client.auth.getUser();
      if (userError) throw userError;
      const userId = requirePermanentUser(userData, "برای بازیابی پیش‌نویس ابتدا وارد حساب دائمی شو.");

      const { data: listing, error: listingError } = await client
        .from("listings")
        .select("id, owner_id, status, deleted_at, expires_at")
        .eq("id", listingId)
        .maybeSingle();
      if (listingError) throw listingError;
      const expiry = listing?.expires_at == null ? null : Date.parse(listing.expires_at);
      if (!listing || listing.owner_id !== userId ||
          listing.status !== "draft" || listing.deleted_at !== null ||
          (listing.expires_at != null && (!Number.isFinite(expiry) || expiry <= Date.now()))) {
        throw new Error("پیش‌نویس برای این حساب در دسترس نیست.");
      }

      const { data: media, error: mediaError } = await client
        .from("listing_media")
        .select("id, sort_order, mime_type, byte_size")
        .eq("listing_id", listingId)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true });
      if (mediaError) throw mediaError;
      if (!Array.isArray(media) || media.length > 8) {
        throw new Error("وضعیت رسانه‌های پیش‌نویس معتبر نیست.");
      }

      const uploadedMediaIds = [];
      for (let index = 0; index < media.length; index += 1) {
        const item = media[index];
        if (!item || !UUID.test(item.id) || item.sort_order !== index ||
            !Object.hasOwn(MEDIA_EXTENSIONS, item.mime_type) ||
            !Number.isInteger(item.byte_size) || item.byte_size < 1 ||
            item.byte_size > 52428800) {
          throw new Error("ترتیب یا مشخصات رسانه‌های ذخیره‌شده معتبر نیست.");
        }
        uploadedMediaIds.push(item.id.toLowerCase());
      }

      return Object.freeze({
        listingId: listing.id,
        uploadedMediaIds: Object.freeze(uploadedMediaIds),
        nextSortOrder: uploadedMediaIds.length,
        remainingSlots: 8 - uploadedMediaIds.length,
      });
    },

    async getPublishedMediaUrls({ listingId, mediaIds }) {
      if (!validListingId(listingId) || !Array.isArray(mediaIds) ||
          mediaIds.length < 1 || mediaIds.length > 8 ||
          mediaIds.some((id) => !validListingId(id)) ||
          new Set(mediaIds.map((id) => id.toLowerCase())).size !== mediaIds.length) {
        throw new TypeError("شناسه‌های رسانه معتبر نیستند.");
      }
      return unwrap(
        await client.functions.invoke("get-listing-media-urls", {
          body: { listingId, mediaIds },
        }),
        "دریافت نشانی امن رسانه انجام نشد.",
      );
    },

    async deleteFromDraft({ mediaId }) {
      if (!validListingId(mediaId)) throw new TypeError("شناسه رسانه معتبر نیست.");
      const { data: userData, error: userError } = await client.auth.getUser();
      if (userError) throw userError;
      requirePermanentUser(userData, "برای حذف رسانه ابتدا وارد حساب دائمی شو.");
      const result = unwrap(
        await client.functions.invoke("delete-listing-media", { body: { mediaId } }),
        "حذف رسانه انجام نشد.",
      );
      if (result.deleted !== true || result.mediaId !== mediaId) {
        throw new Error("پاسخ حذف رسانه معتبر نیست.");
      }
      return true;
    },
  });
}
