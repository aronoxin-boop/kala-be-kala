import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const BUCKET = "ad-media";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, private",
      "X-Content-Type-Options": "nosniff",
    },
  });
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

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
  const authorization = req.headers.get("authorization") ?? "";
  const bearer = authorization.match(/^Bearer\s+(.+)$/i);
  if (!bearer) return json(401, { error: "unauthorized" });

  let body: unknown;
  try {
    const raw = await req.text();
    if (raw.length > 1024) return json(413, { error: "request_too_large" });
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: "invalid_request" });
  }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      typeof (body as Record<string, unknown>).mediaId !== "string" ||
      !UUID_PATTERN.test((body as Record<string, string>).mediaId)) {
    return json(400, { error: "invalid_request" });
  }
  const mediaId = (body as Record<string, string>).mediaId.toLowerCase();

  try {
    const url = Deno.env.get("SUPABASE_URL");
    if (!url) throw new Error("Missing server configuration");
    const admin = createClient(url, secretKey(), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data: authData, error: authError } = await admin.auth.getUser(bearer[1]);
    if (authError || !authData.user) return json(401, { error: "unauthorized" });

    // The claim RPC verifies owner + draft status and changes state to deleting.
    // It is retryable: if Storage deletion succeeded but final DB cleanup failed,
    // the same owner can retry and finish the operation.
    const { data: storagePath, error: claimError } = await admin.rpc(
      "claim_ad_media_delete",
      { p_owner_id: authData.user.id, p_media_id: mediaId },
    );
    if (claimError) return json(404, { error: "media_unavailable" });
    if (typeof storagePath !== "string" || !storagePath) {
      return json(404, { error: "media_unavailable" });
    }

    const { error: removeError } = await admin.storage.from(BUCKET).remove([storagePath]);
    if (removeError) {
      await admin.rpc("release_ad_media_delete", {
        p_owner_id: authData.user.id,
        p_media_id: mediaId,
      });
      return json(503, { error: "media_delete_temporarily_unavailable" });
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
      return json(503, { error: "media_delete_pending_retry" });
    }
    return json(200, { deleted: true, mediaId });
  } catch {
    return json(503, { error: "media_delete_temporarily_unavailable" });
  }
});
