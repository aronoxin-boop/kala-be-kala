export type ImmutableImageStorage = {
  from(bucket: string): {
    upload(path: string, body: Uint8Array, options: {
      contentType: string;
      upsert: false;
      cacheControl: string;
    }): Promise<{ error: unknown | null }>;
    download(path: string): Promise<{ data: Blob | null; error: unknown | null }>;
  };
};

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (value) =>
    value.toString(16).padStart(2, "0")
  ).join("");
}

/**
 * Creates an immutable derivative. If a prior attempt already created the
 * object, it is reused only when both its exact bytes and SHA-256 match.
 * A mismatched object is never overwritten.
 */
export async function uploadOrVerifyImmutableImage(
  storage: ImmutableImageStorage,
  bucket: string,
  path: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<{ sha256: string; byteSize: number; reused: boolean }> {
  if (!path || !(bytes instanceof Uint8Array) || bytes.byteLength < 1) {
    throw new Error("invalid_immutable_image");
  }
  const expectedHash = await sha256Hex(bytes);
  const target = storage.from(bucket);
  const uploaded = await target.upload(path, bytes, {
    contentType,
    upsert: false,
    cacheControl: "31536000",
  });
  if (!uploaded.error) {
    return { sha256: expectedHash, byteSize: bytes.byteLength, reused: false };
  }

  const existing = await target.download(path);
  if (existing.error || !(existing.data instanceof Blob) ||
      existing.data.size !== bytes.byteLength) {
    throw new Error("immutable_image_conflict");
  }
  const existingBytes = new Uint8Array(await existing.data.arrayBuffer());
  const existingHash = await sha256Hex(existingBytes);
  if (existingHash !== expectedHash) {
    throw new Error("immutable_image_conflict");
  }
  return { sha256: expectedHash, byteSize: bytes.byteLength, reused: true };
}
