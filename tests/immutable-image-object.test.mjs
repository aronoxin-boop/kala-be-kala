import test from "node:test";
import assert from "node:assert/strict";
import { sha256Hex, uploadOrVerifyImmutableImage } from "../supabase/functions/_shared/immutable-image-object.js";

const bytes = new Uint8Array([1, 2, 3, 4]);
const path = "11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.jpg";

function storageFixture({ uploadError = null, existing = bytes } = {}) {
  const calls = [];
  const storage = {
    from(bucket) {
      return {
        async upload(target, body, options) {
          calls.push(["upload", bucket, target, [...body], options]);
          return { error: uploadError };
        },
        async download(target) {
          calls.push(["download", bucket, target]);
          return { data: existing === null ? null : new Blob([existing], { type: "image/jpeg" }), error: existing === null ? new Error("missing") : null };
        },
      };
    },
  };
  return { storage, calls };
}

test("computes lowercase SHA-256 over exact derivative bytes", async () => {
  assert.equal(await sha256Hex(bytes), "9f64a747e1b97f131fabb6b447296c9b6f0201e79fb3c5356e6c77e89b6a806a");
});

test("creates derivative once with upsert disabled", async () => {
  const { storage, calls } = storageFixture();
  const result = await uploadOrVerifyImmutableImage(storage, "listing-media", path, bytes, "image/jpeg");
  assert.equal(result.byteSize, 4);
  assert.equal(result.reused, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][4].upsert, false);
});

test("reuses an existing derivative only when its bytes hash matches", async () => {
  const { storage, calls } = storageFixture({ uploadError: new Error("already exists") });
  const result = await uploadOrVerifyImmutableImage(storage, "listing-media", path, bytes, "image/jpeg");
  assert.equal(result.reused, true);
  assert.deepEqual(calls.map(call => call[0]), ["upload", "download"]);
  assert.equal(calls[0][4].upsert, false);
});

test("rejects an existing derivative with different bytes without overwriting", async () => {
  const { storage, calls } = storageFixture({ uploadError: new Error("already exists"), existing: new Uint8Array([9, 8, 7, 6]) });
  await assert.rejects(uploadOrVerifyImmutableImage(storage, "listing-media", path, bytes, "image/jpeg"), /immutable_image_conflict/);
  assert.equal(calls.filter(call => call[0] === "upload").length, 1);
  assert.equal(calls[0][4].upsert, false);
});

test("rejects a missing object after a failed create-only upload", async () => {
  const { storage } = storageFixture({ uploadError: new Error("upload failed"), existing: null });
  await assert.rejects(uploadOrVerifyImmutableImage(storage, "listing-media", path, bytes, "image/jpeg"), /immutable_image_conflict/);
});
