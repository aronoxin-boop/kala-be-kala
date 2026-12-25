import test from "node:test";
import assert from "node:assert/strict";
import { inspectMediaSignature } from "../src/features/media/inspect-media-signature.js";

const bytes = (...values) => new Uint8Array(values);

function media(name, values) {
  const blob = new Blob([bytes(...values)]);
  return { name, size: blob.size, type: "", slice: blob.slice.bind(blob) };
}

test("recognizes JPEG, PNG, WebP and TIFF file signatures", async () => {
  const cases = [
    ["photo.jpg", [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]],
    ["photo.png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]],
    ["photo.webp", [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]],
    ["photo.tiff", [0x49, 0x49, 0x2a, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
  ];
  for (const [name, signature] of cases) {
    assert.equal((await inspectMediaSignature(media(name, signature))).valid, true, name);
  }
});

test("recognizes WebM and ISO-BMFF video signatures", async () => {
  const webm = media("clip.webm", [0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]);
  const mp4 = media("clip.mp4", [0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]);
  assert.equal((await inspectMediaSignature(webm)).valid, true);
  assert.equal((await inspectMediaSignature(mp4)).valid, true);
});

test("rejects a filename whose content signature belongs to another format", async () => {
  const mismatch = media("renamed.jpg", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.deepEqual(await inspectMediaSignature(mismatch), {
    valid: false,
    reason: "media_signature_mismatch",
  });
});

test("fails closed when bytes cannot be inspected", async () => {
  assert.deepEqual(await inspectMediaSignature({ name: "photo.jpg" }), {
    valid: false,
    reason: "media_signature_unavailable",
  });
});

test("recognizes HEIC and AVIF brands in ISO-BMFF headers", async () => {
  const heicBytes = new Uint8Array(32);
  heicBytes.set([0, 0, 0, 32, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x69, 0x66, 0x31]);
  heicBytes.set([0, 0, 0, 0], 12);
  heicBytes.set([0x68, 0x65, 0x69, 0x63], 16);
  const avifBytes = new Uint8Array(32);
  avifBytes.set([0, 0, 0, 32, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x69, 0x66, 0x31]);
  avifBytes.set([0, 0, 0, 0], 12);
  avifBytes.set([0x61, 0x76, 0x69, 0x66], 16);

  assert.equal((await inspectMediaSignature(media("phone.heic", [...heicBytes]))).valid, true);
  assert.equal((await inspectMediaSignature(media("phone.avif", [...avifBytes]))).valid, true);
});
