export async function sha256Hex(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new Error("invalid_immutable_image");
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), value =>
    value.toString(16).padStart(2, "0")
  ).join("");
}

/**
 * Create-only derivative upload. A collision is accepted only when the
 * existing object's complete bytes hash to the expected SHA-256.
 */
export async function uploadOrVerifyImmutableImage(storage, bucket, path, bytes, contentType) {
  if (!path || !(bytes instanceof Uint8Array) || bytes.byteLength < 1 ||
      typeof contentType !== "string" || !contentType.startsWith("image/")) {
    throw new Error("invalid_immutable_image");
  }
  const expectedHash = await sha256Hex(bytes);
  const target = storage.from(bucket);
  const uploaded = await target.upload(path, bytes, {
    contentType, upsert: false, cacheControl: "31536000",
  });
  if (!uploaded.error) {
    return { sha256: expectedHash, byteSize: bytes.byteLength, reused: false };
  }

  const existing = await target.download(path);
  if (existing.error || !(existing.data instanceof Blob) ||
      existing.data.size !== bytes.byteLength) {
    throw new Error("immutable_image_conflict");
  }
  const actualHash = await sha256Hex(new Uint8Array(await existing.data.arrayBuffer()));
  if (actualHash !== expectedHash) throw new Error("immutable_image_conflict");
  return { sha256: expectedHash, byteSize: bytes.byteLength, reused: true };
}
