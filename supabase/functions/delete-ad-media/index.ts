import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { isJsonContentType, parseAllowedOrigins } from "../_shared/media-delivery.ts";

const BUCKET = "ad-media";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(
  status: number,
  body: Record<string, unknown>,
  origin: string | null,
  allowedOrigins: Set<string>,
): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, private",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
  });
  if (origin && allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "authorization, content-type, apikey, x-client-info");
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function secretKey(): string {
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, string>;
      if (typeof parsed.default === "string" && parsed.default.length > 0) return parsed.default;
    } catch {
      // Fall through to the legacy server-side secret name.
    }
  }
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!legacy) throw new Error("Missing server configuration");
  return legacy;
}

async function readLimitedBody(req: Request, maxBytes: number): Promise<string | null> {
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
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  const allowedOrigins = parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS"));
  if (!allowedOrigins) return new Response("Server configuration unavailable", { status: 503 });
  if (origin && !allowedOrigins.has(origin)) {
    return json(403, { error: "origin_not_allowed" }, null, allowedOrigins);
  }
  if (req.method === "OPTIONS") {
    if (!origin) return new Response(null, { status: 400 });
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
        "Access-Control-Max-Age": "600",
        "Vary": "Origin",
      },
    });
  }
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" }, origin, allowedOrigins);
  if (!isJsonContentType(req.headers.get("content-type"))) {
    return json(415, { error: "unsupported_media_type" }, origin, allowedOrigins);
  }
  const authorization = req.headers.get("authorization") ?? "";
  const bearer = authorization.match(/^Bearer\s+(.+)$/i);
  if (!bearer) return json(401, { error: "unauthorized" }, origin, allowedOrigins);

  const rawBody = await readLimitedBody(req, 1024);
  if (!rawBody) return json(400, { error: "invalid_request" }, origin, allowedOrigins);
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return json(400, { error: "invalid_request" }, origin, allowedOrigins);
  }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      typeof (body as Record<string, unknown>).mediaId !== "string" ||
      !UUID_PATTERN.test((body as Record<string, string>).mediaId)) {
    return json(400, { error: "invalid_request" }, origin, allowedOrigins);
  }
  const mediaId = (body as Record<string, string>).mediaId.toLowerCase();

  try {
    const url = Deno.env.get("SUPABASE_URL");
    if (!url) throw new Error("Missing server configuration");
    const admin = createClient(url, secretKey(), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data: authData, error: authError } = await admin.auth.getUser(bearer[1]);
    if (authError || !authData.user) return json(401, { error: "unauthorized" }, origin, allowedOrigins);

    // Consume an atomic per-user quota only after Auth has verified the JWT.
    // This does not trust caller-supplied identity or spoofable IP headers.
    const { data: quotaAllowed, error: quotaError } = await admin.rpc(
      "consume_ad_media_delete_quota",
      { p_user_id: authData.user.id },
    );
    if (quotaError) return json(503, { error: "media_delete_temporarily_unavailable" }, origin, allowedOrigins);
    if (quotaAllowed !== true) {
      const limited = json(429, { error: "rate_limit_exceeded" }, origin, allowedOrigins);
      limited.headers.set("Retry-After", "60");
      return limited;
    }

    // The claim RPC verifies owner + draft status and changes state to deleting.
    // It is retryable: if Storage deletion succeeded but final DB cleanup failed,
    // the same owner can retry and finish the operation.
    const { data: storagePath, error: claimError } = await admin.rpc(
      "claim_ad_media_delete",
      { p_owner_id: authData.user.id, p_media_id: mediaId },
    );
    if (claimError) return json(404, { error: "media_unavailable" }, origin, allowedOrigins);
    if (typeof storagePath !== "string" || !storagePath) {
      return json(404, { error: "media_unavailable" }, origin, allowedOrigins);
    }

    const { error: removeError } = await admin.storage.from(BUCKET).remove([storagePath]);
    if (removeError) {
      // Fail closed: keep deletion_state=deleting. Never re-expose a file when
      // Storage reports an uncertain outcome; the owner can safely retry.
      return json(503, { error: "media_delete_pending_retry" }, origin, allowedOrigins);
    }

    const { data: finished, error: finishError } = await admin.rpc(
      "finish_ad_media_delete",
      {
        p_owner_id: authData.user.id,
        p_media_id: mediaId,
        p_storage_path: storagePath,
      },
    );
    if (finishError || finished !== true) {
      // Keep deletion_state=deleting so the media cannot be signed or displayed.
      // A retry can repeat Storage remove and finish the metadata deletion.
      return json(503, { error: "media_delete_pending_retry" }, origin, allowedOrigins);
    }
    return json(200, { deleted: true, mediaId }, origin, allowedOrigins);
  } catch {
    return json(503, { error: "media_delete_temporarily_unavailable" }, origin, allowedOrigins);
  }
});
