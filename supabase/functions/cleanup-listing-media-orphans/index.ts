import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const BUCKET = "listing-media";
const BATCH_SIZE = 30;
const MAX_ATTEMPTS = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PATH_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|mp4|webm)$/i;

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

function constantTimeEqual(a: string, b: string): boolean {
  const length = Math.max(a.length, b.length);
  let difference = a.length ^ b.length;
  for (let i = 0; i < length; i += 1) {
    difference |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return difference === 0;
}

function secretKey(): string {
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, string>;
      if (typeof parsed.default === "string" && parsed.default.length > 0) return parsed.default;
    } catch { /* use legacy secret below */ }
  }
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!legacy) throw new Error("Missing server configuration");
  return legacy;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
  if (req.headers.has("origin")) return json(403, { error: "browser_origin_not_allowed" });

  const expectedSecret = Deno.env.get("MEDIA_CLEANUP_SECRET");
  const suppliedSecret = req.headers.get("x-cleanup-secret") ?? "";
  if (!expectedSecret || !constantTimeEqual(expectedSecret, suppliedSecret)) {
    return json(401, { error: "unauthorized" });
  }

  const contentLength = req.headers.get("content-length");
  if (contentLength !== null && contentLength !== "0") {
    return json(400, { error: "empty_body_required" });
  }

  try {
    const url = Deno.env.get("SUPABASE_URL");
    if (!url) throw new Error("Missing server configuration");
    const admin = createClient(url, secretKey(), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    const { data: candidates, error: claimError } = await admin.rpc(
      "claim_listing_media_upload_orphans",
      { p_limit: BATCH_SIZE },
    );
    if (claimError || !Array.isArray(candidates)) {
      return json(503, { error: "cleanup_temporarily_unavailable" });
    }

    let deleted = 0;
    let alreadyAbsent = 0;
    let deferred = 0;

    for (const candidate of candidates as Array<{
      reservation_id?: unknown;
      storage_path?: unknown;
      attempt?: unknown;
      lease_token?: unknown;
    }>) {
      const reservationId = candidate?.reservation_id;
      const path = candidate?.storage_path;
      const attempt = candidate?.attempt;
      const leaseToken = candidate?.lease_token;
      if (typeof reservationId !== "string" || !UUID.test(reservationId)) {
        deferred += 1;
        continue;
      }
      if (typeof leaseToken !== "string" || !UUID.test(leaseToken) ||
          typeof path !== "string" || !PATH_PATTERN.test(path) ||
          !Number.isInteger(attempt) || (attempt as number) < 1 ||
          (attempt as number) > MAX_ATTEMPTS) {
        await admin.rpc("release_listing_media_upload_orphan", {
          p_reservation_id: reservationId,
          p_lease_token: leaseToken,
        });
        deferred += 1;
        continue;
      }

      // The path is validated against the database's owner/listing/file UUID shape.
      // Storage objects are removed only through the Storage API, never SQL DELETE.
      const { data: object, error: objectError } = await admin
        .schema("storage").from("objects")
        .select("id")
        .eq("bucket_id", BUCKET)
        .eq("name", path)
        .maybeSingle();

      if (objectError) {
        await admin.rpc("release_listing_media_upload_orphan", {
          p_reservation_id: reservationId,
          p_lease_token: leaseToken,
        });
        deferred += 1;
        continue;
      }

      if (object) {
        const { error: removeError } = await admin.storage.from(BUCKET).remove([path]);
        if (removeError) {
          await admin.rpc("release_listing_media_upload_orphan", {
            p_reservation_id: reservationId,
            p_lease_token: leaseToken,
          });
          deferred += 1;
          continue;
        }
        deleted += 1;
      } else {
        alreadyAbsent += 1;
      }

      const { data: completed, error: completeError } = await admin.rpc(
        "complete_listing_media_upload_orphan",
        { p_reservation_id: reservationId, p_lease_token: leaseToken },
      );
      if (completeError || completed !== true) {
        // The lease expires after ten minutes; the next worker can safely retry.
        deferred += 1;
      }
    }

    return json(200, {
      scanned: candidates.length,
      deleted,
      alreadyAbsent,
      deferred,
    });
  } catch {
    return json(503, { error: "cleanup_temporarily_unavailable" });
  }
});
