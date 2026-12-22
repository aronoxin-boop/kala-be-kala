export const SIGNED_MEDIA_URL_TTL_SECONDS = 120;
export const MAX_MEDIA_IDS_PER_REQUEST = 8;

export function isJsonContentType(value: string | null): boolean {
  if (!value) return false;
  const mediaType = value.split(";", 1)[0].trim().toLowerCase();
  return mediaType === "application/json";
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MediaDeliveryRequest = {
  adId: string;
  mediaIds: string[];
};

export function parseMediaDeliveryRequest(value: unknown): MediaDeliveryRequest | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (typeof body.adId !== "string" || !/^[1-9][0-9]{0,17}$/.test(body.adId)) {
    return null;
  }
  if (!Array.isArray(body.mediaIds) || body.mediaIds.length < 1 ||
    body.mediaIds.length > MAX_MEDIA_IDS_PER_REQUEST) return null;

  const mediaIds: string[] = [];
  for (const id of body.mediaIds) {
    if (typeof id !== "string" || !UUID_PATTERN.test(id)) return null;
    const normalized = id.toLowerCase();
    if (mediaIds.includes(normalized)) return null;
    mediaIds.push(normalized);
  }
  return { adId: body.adId, mediaIds };
}

export function parseAllowedOrigins(value: string | undefined): Set<string> | null {
  if (!value) return null;
  const origins = value.split(",").map((item) => item.trim()).filter(Boolean);
  if (origins.length === 0) return null;
  const normalized = new Set<string>();
  for (const origin of origins) {
    try {
      const parsed = new URL(origin);
      const isLoopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
      const secureTransport = parsed.protocol === "https:" ||
        (parsed.protocol === "http:" && isLoopback);
      if (!secureTransport || parsed.origin !== origin ||
        parsed.username || parsed.password) return null;
      normalized.add(parsed.origin);
    } catch {
      return null;
    }
  }
  return normalized.size > 0 ? normalized : null;
}
