import { MAX_MEDIA_BYTES, readExactBytes, validateListingMediaObject, validateMediaObject } from "./media-validation.ts";

function assertEquals(actual: unknown, expected: unknown, message = "assertion failed") {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const fileId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function input(overrides: Record<string, unknown> = {}) {
  return {
    storagePath: `${userId}/42/${fileId}.jpg`,
    authenticatedUserId: userId,
    adId: "42",
    declaredContentType: "image/jpeg",
    byteSize: 1024,
    headerBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xdb]),
    ...overrides,
  };
}

Deno.test("accepts matching JPEG signature, path, type and size", () => {
  assertEquals(validateMediaObject(input()).ok, true);
});

Deno.test("accepts PNG, WebP, MP4 and WebM signatures", () => {
  const cases = [
    ["png", "image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
    ["webp", "image/webp", [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]],
    ["mp4", "video/mp4", [0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]],
    ["webm", "video/webm", [0x1a, 0x45, 0xdf, 0xa3, 0x93, 0x42]],
  ] as const;

  for (const [extension, contentType, signature] of cases) {
    const result = validateMediaObject(input({
      storagePath: `${userId}/42/${fileId}.${extension}`,
      declaredContentType: contentType,
      headerBytes: new Uint8Array(signature),
    }));
    assertEquals(result.ok, true, extension);
  }
});

Deno.test("rejects a path belonging to another user or ad", () => {
  assertEquals(
    validateMediaObject(input({
      storagePath: `cccccccc-cccc-4ccc-8ccc-cccccccccccc/42/${fileId}.jpg`,
    })).ok,
    false,
  );
  assertEquals(
    validateMediaObject(input({ storagePath: `${userId}/43/${fileId}.jpg` })).ok,
    false,
  );
});

Deno.test("rejects malformed path, filename and ad identifiers", () => {
  for (const storagePath of [
    `${userId}/42/portrait.jpg`,
    `${userId}/42/${fileId}.svg`,
    `${userId}/42/${fileId}.jpg/extra`,
    `/${userId}/42/${fileId}.jpg`,
  ]) {
    assertEquals(validateMediaObject(input({ storagePath })).ok, false);
  }
  assertEquals(validateMediaObject(input({ adId: "0" })).ok, false);
  assertEquals(validateMediaObject(input({ adId: "42abc" })).ok, false);
});

Deno.test("rejects content type spoofing and mismatched signatures", () => {
  assertEquals(
    validateMediaObject(input({ declaredContentType: "image/png" })).ok,
    false,
  );
  assertEquals(
    validateMediaObject(input({ headerBytes: new TextEncoder().encode("<html>") })).ok,
    false,
  );
});

Deno.test("rejects empty, oversized and non-integer file sizes", () => {
  for (const byteSize of [0, -1, MAX_MEDIA_BYTES + 1, 1.5, Number.NaN]) {
    assertEquals(validateMediaObject(input({ byteSize })).ok, false);
  }
});


Deno.test("reads only the requested media header prefix", async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
      controller.enqueue(new Uint8Array([9, 10, 11, 12, 13, 14, 15, 16]));
      controller.enqueue(new Uint8Array([17, 18, 19, 20]));
    },
  });
  const result = await readExactBytes(stream, 16);
  assertEquals(result?.length, 16);
  assertEquals(result?.[15], 16);
});

Deno.test("rejects a range response chunk larger than the requested prefix", async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(1024));
    },
  });
  assertEquals(await readExactBytes(stream, 16), null);
});

Deno.test("rejects a truncated media header prefix", async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3]));
      controller.close();
    },
  });
  assertEquals(await readExactBytes(stream, 16), null);
});


Deno.test("accepts canonical UUID listing media signature and owner path", () => {
  const listingId = "33333333-3333-4333-8333-333333333333";
  const result = validateListingMediaObject({
    storagePath: `${userId}/${listingId}/${fileId}.jpg`,
    authenticatedUserId: userId,
    listingId,
    declaredContentType: "image/jpeg",
    byteSize: 1024,
    headerBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xdb]),
  });
  assertEquals(result.ok, true);
});

Deno.test("rejects numeric, mismatched-owner and malformed listing media paths", () => {
  const listingId = "33333333-3333-4333-8333-333333333333";
  const base = {
    storagePath: `${userId}/${listingId}/${fileId}.jpg`,
    authenticatedUserId: userId,
    listingId,
    declaredContentType: "image/jpeg",
    byteSize: 1024,
    headerBytes: new Uint8Array([0xff, 0xd8, 0xff]),
  };
  assertEquals(validateListingMediaObject({ ...base, listingId: "42" }).ok, false);
  assertEquals(validateListingMediaObject({
    ...base,
    storagePath: `cccccccc-cccc-4ccc-8ccc-cccccccccccc/${listingId}/${fileId}.jpg`,
  }).ok, false);
  assertEquals(validateListingMediaObject({
    ...base,
    storagePath: `${userId}/42/${fileId}.jpg`,
  }).ok, false);
});
