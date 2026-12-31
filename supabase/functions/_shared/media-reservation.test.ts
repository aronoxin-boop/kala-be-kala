import {
  MAX_MEDIA_UPLOAD_BYTES,
  parseMediaReservationInput,
} from "./media-reservation.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("accepts supported image and video upload reservations", () => {
  const cases = [
    { adId: "42", mimeType: "image/jpeg", byteSize: 1, extension: "jpg" },
    { adId: "42", mimeType: "image/png", byteSize: 2048, extension: "png" },
    { adId: "42", mimeType: "image/webp", byteSize: 2048, extension: "webp" },
    { adId: "42", mimeType: "video/mp4", byteSize: MAX_MEDIA_UPLOAD_BYTES, extension: "mp4" },
    { adId: "42", mimeType: "video/webm", byteSize: 2048, extension: "webm" },
  ];
  for (const input of cases) {
    const result = parseMediaReservationInput(input);
    assert(result?.extension === input.extension, `expected extension ${input.extension}`);
    assert(result.mimeType === input.mimeType, "MIME type should be normalized and preserved");
  }
});

Deno.test("rejects malformed IDs, unsupported MIME types and unsafe sizes", () => {
  const invalid = [
    null,
    [],
    { adId: 0, mimeType: "image/jpeg", byteSize: 100 },
    { adId: "0", mimeType: "image/jpeg", byteSize: 100 },
    { adId: "42x", mimeType: "image/jpeg", byteSize: 100 },
    { adId: "42", mimeType: "image/svg+xml", byteSize: 100 },
    { adId: "42", mimeType: "image/jpeg", byteSize: 0 },
    { adId: "42", mimeType: "image/jpeg", byteSize: -1 },
    { adId: "42", mimeType: "image/jpeg", byteSize: MAX_MEDIA_UPLOAD_BYTES + 1 },
    { adId: "42", mimeType: "image/jpeg", byteSize: 1.5 },
    { adId: "42", mimeType: "image/jpeg", byteSize: Number.MAX_SAFE_INTEGER + 1 },
  ];
  for (const input of invalid) {
    assert(parseMediaReservationInput(input) === null, "invalid reservation input must fail closed");
  }
});


Deno.test("accepts canonical UUID listing media reservations", async () => {
  const { parseListingMediaReservationInput } = await import("./media-reservation.ts");
  const input = {
    listingId: "33333333-3333-4333-8333-333333333333",
    clientRequestId: "77777777-7777-4777-8777-777777777777",
    mimeType: "image/jpeg",
    byteSize: 1024,
  };
  const result = parseListingMediaReservationInput(input);
  assert(result?.listingId === input.listingId, "UUID listing ID should be retained");
  assert(result.clientRequestId === input.clientRequestId, "client request UUID should be retained");
  assert(result.extension === "jpg", "JPEG extension should be derived server-side");
});

Deno.test("rejects numeric, malformed or missing listing IDs", async () => {
  const { parseListingMediaReservationInput } = await import("./media-reservation.ts");
  const invalid = [
    { listingId: "42", clientRequestId: "77777777-7777-4777-8777-777777777777", mimeType: "image/jpeg", byteSize: 100 },
    { listingId: "not-a-uuid", clientRequestId: "77777777-7777-4777-8777-777777777777", mimeType: "image/jpeg", byteSize: 100 },
    { listingId: "33333333-3333-4333-8333-333333333333", clientRequestId: "not-a-uuid", mimeType: "image/jpeg", byteSize: 100 },
    { listingId: "33333333-3333-4333-8333-333333333333", mimeType: "image/jpeg", byteSize: 100 },
    { listingId: null, clientRequestId: "77777777-7777-4777-8777-777777777777", mimeType: "image/jpeg", byteSize: 100 },
    { listingId: "33333333-3333-4333-8333-333333333333", clientRequestId: "77777777-7777-4777-8777-777777777777", mimeType: "image/svg+xml", byteSize: 100 },
  ];
  for (const input of invalid) {
    assert(parseListingMediaReservationInput(input) === null, "invalid listing reservation must fail closed");
  }
});
