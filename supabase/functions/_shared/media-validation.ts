export const MAX_MEDIA_BYTES = 50 * 1024 * 1024;

const MEDIA_TYPES = {
  "jpg": "image/jpeg",
  "jpeg": "image/jpeg",
  "png": "image/png",
  "webp": "image/webp",
  "mp4": "video/mp4",
  "webm": "video/webm",
} as const;

type MediaExtension = keyof typeof MEDIA_TYPES;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MediaValidationInput = {
  storagePath: string;
  authenticatedUserId: string;
  adId: string;
  declaredContentType: string;
  byteSize: number;
  headerBytes: Uint8Array;
};

export type MediaValidationResult =
  | { ok: true; extension: MediaExtension; contentType: string }
  | { ok: false; reason: string };

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.slice(start, end));
}

function hasSignature(extension: MediaExtension, bytes: Uint8Array): boolean {
  switch (extension) {
    case "jpg":
    case "jpeg":
      return bytes.length >= 3 &&
        bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case "png":
      return bytes.length >= 8 &&
        bytes[0] === 0x89 && ascii(bytes, 1, 4) === "PNG" &&
        bytes[4] === 0x0d && bytes[5] === 0x0a &&
        bytes[6] === 0x1a && bytes[7] === 0x0a;
    case "webp":
      return bytes.length >= 12 &&
        ascii(bytes, 0, 4) === "RIFF" &&
        ascii(bytes, 8, 12) === "WEBP";
    case "mp4":
      return bytes.length >= 12 &&
        ascii(bytes, 4, 8) === "ftyp";
    case "webm":
      return bytes.length >= 4 &&
        bytes[0] === 0x1a && bytes[1] === 0x45 &&
        bytes[2] === 0xdf && bytes[3] === 0xa3;
  }
}

export function validateMediaObject(
  input: MediaValidationInput,
): MediaValidationResult {
  const userId = input.authenticatedUserId.toLowerCase();
  if (!UUID_PATTERN.test(userId)) {
    return { ok: false, reason: "invalid_authenticated_user" };
  }

  if (!/^[1-9][0-9]*$/.test(input.adId)) {
    return { ok: false, reason: "invalid_ad_id" };
  }

  if (!Number.isSafeInteger(input.byteSize) ||
    input.byteSize < 1 || input.byteSize > MAX_MEDIA_BYTES) {
    return { ok: false, reason: "invalid_file_size" };
  }

  const segments = input.storagePath.split("/");
  if (segments.length !== 3 || segments[0].toLowerCase() !== userId ||
    segments[1] !== input.adId) {
    return { ok: false, reason: "invalid_storage_path" };
  }

  const filenameMatch = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(jpg|jpeg|png|webp|mp4|webm)$/i
    .exec(segments[2]);
  if (!filenameMatch || !UUID_PATTERN.test(filenameMatch[1])) {
    return { ok: false, reason: "invalid_storage_filename" };
  }

  const extension = filenameMatch[2].toLowerCase() as MediaExtension;
  const expectedContentType = MEDIA_TYPES[extension];
  if (input.declaredContentType.toLowerCase() !== expectedContentType) {
    return { ok: false, reason: "content_type_extension_mismatch" };
  }

  if (!hasSignature(extension, input.headerBytes)) {
    return { ok: false, reason: "file_signature_mismatch" };
  }

  return {
    ok: true,
    extension,
    contentType: expectedContentType,
  };
}


// Read a bounded prefix from an untrusted response stream. Never buffer the
// entire object just because an upstream server returned an unexpected range.
export async function readExactBytes(
  stream: ReadableStream<Uint8Array> | null,
  expectedBytes: number,
): Promise<Uint8Array | null> {
  if (!stream || !Number.isSafeInteger(expectedBytes) || expectedBytes < 1 || expectedBytes > 64) {
    return null;
  }
  const reader = stream.getReader();
  const result = new Uint8Array(expectedBytes);
  let offset = 0;
  try {
    while (offset < expectedBytes) {
      const { value, done } = await reader.read();
      if (done || !value) return null;
      if (value.byteLength > expectedBytes - offset) {
        await reader.cancel();
        return null;
      }
      result.set(value, offset);
      offset += value.byteLength;
    }
    await reader.cancel();
    return result;
  } catch {
    try { await reader.cancel(); } catch { /* no-op */ }
    return null;
  }
}


// Canonical UUID listing validator. Kept separate from the legacy numeric ad validator.
export type ListingMediaValidationInput = Omit<MediaValidationInput, "adId"> & {
  listingId: string;
};

export function validateListingMediaObject(
  input: ListingMediaValidationInput,
): MediaValidationResult {
  const userId = input.authenticatedUserId.toLowerCase();
  const listingId = input.listingId.toLowerCase();
  if (!UUID_PATTERN.test(userId) || !UUID_PATTERN.test(listingId)) {
    return { ok: false, reason: "invalid_listing_identity" };
  }
  if (!Number.isSafeInteger(input.byteSize) ||
      input.byteSize < 1 || input.byteSize > MAX_MEDIA_BYTES) {
    return { ok: false, reason: "invalid_file_size" };
  }
  const segments = input.storagePath.split("/");
  if (segments.length !== 3 ||
      segments[0].toLowerCase() !== userId ||
      segments[1].toLowerCase() !== listingId) {
    return { ok: false, reason: "invalid_storage_path" };
  }
  const filenameMatch = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(jpg|jpeg|png|webp|mp4|webm)$/i
    .exec(segments[2]);
  if (!filenameMatch || !UUID_PATTERN.test(filenameMatch[1])) {
    return { ok: false, reason: "invalid_storage_filename" };
  }
  const extension = filenameMatch[2].toLowerCase() as MediaExtension;
  const expectedContentType = MEDIA_TYPES[extension];
  if (input.declaredContentType.toLowerCase() !== expectedContentType) {
    return { ok: false, reason: "content_type_extension_mismatch" };
  }
  if (!hasSignature(extension, input.headerBytes)) {
    return { ok: false, reason: "file_signature_mismatch" };
  }
  return { ok: true, extension, contentType: expectedContentType };
}
