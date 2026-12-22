import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import {
  parseAllowedOrigins,
  parseMediaDeliveryRequest,
  SIGNED_MEDIA_URL_TTL_SECONDS,
} from "../_shared/media-delivery.ts";

const BUCKET = "ad-media";
const MAX_BODY_BYTES = 4096;

function json(
  status: number,
  body: Record<string, unknown>,
  origin: string | null,
  allowedOrigins: Set<string>,
): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, private",
    "Pragma": "no-cache",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
  });
  if (origin && allowedOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "content-type, apikey, x-client-info");
  }
  return new Response(JSON.stringify(body), { status, headers });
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
      if (total > MAX_BODY_BYTES) {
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

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error("Missing server configuration");
  return value;
}

function secretKey(): string {
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, string>;
      if (typeof parsed.default === "string" && parsed.default.length > 0) {
        return parsed.default;
      }
    } catch {
      // Fall through to the legacy server-side secret name.
    }
  }
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!legacy) throw new Error("Missing server configuration");
  return legacy;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  const allowedOrigins = parseAllowedOrigins(Deno.env.get("ALLOWED_ORIGINS"));
  if (!allowedOrigins) {
    return new Response("Server configuration unavailable", { status: 503 });
  }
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
        "Access-Control-Allow-Headers": "content-type, apikey, x-client-info",
        "Access-Control-Max-Age": "600",
        "Vary": "Origin",
      },
    });
  }
  if (req.method !== "POST") {
    return json(405, { error: "method_not_allowed" }, origin, allowedOrigins);
  }
  const contentType = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return json(415, { error: "unsupported_media_type" }, origin, allowedOrigins);
  }
  const rawBody = await readLimitedBody(req);
  if (!rawBody) return json(400, { error: "invalid_request" }, origin, allowedOrigins);

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return json(400, { error: "invalid_request" }, origin, allowedOrigins);
  }
  const input = parseMediaDeliveryRequest(body);
  if (!input) return json(400, { error: "invalid_request" }, origin, allowedOrigins);

  try {
    const admin = createClient(requiredEnv("SUPABASE_URL"), secretKey(), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    // Public delivery is permitted only for active ads. Caller-supplied paths,
    // bucket names, MIME types and ownership are never trusted.
    const { data: ad, error: adError } = await admin
      .from("ads")
      .select("id, status")
      .eq("id", input.adId)
      .maybeSingle();
    if (adError || !ad || ad.status !== "active") {
      return json(404, { error: "media_unavailable" }, origin, allowedOrigins);
    }

    const { data: media, error: mediaError } = await admin
      .from("ad_media")
      .select("id, ad_id, storage_path, mime_type, sort_order, deletion_state")
      .eq("ad_id", input.adId)
      .in("id", input.mediaIds)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });

    if (mediaError || !media || media.length !== input.mediaIds.length || media.some((item) => item.deletion_state !== "ready")) {
      return json(404, { error: "media_unavailable" }, origin, allowedOrigins);
    }

    const results = await Promise.all(media.map(async (item) => {
      const { data, error } = await admin.storage
        .from(BUCKET)
        .createSignedUrl(item.storage_path, SIGNED_MEDIA_URL_TTL_SECONDS);
      if (error || !data?.signedUrl) throw new Error("Media signing failed");
      return {
        mediaId: item.id,
        mimeType: item.mime_type,
        sortOrder: item.sort_order,
        url: data.signedUrl,
        expiresIn: SIGNED_MEDIA_URL_TTL_SECONDS,
      };
    }));

    return json(200, { media: results }, origin, allowedOrigins);
  } catch {
    return json(503, { error: "media_temporarily_unavailable" }, origin, allowedOrigins);
  }
});
