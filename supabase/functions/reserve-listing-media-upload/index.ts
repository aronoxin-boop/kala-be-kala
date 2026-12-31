import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { isJsonContentType, isPermanentAuthUser, parseAllowedOrigins } from "../_shared/media-delivery.ts";
import { parseListingMediaReservationInput } from "../_shared/media-reservation.ts";

const MAX_BODY_BYTES = 4096;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function responseHeaders(origin: string | null, allowedOrigins: Set<string>): Headers {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, private",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
  });
  if (origin && allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info");
    headers.set("Access-Control-Max-Age", "600");
  }
  return headers;
}

function json(status: number, body: Record<string, unknown>, origin: string | null, allowedOrigins: Set<string>): Response {
  return new Response(JSON.stringify(body), { status, headers: responseHeaders(origin, allowedOrigins) });
}

function keyFromJsonEnv(name: string): string | null {
  const raw = Deno.env.get(name);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, string>;
    return typeof parsed.default === "string" && parsed.default.length > 0 ? parsed.default : null;
  } catch { return null; }
}

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error("Missing server configuration");
  return value;
}

function getProjectKeys() {
  const publishable = keyFromJsonEnv("SUPABASE_PUBLISHABLE_KEYS") ?? Deno.env.get("SUPABASE_ANON_KEY");
  const secret = keyFromJsonEnv("SUPABASE_SECRET_KEYS") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!publishable || !secret) throw new Error("Missing server configuration");
  return { publishable, secret };
}

async function readLimitedBody(req: Request): Promise<string | null> {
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
      if (total > MAX_BODY_BYTES) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  } catch { return null; }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return null; }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  const allowedOrigins = parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS"));
  if (!allowedOrigins) return new Response("Server configuration unavailable", { status: 503 });
  if (origin && !allowedOrigins.has(origin)) return json(403, { error: "origin_not_allowed" }, null, allowedOrigins);
  if (req.method === "OPTIONS") {
    if (!origin) return new Response(null, { status: 400 });
    return new Response(null, { status: 204, headers: responseHeaders(origin, allowedOrigins) });
  }
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" }, origin, allowedOrigins);

  const authorization = req.headers.get("authorization") ?? "";
  const bearer = /^Bearer\s+(.+)$/i.exec(authorization);
  if (!bearer) return json(401, { error: "unauthorized" }, origin, allowedOrigins);
  if (!isJsonContentType(req.headers.get("content-type"))) return json(415, { error: "unsupported_media_type" }, origin, allowedOrigins);

  const contentLength = req.headers.get("content-length");
  if (contentLength !== null) {
    if (!/^[0-9]+$/.test(contentLength)) return json(400, { error: "invalid_request" }, origin, allowedOrigins);
    if (Number(contentLength) > MAX_BODY_BYTES) return json(413, { error: "request_too_large" }, origin, allowedOrigins);
  }
  const rawBody = await readLimitedBody(req);
  if (!rawBody) return json(400, { error: "invalid_request" }, origin, allowedOrigins);
  let body: unknown;
  try { body = JSON.parse(rawBody); } catch { return json(400, { error: "invalid_request" }, origin, allowedOrigins); }
  const input = parseListingMediaReservationInput(body);
  if (!input || !UUID.test(input.clientRequestId)) return json(400, { error: "invalid_request" }, origin, allowedOrigins);

  try {
    const projectUrl = requiredEnv("SUPABASE_URL");
    const { publishable, secret } = getProjectKeys();
    const authClient = createClient(projectUrl, publishable, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(bearer[1]);
    const user = authData?.user;
    if (authError || !isPermanentAuthUser(user)) return json(401, { error: "unauthorized" }, origin, allowedOrigins);

    const admin = createClient(projectUrl, secret, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data, error } = await admin.rpc("reserve_listing_media_upload_idempotent", {
      p_owner_id: user.id,
      p_listing_id: input.listingId,
      p_client_request_id: input.clientRequestId,
      p_mime_type: input.mimeType,
      p_expected_byte_size: input.byteSize,
    });
    const row = Array.isArray(data) ? data[0] : null;
    if (error || !row || typeof row.reservation_id !== "string" ||
        typeof row.storage_path !== "string" || !["reserved", "expired", "finalized"].includes(row.reservation_status)) {
      return json(409, { error: "media_upload_reservation_denied" }, origin, allowedOrigins);
    }
    if (row.reservation_status === "expired") {
      return json(409, { error: "media_upload_reservation_expired" }, origin, allowedOrigins);
    }
    if (row.reservation_status === "finalized") {
      if (typeof row.media_id !== "string" || !UUID.test(row.media_id)) {
        return json(409, { error: "media_upload_reservation_denied" }, origin, allowedOrigins);
      }
      return json(200, {
        reservationId: row.reservation_id,
        storagePath: row.storage_path,
        status: "finalized",
        mediaId: row.media_id,
      }, origin, allowedOrigins);
    }
    return json(200, {
      reservationId: row.reservation_id,
      storagePath: row.storage_path,
      maxFileBytes: 52428800,
      processedPathReserved: true,
      uploadExpiresIn: 900,
      status: "reserved",
    }, origin, allowedOrigins);
  } catch {
    return json(500, { error: "internal_error" }, origin, allowedOrigins);
  }
});
