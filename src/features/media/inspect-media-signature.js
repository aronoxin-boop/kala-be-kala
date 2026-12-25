const IMAGE_SIGNATURES = Object.freeze({
  jpg: (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  jpeg: (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  png: (bytes) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, i) => bytes[i] === value),
  webp: (bytes) => ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP",
  tif: isTiff,
  tiff: isTiff,
  dng: isTiff,
});

const ISO_BMFF_EXTENSIONS = new Set(["heic", "heif", "avif", "mp4", "mov", "m4v", "3gp", "3gpp", "3g2", "3gpp2"]);

function ascii(bytes, start, length) {
  return String.fromCharCode(...bytes.slice(start, start + length));
}

function isTiff(bytes) {
  return (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00)
    || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
    || (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2b && bytes[3] === 0x00)
    || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2b);
}

function isIsoBmff(bytes, extension) {
  if (ascii(bytes, 4, 4) !== "ftyp") return false;
  const brands = [ascii(bytes, 8, 4)];
  // ISO-BMFF compatible brands begin after the minor-version field.
  // Inspect every complete brand available in the bounded header slice.
  for (let offset = 16; offset + 4 <= bytes.length; offset += 4) {
    brands.push(ascii(bytes, offset, 4));
  }
  const accepted = new Set([
    "avif", "avis", "heic", "heix", "hevc", "hevx", "mif1", "msf1",
    "isom", "iso2", "mp41", "mp42", "avc1", "M4V ", "qt  ",
    "3gp4", "3gp5", "3gp6", "3g2a", "3g2b",
  ]);
  if (extension === "heic" || extension === "heif") {
    return brands.some((brand) => ["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(brand));
  }
  if (extension === "avif") return brands.some((brand) => brand === "avif" || brand === "avis" || brand === "mif1");
  if (extension === "mov") return brands.includes("qt  ") || brands.some((brand) => accepted.has(brand));
  if (extension === "3gp" || extension === "3gpp" || extension === "3g2" || extension === "3gpp2") {
    return brands.some((brand) => /^3g[p2]/.test(brand));
  }
  return brands.some((brand) => accepted.has(brand));
}

function detectSignature(bytes, extension) {
  if (IMAGE_SIGNATURES[extension]) return IMAGE_SIGNATURES[extension](bytes);
  if (extension === "webm") return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  if (ISO_BMFF_EXTENSIONS.has(extension)) return isIsoBmff(bytes, extension);
  return false;
}

/**
 * Lightweight browser preflight of file magic bytes. This is not a security
 * boundary; the upload service must independently inspect the complete file.
 */
export async function inspectMediaSignature(file) {
  const extension = typeof file?.name === "string" ? file.name.split(".").pop().toLowerCase() : "";
  if (!file || typeof file.slice !== "function" || !extension) {
    return Object.freeze({ valid: false, reason: "media_signature_unavailable" });
  }
  try {
    const buffer = await file.slice(0, 64).arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const valid = bytes.length >= 12 && detectSignature(bytes, extension);
    return Object.freeze({
      valid,
      reason: valid ? null : "media_signature_mismatch",
    });
  } catch {
    return Object.freeze({ valid: false, reason: "media_signature_unavailable" });
  }
}
