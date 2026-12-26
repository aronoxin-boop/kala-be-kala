import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { isJsonContentType, isPermanentAuthUser, parseAllowedOrigins } from "../_shared/media-delivery.ts";

const MAX_BODY_BYTES = 2048;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(status: number, body: Record<string, unknown>, origin: string | null, allowed: Set<string>): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, private",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
  });
  if (origin && allowed.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info");
    headers.set("Access-Control-Max-Age", "600");
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function getKeys() {
  const publishable = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  const secret = Deno.env.get("SUPABASE_SECRET_KEYS");
  let anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  let service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  try { if (publishable) anon = JSON.parse(publishable).default ?? anon; } catch { /* legacy fallback */ }
  try { if (secret) service = JSON.parse(secret).default ?? service; } catch { /* legacy fallback */ }
  if (!anon || !service) throw new Error("Missing server configuration");
  return { anon, service };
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
      if (total > MAX_BODY_BYTES) { await reader.cancel(); return null; }
      chunks.push(value);
    }
  } catch { return null; }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return null; }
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
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Max-Age": "600",
      "Vary": "Origin",
    }});
  }
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" }, origin, allowed);
  const authorization = req.headers.get("authorization") ?? "";
  const bearer = /^Bearer\s+(.+)$/i.exec(authorization);
  if (!bearer) return json(401, { error: "unauthorized" }, origin, allowed);
  if (!isJsonContentType(req.headers.get("content-type"))) return json(415, { error: "unsupported_media_type" }, origin, allowed);
  const raw = await readBody(req);
  if (!raw) return json(400, { error: "invalid_request" }, origin, allowed);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return json(400, { error: "invalid_request" }, origin, allowed); }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      typeof (body as Record<string, unknown>).mediaId !== "string" ||
      !UUID.test((body as Record<string, unknown>).mediaId as string)) {
    return json(400, { error: "invalid_request" }, origin, allowed);
  }
  const mediaId = ((body as Record<string, unknown>).mediaId as string).toLowerCase();

  try {
    const projectUrl = Deno.env.get("SUPABASE_URL");
    if (!projectUrl) throw new Error("Missing server configuration");
    const { anon, service } = getKeys();
    const authClient = createClient(projectUrl, anon, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(bearer[1]);
    const user = authData?.user;
    if (authError || !isPermanentAuthUser(user)) return json(401, { error: "unauthorized" }, origin, allowed);

    const admin = createClient(projectUrl, service, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data: quotaAllowed, error: quotaError } = await admin.rpc(
      "consume_listing_media_delete_quota", { p_owner_id: user.id },
    );
    if (quotaError || quotaAllowed !== true) return json(429, { error: "rate_limit_exceeded" }, origin, allowed);

    const { data: storagePath, error: claimError } = await admin.rpc(
      "claim_listing_media_delete", { p_owner_id: user.id, p_media_id: mediaId },
    );
    if (claimError || typeof storagePath !== "string") {
      return json(404, { error: "media_unavailable" }, origin, allowed);
    }

    const parts = storagePath.split("/");
    if (parts.length !== 3 || parts[0].toLowerCase() !== user.id.toLowerCase() ||
        !UUID.test(parts[1]) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|jpeg|png|webp|mp4|webm)$/i.test(parts[2])) {
      await admin.rpc("restore_listing_media_after_delete_failure", { p_owner_id: user.id, p_media_id: mediaId });
      return json(503, { error: "media_temporarily_unavailable" }, origin, allowed);
    }

    // Reconcile Storage state before retrying deletion. If the previous request
    // removed the object but lost its response before metadata finalization,
    // a retry must finish the metadata step rather than trying to restore a
    // now-missing object to the user's visible media list.
    const { data: object, error: objectError } = await admin
      .schema("storage").from("objects")
      .select("id")
      .eq("bucket_id", "listing-media")
      .eq("name", storagePath)
      .maybeSingle();
    if (objectError) {
      // Keep the row in 'deleting': a later retry can safely reconcile it.
      return json(503, { error: "media_temporarily_unavailable" }, origin, allowed);
    }

    if (object) {
      const { error: removeError } = await admin.storage.from("listing-media").remove([storagePath]);
      if (removeError) {
        // Storage removal can succeed remotely while its response is lost.
        // Do not reset to 'ready'; retry will check object existence first.
        return json(503, { error: "media_temporarily_unavailable" }, origin, allowed);
      }
    }

    const { data: deleted, error: finishError } = await admin.rpc(
      "finish_listing_media_delete", { p_owner_id: user.id, p_media_id: mediaId },
    );
    if (finishError || deleted !== true) return json(503, { error: "media_temporarily_unavailable" }, origin, allowed);
    return json(200, { deleted: true, mediaId }, origin, allowed);
  } catch {
    return json(503, { error: "media_temporarily_unavailable" }, origin, allowed);
  }
});
