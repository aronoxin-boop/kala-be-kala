import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { readExactBytes, validateListingMediaObject } from "../_shared/media-validation.ts";
import { isJsonContentType, isPermanentAuthUser, parseAllowedOrigins } from "../_shared/media-delivery.ts";

const BUCKET = "listing-media";
const SIGNED_URL_TTL_SECONDS = 60;
const HEADER_RANGE_END = 15;
const MAX_BODY_BYTES = 4096;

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
    headers.set(
      "Access-Control-Allow-Headers",
      "authorization, apikey, content-type, x-client-info",
    );
    headers.set("Access-Control-Max-Age", "600");
  }
  return headers;
}

function json(
  status: number,
  body: Record<string, unknown>,
  origin: string | null,
  allowedOrigins: Set<string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: responseHeaders(origin, allowedOrigins),
  });
}

function keyFromJsonEnv(name: string): string | null {
  const raw = Deno.env.get(name);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, string>;
    return typeof parsed.default === "string" && parsed.default.length > 0
      ? parsed.default
      : null;
  } catch {
    return null;
  }
}

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error("Missing server configuration");
  return value;
}

function parseRequestBody(value: unknown): {
  listingId: string;
  storagePath: string;
  sortOrder: number;
} | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (typeof body.listingId !== "string") return null;
  if (typeof body.storagePath !== "string" || body.storagePath.length > 256) return null;

  const listingId = String(body.listingId);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(listingId)) return null;

  const sortOrder = body.sortOrder === undefined ? 0 : body.sortOrder;
  if (!Number.isInteger(sortOrder) || (sortOrder as number) < 0 ||
    (sortOrder as number) > 7) return null;

  return { listingId: listingId.toLowerCase(), storagePath: body.storagePath, sortOrder: sortOrder as number };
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
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}


function pathBelongsToUser(path: string, userId: string, listingId: string): boolean {
  const parts = path.split("/");
  if (parts.length !== 3 || parts[0] !== userId || parts[1].toLowerCase() !== listingId.toLowerCase()) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|mp4|webm)$/i
    .test(parts[2]);
}

function getProjectKeys() {
  const publishable = keyFromJsonEnv("SUPABASE_PUBLISHABLE_KEYS") ??
    Deno.env.get("SUPABASE_ANON_KEY");
  const secret = keyFromJsonEnv("SUPABASE_SECRET_KEYS") ??
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!publishable || !secret) throw new Error("Missing server configuration");
  return { publishable, secret };
}

async function inspectObjectHeader(
  admin: unknown,
  storagePath: string,
): Promise<{ contentType: string; byteSize: number; headerBytes: Uint8Array } | null> {
  const storage = (admin as {
    storage: {
      from: (bucket: string) => {
        createSignedUrl: (
          path: string,
          expiresIn: number,
        ) => Promise<{ data: unknown; error: unknown }>;
      };
    };
  }).storage;

  const { data, error } = await storage
    .from(BUCKET)
    .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS);
  const signedUrl = (data as { signedUrl?: unknown } | null)?.signedUrl;

  if (error || typeof signedUrl !== "string") return null;

  let response: Response;
  try {
    response = await fetch(signedUrl, {
      method: "GET",
      headers: { Range: `bytes=0-${HEADER_RANGE_END}` },
      signal: AbortSignal.timeout(10_000),
      redirect: "follow",
    });
  } catch {
    return null;
  }

  if (response.status !== 206) {
    try { await response.body?.cancel(); } catch { /* no-op */ }
    return null;
  }

  const contentRange = response.headers.get("content-range") ?? "";
  const match = /^bytes 0-15\/([1-9][0-9]*)$/.exec(contentRange);
  if (!match) {
    try { await response.body?.cancel(); } catch { /* no-op */ }
    return null;
  }

  const byteSize = Number(match[1]);
  const contentType = (response.headers.get("content-type") ?? "")
    .split(";")[0].trim().toLowerCase();

  const headerBytes = await readExactBytes(response.body, HEADER_RANGE_END + 1);
  if (!headerBytes) return null;

  return { contentType, byteSize, headerBytes };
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
      headers: responseHeaders(origin, allowedOrigins),
    });
  }
  if (req.method !== "POST") {
    return json(405, { error: "method_not_allowed" }, origin, allowedOrigins);
  }

  const authorization = req.headers.get("authorization") ?? "";
  const bearer = /^Bearer\s+(.+)$/i.exec(authorization);
  if (!bearer) return json(401, { error: "unauthorized" }, origin, allowedOrigins);

  if (!isJsonContentType(req.headers.get("content-type"))) {
    return json(415, { error: "unsupported_media_type" }, origin, allowedOrigins);
  }
  const contentLength = req.headers.get("content-length");
  if (contentLength !== null) {
    if (!/^[0-9]+$/.test(contentLength)) {
      return json(400, { error: "invalid_request" }, origin, allowedOrigins);
    }
    if (Number(contentLength) > MAX_BODY_BYTES) {
      return json(413, { error: "request_too_large" }, origin, allowedOrigins);
    }
  }
  const rawBody = await readLimitedBody(req, MAX_BODY_BYTES);
  if (!rawBody || rawBody.length === 0) {
    return json(400, { error: "invalid_request" }, origin, allowedOrigins);
  }

  let bodyValue: unknown;
  try {
    bodyValue = JSON.parse(rawBody);
  } catch {
    return json(400, { error: "invalid_request" }, origin, allowedOrigins);
  }
  const input = parseRequestBody(bodyValue);
  if (!input) return json(400, { error: "invalid_request" }, origin, allowedOrigins);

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

    const { data: quotaAllowed, error: quotaError } = await admin.rpc(
      "consume_listing_media_finalize_quota",
      { p_owner_id: user.id },
    );
    if (quotaError || quotaAllowed !== true) {
      return json(429, { error: "rate_limit_exceeded" }, origin, allowedOrigins);
    }

    const { data: ad, error: adError } = await admin
      .from("listings")
      .select("id, owner_id, status, deleted_at")
      .eq("id", input.listingId)
      .maybeSingle();

    if (adError || !ad || ad.owner_id !== user.id || ad.status !== "draft" || ad.deleted_at !== null) {
      return json(404, { error: "listing_unavailable" }, origin, allowedOrigins);
    }

    // Validate the caller's path before using the privileged Storage client
    // to create any signed URL, even an internal short-lived one.
    if (!pathBelongsToUser(input.storagePath, user.id, input.listingId)) {
      return json(422, { error: "media_invalid_or_unavailable" }, origin, allowedOrigins);
    }

    const inspected = await inspectObjectHeader(admin, input.storagePath);
    if (!inspected) return json(422, { error: "media_invalid_or_unavailable" }, origin, allowedOrigins);

    const validation = validateListingMediaObject({
      storagePath: input.storagePath,
      authenticatedUserId: user.id,
      listingId: input.listingId,
      declaredContentType: inspected.contentType,
      byteSize: inspected.byteSize,
      headerBytes: inspected.headerBytes,
    });
    if (!validation.ok) return json(422, { error: "media_invalid_or_unavailable" }, origin, allowedOrigins);

    const { data: mediaId, error: finalizeError } = await admin.rpc(
      "finalize_listing_media",
      {
        p_owner_id: user.id,
        p_listing_id: input.listingId,
        p_storage_path: input.storagePath,
        p_mime_type: validation.contentType,
        p_byte_size: inspected.byteSize,
        p_sort_order: input.sortOrder,
      },
    );

    if (finalizeError || typeof mediaId !== "string") {
      return json(409, { error: "media_finalize_failed" }, origin, allowedOrigins);
    }

    return json(200, { mediaId, status: "finalized" }, origin, allowedOrigins);
  } catch {
    return json(500, { error: "internal_error" }, origin, allowedOrigins);
  }
});
