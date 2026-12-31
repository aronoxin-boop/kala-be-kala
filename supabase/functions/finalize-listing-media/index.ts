import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { MAX_MEDIA_BYTES, validateListingMediaObject } from "../_shared/media-validation.ts";
import { MAX_SANITIZER_INPUT_BYTES, sanitizeListingImage } from "../_shared/media-image-sanitizer.ts";
import { isJsonContentType, isPermanentAuthUser, parseAllowedOrigins } from "../_shared/media-delivery.ts";

const BUCKET = "listing-media";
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
  sourceByteSize: number;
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
  const sourceByteSize = body.sourceByteSize;
  if (!Number.isSafeInteger(sourceByteSize) || (sourceByteSize as number) < 1 ||
    (sourceByteSize as number) > MAX_MEDIA_BYTES) return null;

  return {
    listingId: listingId.toLowerCase(),
    storagePath: body.storagePath,
    sortOrder: sortOrder as number,
    sourceByteSize: sourceByteSize as number,
  };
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

type AdminStorageClient = {
  storage: {
    from(bucket: string): {
      download(path: string): Promise<{ data: Blob | null; error: unknown }>;
      remove(paths: string[]): Promise<unknown>;
    };
  };
};

async function processUploadedImage(
  admin: AdminStorageClient,
  storagePath: string,
  userId: string,
  listingId: string,
): Promise<{ bytes: Uint8Array; contentType: string; sourceByteSize: number } | null> {
  const storage = admin.storage.from(BUCKET);
  const { data: blob, error } = await storage.download(storagePath);
  if (error || !(blob instanceof Blob) || blob.size < 1 ||
      blob.size > MAX_MEDIA_BYTES || blob.size > MAX_SANITIZER_INPUT_BYTES) {
    return null;
  }

  const bytes = new Uint8Array(await blob.arrayBuffer());
  const contentType = (blob.type || "").split(";")[0].trim().toLowerCase();
  const validation = validateListingMediaObject({
    storagePath,
    authenticatedUserId: userId,
    listingId,
    declaredContentType: contentType,
    byteSize: bytes.byteLength,
    headerBytes: bytes.subarray(0, 16),
  });
  if (!validation.ok || !validation.contentType.startsWith("image/")) return null;

  try {
    const sanitized = sanitizeListingImage(bytes);
    if (sanitized.byteLength < 1 || sanitized.byteLength > MAX_MEDIA_BYTES) return null;
    return {
      bytes: sanitized,
      contentType: validation.contentType,
      sourceByteSize: blob.size,
    };
  } catch {
    return null;
  }
}

async function removeUntrustedObject(
  admin: AdminStorageClient,
  storagePath: string,
): Promise<void> {
  try {
    await admin.storage.from(BUCKET).remove([storagePath]);
  } catch {
    // The object remains private and is eligible for the orphan cleanup job.
  }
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

    const extension = input.storagePath.split(".").pop()?.toLowerCase();
    if (extension === "mp4" || extension === "webm") {
      await removeUntrustedObject(admin, input.storagePath);
      return json(415, { error: "video_processing_unavailable" }, origin, allowedOrigins);
    }

    const processed = await processUploadedImage(
      admin,
      input.storagePath,
      user.id,
      input.listingId,
    );
    if (!processed) {
      await removeUntrustedObject(admin, input.storagePath);
      return json(422, { error: "media_invalid_or_unavailable" }, origin, allowedOrigins);
    }

    // Replace the private raw upload with a fully decoded, metadata-stripped
    // image before the database marks it finalized or delivery can sign it.
    const { error: replaceError } = await admin.storage.from(BUCKET).upload(
      input.storagePath,
      processed.bytes,
      { contentType: processed.contentType, upsert: true, cacheControl: "31536000" },
    );
    if (replaceError) {
      return json(503, { error: "media_processing_unavailable" }, origin, allowedOrigins);
    }

    const { data: mediaId, error: finalizeError } = await admin.rpc(
      "finalize_listing_media",
      {
        p_owner_id: user.id,
        p_listing_id: input.listingId,
        p_storage_path: input.storagePath,
        p_mime_type: processed.contentType,
        p_source_byte_size: processed.sourceByteSize,
        p_byte_size: processed.bytes.byteLength,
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
