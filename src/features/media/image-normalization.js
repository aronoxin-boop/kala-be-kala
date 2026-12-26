const CANONICAL_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const SUPPORTED_IMAGE_EXTENSIONS = new Set([
  "jpg", "jpeg", "png", "webp", "heic", "heif", "avif", "dng", "tif", "tiff",
]);
const MAX_INPUT_BYTES = 50 * 1024 * 1024;
const MAX_OUTPUT_DIMENSION = 3000;
const MAX_DECODED_PIXELS = 16_000_000;
const OUTPUT_QUALITY = 0.9;

function extensionOf(file) {
  return typeof file?.name === "string"
    ? file.name.split(".").pop()?.toLowerCase() ?? ""
    : "";
}

function createDefaultCanvas(width, height) {
  if (typeof OffscreenCanvas === "function") {
    return new OffscreenCanvas(width, height);
  }
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  return null;
}

async function canvasToBlob(canvas, type, quality) {
  if (typeof canvas.convertToBlob === "function") {
    return canvas.convertToBlob({ type, quality });
  }
  if (typeof canvas.toBlob === "function") {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("image_encode_failed"));
      }, type, quality);
    });
  }
  throw new Error("image_encoder_unavailable");
}

/**
 * Re-encodes every still image to a browser-friendly derivative. Re-encoding
 * strips source metadata (including common EXIF GPS fields) and bounds output
 * dimensions. This is a compatibility/UX transform, not a security boundary: the server
 * must still verify the uploaded derivative's bytes, dimensions and ownership.
 * Browser-native decoders vary; unsupported source formats fail closed.
 */
export async function normalizeImageForUpload(file, options = {}) {
  const {
    createImageBitmapImpl = globalThis.createImageBitmap,
    createCanvasImpl = createDefaultCanvas,
    maxDimension = MAX_OUTPUT_DIMENSION,
    quality = OUTPUT_QUALITY,
    preferredType = "image/webp",
  } = options;

  if (!file || typeof file !== "object" ||
      !Number.isSafeInteger(file.size) || file.size < 1 ||
      file.size > MAX_INPUT_BYTES) {
    throw new Error("invalid_image_file");
  }

  const extension = extensionOf(file);
  if (!SUPPORTED_IMAGE_EXTENSIONS.has(extension)) {
    throw new Error("unsupported_image_format");
  }
  if (typeof createImageBitmapImpl !== "function") {
    throw new Error("browser_image_decoder_unavailable");
  }
  if (!Number.isInteger(maxDimension) || maxDimension < 1 || maxDimension > 6000) {
    throw new Error("invalid_image_output_dimensions");
  }
  if (!Number.isFinite(quality) || quality < 0.5 || quality > 1) {
    throw new Error("invalid_image_output_quality");
  }

  let bitmap;
  let canvas;
  try {
    bitmap = await createImageBitmapImpl(file, {
      resizeWidth: maxDimension,
      resizeQuality: "high",
    });
  } catch {
    throw new Error("browser_cannot_decode_source_image");
  }

  try {
    const sourceWidth = Number(bitmap.width);
    const sourceHeight = Number(bitmap.height);
    if (!Number.isSafeInteger(sourceWidth) || !Number.isSafeInteger(sourceHeight) ||
        sourceWidth < 1 || sourceHeight < 1 ||
        sourceWidth * sourceHeight > MAX_DECODED_PIXELS) {
      throw new Error("image_dimensions_not_supported");
    }

    const scale = Math.min(1, maxDimension / Math.max(sourceWidth, sourceHeight));
    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));
    canvas = createCanvasImpl(width, height);
    if (!canvas) throw new Error("image_canvas_unavailable");

    const context = canvas.getContext("2d", { alpha: true });
    if (!context || typeof context.drawImage !== "function") {
      throw new Error("image_canvas_unavailable");
    }
    context.drawImage(bitmap, 0, 0, width, height);

    let blob;
    try {
      blob = await canvasToBlob(canvas, preferredType, quality);
    } catch {
      // JPEG has no alpha channel. Flatten transparent pixels onto white
      // before retrying so transparent PNG/WebP inputs do not become black.
      if (typeof context.clearRect !== "function" ||
          typeof context.fillRect !== "function") {
        throw new Error("image_canvas_unavailable");
      }
      context.clearRect(0, 0, width, height);
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.drawImage(bitmap, 0, 0, width, height);
      blob = await canvasToBlob(canvas, "image/jpeg", quality);
    }

    if (!blob || !CANONICAL_IMAGE_TYPES.has(blob.type) || blob.size < 1 ||
        blob.size > MAX_INPUT_BYTES) {
      throw new Error("image_encode_failed");
    }

    const outputExtension = blob.type === "image/png" ? "png"
      : blob.type === "image/webp" ? "webp" : "jpg";
    const originalName = typeof file.name === "string" ? file.name : "image";
    const baseName = originalName.replace(/\.[^.]*$/, "") || "image";
    const outputName = `${baseName}.${outputExtension}`;
    const OutputFile = options.FileImpl ?? globalThis.File;
    if (typeof OutputFile !== "function") {
      throw new Error("file_constructor_unavailable");
    }
    const normalized = new OutputFile([blob], outputName, {
      type: blob.type,
      lastModified: Number.isFinite(file.lastModified) ? file.lastModified : Date.now(),
    });

    return Object.freeze({
      file: normalized,
      converted: true,
      sourceName: originalName,
      width,
      height,
    });
  } finally {
    // Explicitly release the canvas backing store after encoding, including
    // exceptional paths; closing the bitmap releases the decoded source too.
    if (canvas) {
      try {
        canvas.width = 0;
        canvas.height = 0;
      } catch {
        // Cleanup must never mask the original preparation result or error.
      }
    }
    if (typeof bitmap?.close === "function") bitmap.close();
  }
}

export const IMAGE_NORMALIZATION_LIMITS = Object.freeze({
  maxInputBytes: MAX_INPUT_BYTES,
  maxOutputDimension: MAX_OUTPUT_DIMENSION,
  maxDecodedPixels: MAX_DECODED_PIXELS,
  outputQuality: OUTPUT_QUALITY,
});
