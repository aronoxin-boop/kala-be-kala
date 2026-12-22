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
