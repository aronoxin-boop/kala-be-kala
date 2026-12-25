import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { isCanonicalListingMediaPath, isJsonContentType, isListingPubliclyVisible, parseAllowedOrigins, SIGNED_MEDIA_URL_TTL_SECONDS } from "../_shared/media-delivery.ts";
import { canDeliverPublicListingMedia } from "../../../src/features/media/plate-redaction-policy.js";

const BUCKET = "listing-media";
const MAX_BODY_BYTES = 4096;
// Vehicle media remains private until a verified redacted derivative pipeline is deployed.
const MAX_MEDIA_IDS = 8;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(status: number, body: Record<string, unknown>, origin: string | null, allowed: Set<string>): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, private",
    "Pragma": "no-cache",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
  });
  if (origin && allowed.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "content-type, apikey, x-client-info");
    headers.set("Access-Control-Max-Age", "600");
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function secretKey(): string {
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, string>;
      if (typeof parsed.default === "string" && parsed.default.length > 0) return parsed.default;
    } catch { /* use legacy secret name below */ }
  }
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!legacy) throw new Error("Missing server configuration");
  return legacy;
}

async function readBody(req: Request): Promise<string | null> {
  if (!req.body) return null;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch { return null; }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return null; }
}

function parseInput(value: unknown): { listingId: string; mediaIds: string[] } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (typeof body.listingId !== "string" || !UUID.test(body.listingId)) return null;
  if (!Array.isArray(body.mediaIds) || body.mediaIds.length < 1 || body.mediaIds.length > MAX_MEDIA_IDS) return null;
  const mediaIds: string[] = [];
  for (const id of body.mediaIds) {
    if (typeof id !== "string" || !UUID.test(id)) return null;
    const normalized = id.toLowerCase();
    if (mediaIds.includes(normalized)) return null;
    mediaIds.push(normalized);
  }
  return { listingId: body.listingId.toLowerCase(), mediaIds };
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  const allowed = parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS"));
  if (!allowed) return new Response("Server configuration unavailable", { status: 503 });
  if (origin && !allowed.has(origin)) return json(403, { error: "origin_not_allowed" }, null, allowed);
  if (req.method === "OPTIONS") {
    if (!origin) return new Response(null, { status: 400 });
    return new Response(null, { status: 204, headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "content-type, apikey, x-client-info",
      "Access-Control-Max-Age": "600",
      "Vary": "Origin",
    }});
  }
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" }, origin, allowed);
  if (!isJsonContentType(req.headers.get("content-type"))) return json(415, { error: "unsupported_media_type" }, origin, allowed);
  const raw = await readBody(req);
  if (!raw) return json(400, { error: "invalid_request" }, origin, allowed);
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return json(400, { error: "invalid_request" }, origin, allowed); }
  const input = parseInput(parsed);
  if (!input) return json(400, { error: "invalid_request" }, origin, allowed);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    if (!url) throw new Error("Missing server configuration");
    const admin = createClient(url, secretKey(), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    const { data: listing, error: listingError } = await admin
      .from("listings")
      .select("id, owner_id, status, deleted_at, expires_at, category:categories!inner(slug)")
      .eq("id", input.listingId)
      .maybeSingle();
    if (listingError || !listing ||
        !isListingPubliclyVisible(listing.status, listing.deleted_at, listing.expires_at) ||
        !canDeliverPublicListingMedia((listing.category as { slug?: unknown } | null)?.slug)) {
      return json(404, { error: "media_unavailable" }, origin, allowed);
    }

    const { data: media, error: mediaError } = await admin
      .from("listing_media")
      .select("id, storage_path, mime_type, sort_order, deletion_state")
      .eq("listing_id", input.listingId)
      .in("id", input.mediaIds)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });
    if (mediaError || !media || media.length !== input.mediaIds.length ||
        media.some((item) => item.deletion_state !== "ready")) {
      return json(404, { error: "media_unavailable" }, origin, allowed);
    }

    const paths = media.map((item) => item.storage_path);
    if (media.some((item) =>
      !isCanonicalListingMediaPath(item.storage_path, listing.owner_id, input.listingId, item.mime_type)
    )) {
      return json(404, { error: "media_unavailable" }, origin, allowed);
    }

    const { data: signed, error: signedError } = await admin.storage
      .from(BUCKET)
      .createSignedUrls(paths, SIGNED_MEDIA_URL_TTL_SECONDS);
    if (signedError || !signed || signed.length !== media.length ||
        signed.some((item) => !item.signedUrl || item.error)) {
      return json(503, { error: "media_temporarily_unavailable" }, origin, allowed);
    }

    // Re-check publication after URL creation to narrow the pause/delete race.
    // URLs remain short-lived, and the next request will fail closed once hidden.
    const { data: currentListing, error: currentListingError } = await admin
      .from("listings")
      .select("id, status, deleted_at, expires_at, category:categories!inner(slug)")
      .eq("id", input.listingId)
      .maybeSingle();
    if (currentListingError || !currentListing ||
        !isListingPubliclyVisible(currentListing.status, currentListing.deleted_at, currentListing.expires_at) ||
        !canDeliverPublicListingMedia((currentListing.category as { slug?: unknown } | null)?.slug)) {
      return json(404, { error: "media_unavailable" }, origin, allowed);
    }

    return json(200, {
      media: media.map((item, index) => ({
        id: item.id,
        mimeType: item.mime_type,
        sortOrder: item.sort_order,
        url: signed[index].signedUrl,
      })),
    }, origin, allowed);
  } catch {
    return json(503, { error: "media_temporarily_unavailable" }, origin, allowed);
  }
});
