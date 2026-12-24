import {
  isCanonicalListingMediaPath,
  isJsonContentType,
  MAX_MEDIA_IDS_PER_REQUEST,
  parseAllowedOrigins,
  parseMediaDeliveryRequest,
  SIGNED_MEDIA_URL_TTL_SECONDS,
} from "./media-delivery.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const idA = "11111111-1111-4111-8111-111111111111";
const idB = "22222222-2222-4222-8222-222222222222";

Deno.test("accepts one to eight unique media UUIDs and normalizes case", () => {
  const result = parseMediaDeliveryRequest({ adId: "42", mediaIds: [idA.toUpperCase()] });
  assert(result?.adId === "42", "ad ID should be preserved as a string");
  assert(result.mediaIds[0] === idA, "UUID should be normalized");
  assert(MAX_MEDIA_IDS_PER_REQUEST === 8, "request limit should match ad media cap");
  assert(SIGNED_MEDIA_URL_TTL_SECONDS === 120, "signed URL lifetime should be two minutes");
});

Deno.test("rejects malformed, duplicate, empty and oversized requests", () => {
  assert(parseMediaDeliveryRequest(null) === null, "null body must fail");
  assert(parseMediaDeliveryRequest({ adId: "0", mediaIds: [idA] }) === null, "zero ad ID must fail");
  assert(parseMediaDeliveryRequest({ adId: "42", mediaIds: [] }) === null, "empty IDs must fail");
  assert(parseMediaDeliveryRequest({ adId: "42", mediaIds: [idA, idA] }) === null, "duplicates must fail");
  assert(parseMediaDeliveryRequest({ adId: "42", mediaIds: ["not-a-uuid"] }) === null, "bad UUID must fail");
  assert(parseMediaDeliveryRequest({
    adId: "42",
    mediaIds: Array.from({ length: 9 }, (_, i) =>
      i === 0 ? idA : i === 1 ? idB : `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`),
  }) === null, "more than eight IDs must fail");
  assert(parseMediaDeliveryRequest({ adId: "42", mediaIds: [idA], storagePath: "attacker/path" })?.mediaIds.length === 1,
    "extra path fields must be ignored; the endpoint never trusts caller paths");
});

Deno.test("accepts JSON media type with parameters and rejects lookalike types", () => {
  assert(isJsonContentType("application/json"), "plain JSON must be accepted");
  assert(isJsonContentType("Application/JSON; charset=utf-8"), "JSON charset parameter must be accepted");
  assert(isJsonContentType(" application/json ; charset=UTF-8 "), "surrounding whitespace must be normalized");
  assert(!isJsonContentType("application/jsonp"), "JSONP lookalike must be rejected");
  assert(!isJsonContentType("text/json"), "non-standard JSON media type must be rejected");
  assert(!isJsonContentType(null), "missing content type must be rejected");
});

Deno.test("accepts exact HTTPS origins and rejects wildcard or malformed origins", () => {
  const allowed = parseAllowedOrigins("https://example.com, https://www.example.com");
  assert(allowed?.has("https://example.com"), "configured origin missing");
  assert(parseAllowedOrigins("*") === null, "wildcard must fail");
  assert(parseAllowedOrigins("https://example.com/path") === null, "path must fail");
  assert(parseAllowedOrigins("http://example.com") === null, "insecure non-loopback HTTP must fail");
  assert(parseAllowedOrigins("http://localhost:5173")?.has("http://localhost:5173"),
    "localhost HTTP should remain available for local development");
  assert(parseAllowedOrigins("http://127.0.0.1:3000")?.has("http://127.0.0.1:3000"),
    "IPv4 loopback HTTP should remain available for local development");
  assert(parseAllowedOrigins(undefined) === null, "missing allowlist must fail closed");
});

Deno.test("accepts only canonical owner/listing/file paths matching the MIME type", () => {
  const ownerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const listingId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const fileId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const valid = `${ownerId}/${listingId}/${fileId}.webp`;
  assert(isCanonicalListingMediaPath(valid, ownerId, listingId, "image/webp"),
    "canonical webp path should be accepted");
  assert(isCanonicalListingMediaPath(
    `${ownerId}/${listingId}/${fileId}.jpeg`, ownerId, listingId, "image/jpeg",
  ), "jpeg extension should match image/jpeg");
  assert(!isCanonicalListingMediaPath(valid, idA, listingId, "image/webp"),
    "a path owned by a different user must be rejected");
  assert(!isCanonicalListingMediaPath(valid, ownerId, idA, "image/webp"),
    "a path for a different listing must be rejected");
  assert(!isCanonicalListingMediaPath(
    `${ownerId}/${listingId}/${fileId}.mp4`, ownerId, listingId, "image/webp",
  ), "extension must match declared MIME type");
  assert(!isCanonicalListingMediaPath(
    `${ownerId}/${listingId}/../${fileId}.webp`, ownerId, listingId, "image/webp",
  ), "path traversal must be rejected");
  assert(!isCanonicalListingMediaPath(
    `${ownerId}/${listingId}/not-a-uuid.webp`, ownerId, listingId, "image/webp",
  ), "malformed file UUID must be rejected");
});
