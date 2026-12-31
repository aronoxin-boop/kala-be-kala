// Server-side allowlist: never trust the browser's filename or caller-supplied Storage path.
export const MAX_MEDIA_UPLOAD_BYTES = 50 * 1024 * 1024;

const MEDIA_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

export type MediaReservationInput = {
  adId: string;
  mimeType: string;
  byteSize: number;
  extension: string;
};

export function parseMediaReservationInput(value: unknown): MediaReservationInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (typeof body.adId !== "string" || !/^[1-9][0-9]{0,17}$/.test(body.adId)) {
    return null;
  }
  if (typeof body.mimeType !== "string") return null;
  const mimeType = body.mimeType.trim().toLowerCase();
  const extension = MEDIA_EXTENSIONS[mimeType];
  if (!extension) return null;
  if (typeof body.byteSize !== "number" || !Number.isSafeInteger(body.byteSize) ||
    body.byteSize < 1 || body.byteSize > MAX_MEDIA_UPLOAD_BYTES) return null;

  return { adId: body.adId, mimeType, byteSize: body.byteSize, extension };
}


// Canonical listing model: UUID listing IDs are distinct from legacy numeric ad IDs.
const LISTING_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type ListingMediaReservationInput = {
  listingId: string;
  clientRequestId: string;
  mimeType: string;
  byteSize: number;
  extension: string;
};

export function parseListingMediaReservationInput(
  value: unknown,
): ListingMediaReservationInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (typeof body.listingId !== "string" ||
      !LISTING_UUID_PATTERN.test(body.listingId)) return null;
  if (typeof body.clientRequestId !== "string" ||
      !LISTING_UUID_PATTERN.test(body.clientRequestId)) return null;
  if (typeof body.mimeType !== "string") return null;
  const mimeType = body.mimeType.trim().toLowerCase();
  const extension = MEDIA_EXTENSIONS[mimeType];
  if (!extension) return null;
  if (typeof body.byteSize !== "number" || !Number.isSafeInteger(body.byteSize) ||
      body.byteSize < 1 || body.byteSize > MAX_MEDIA_UPLOAD_BYTES) return null;
  return {
    listingId: body.listingId.toLowerCase(),
    clientRequestId: body.clientRequestId.toLowerCase(),
    mimeType,
    byteSize: body.byteSize,
    extension,
  };
}
