import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const BUCKET = "ad-media";
const BATCH_SIZE = 50;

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
  const expectedSecret = Deno.env.get("MEDIA_CLEANUP_SECRET");
  const suppliedSecret = req.headers.get("x-cleanup-secret");
  if (!expectedSecret || !suppliedSecret || suppliedSecret !== expectedSecret) {
    return json(401, { error: "unauthorized" });
  }

  try {
    const url = Deno.env.get("SUPABASE_URL");
    if (!url) throw new Error("Missing server configuration");
    const admin = createClient(url, secretKey(), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    const { data: candidates, error: claimError } = await admin.rpc(
      "claim_ad_media_orphans",
      { p_limit: BATCH_SIZE },
    );
    if (claimError || !Array.isArray(candidates)) {
      return json(503, { error: "cleanup_temporarily_unavailable" });
    }

    let deleted = 0;
    let deferred = 0;
    for (const candidate of candidates as Array<{ storage_path?: unknown }>) {
      const path = candidate?.storage_path;
      if (typeof path !== "string" || !path) {
        deferred += 1;
        continue;
      }

      // Deletion always goes through Storage API. Never DELETE storage.objects
      // with SQL: that would leave the underlying object behind.
      const { error: removeError } = await admin.storage.from(BUCKET).remove([path]);
      if (removeError) {
        await admin.rpc("release_ad_media_orphan", { p_storage_path: path });
        deferred += 1;
        continue;
      }

      const { data: completed, error: completeError } = await admin.rpc(
        "complete_ad_media_orphan",
        { p_storage_path: path },
      );
      if (completeError || completed !== true) {
        // Leave the queue item to be reclaimed after its 10-minute lease.
        deferred += 1;
        continue;
      }
      deleted += 1;
    }

    return json(200, { scanned: candidates.length, deleted, deferred });
  } catch {
    return json(503, { error: "cleanup_temporarily_unavailable" });
  }
});
