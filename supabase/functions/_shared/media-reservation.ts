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
