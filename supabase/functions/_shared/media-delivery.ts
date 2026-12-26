export const SIGNED_MEDIA_URL_TTL_SECONDS = 120;
export const MAX_MEDIA_IDS_PER_REQUEST = 8;

export function isJsonContentType(value: string | null): boolean {
  if (!value) return false;
  const mediaType = value.split(";", 1)[0].trim().toLowerCase();
  return mediaType === "application/json";
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Accept only a verified, non-anonymous Supabase Auth user. */
export function isPermanentAuthUser(user: unknown): user is { id: string; is_anonymous: false } {
  if (!user || typeof user !== "object" || Array.isArray(user)) return false;
  const candidate = user as Record<string, unknown>;
  return typeof candidate.id === "string" &&
    UUID_PATTERN.test(candidate.id) &&
    candidate.is_anonymous === false;
}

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

const LISTING_MEDIA_EXTENSIONS: Record<string, string[]> = {
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/webp": ["webp"],
  "video/mp4": ["mp4"],
  "video/webm": ["webm"],
};

export function isCanonicalListingMediaPath(
  path: unknown,
  ownerId: unknown,
  listingId: unknown,
  mimeType: unknown,
): path is string {
  if (typeof path !== "string" || typeof ownerId !== "string" ||
      typeof listingId !== "string" || typeof mimeType !== "string" ||
      !UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(listingId)) return false;
  const extensions = LISTING_MEDIA_EXTENSIONS[mimeType];
  if (!extensions) return false;
  const parts = path.split("/");
  if (parts.length !== 3 || parts[0].toLowerCase() !== ownerId.toLowerCase() ||
      parts[1].toLowerCase() !== listingId.toLowerCase()) return false;
  const match = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([a-z0-9]+)$/i.exec(parts[2]);
  return Boolean(match && UUID_PATTERN.test(match[1]) &&
    extensions.includes(match[2].toLowerCase()));
}

export function isListingPubliclyVisible(
  status: unknown,
  deletedAt: unknown,
  expiresAt: unknown,
  nowMs = Date.now(),
): boolean {
  if (status !== "active" || deletedAt !== null) return false;
  if (expiresAt === null) return true;
  if (typeof expiresAt !== "string") return false;
  const expiryMs = Date.parse(expiresAt);
  return Number.isFinite(expiryMs) && expiryMs > nowMs;
}
