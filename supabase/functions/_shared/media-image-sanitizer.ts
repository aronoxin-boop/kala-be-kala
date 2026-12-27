import {
  ImageMagick,
  initializeImageMagick,
  MagickFormat,
  Orientation,
  ResourceLimits,
} from "npm:@imagemagick/magick-wasm@0.0.47";

const PACKAGE_SPECIFIER = "npm:@imagemagick/magick-wasm@0.0.47";
const wasmBytes = await Deno.readFile(
  new URL(import.meta.resolve(`${PACKAGE_SPECIFIER}/magick.wasm`)),
);
await initializeImageMagick(wasmBytes);

// Strict Edge Function limits for the first beta media pipeline.
ResourceLimits.width = 4096n;
ResourceLimits.height = 4096n;
// Keep ImageMagick's internal list limit at its safe default; the decoded
// collection is explicitly rejected unless it contains exactly one frame.
ResourceLimits.maxProfileSize = 1_048_576n;
ResourceLimits.memory = 96n * 1024n * 1024n;
ResourceLimits.maxMemoryRequest = 96n * 1024n * 1024n;
ResourceLimits.time = 2n;

export const MAX_SANITIZER_INPUT_BYTES = 4 * 1024 * 1024;
export const MAX_SANITIZER_OUTPUT_BYTES = 4 * 1024 * 1024;
export const MAX_SANITIZER_DECODED_PIXELS = 4_000_000;
export const MAX_SANITIZER_EDGE_PIXELS = 2048;

const ALLOWED_INPUT_FORMATS = new Set<MagickFormat>([
  MagickFormat.Jpeg,
  MagickFormat.Png,
  MagickFormat.WebP,
]);

/**
 * Fully decodes one raster image, applies orientation, strips metadata and
 * re-encodes in the original format so the reserved Storage extension remains
 * consistent with its MIME type. Animated/multi-frame inputs are rejected.
 */
export function sanitizeListingImage(input: Uint8Array): Uint8Array {
  if (!(input instanceof Uint8Array) || input.byteLength === 0) {
    throw new Error("invalid_image");
  }
  if (input.byteLength > MAX_SANITIZER_INPUT_BYTES) {
    throw new Error("input_too_large");
  }

  return ImageMagick.readCollection(input, (images) => {
    if (images.length !== 1) throw new Error("multiple_frames_not_supported");

    const image = images[0];
    const originalFormat = image.format;
    if (!ALLOWED_INPUT_FORMATS.has(originalFormat)) {
      throw new Error("unsupported_image_format");
    }

    const pixels = image.width * image.height;
    if (
      !Number.isSafeInteger(pixels) ||
      image.width <= 0 ||
      image.height <= 0 ||
      pixels > MAX_SANITIZER_DECODED_PIXELS
    ) {
      throw new Error("image_dimensions_exceeded");
    }

    image.autoOrient();
    // The orientation tag is no longer needed after autoOrient has transformed
    // the pixels. Undefined removes the tag instead of writing a new EXIF value.
    image.orientation = Orientation.Undefined;

    if (image.width > MAX_SANITIZER_EDGE_PIXELS) {
      image.resize(MAX_SANITIZER_EDGE_PIXELS, 0);
    } else if (image.height > MAX_SANITIZER_EDGE_PIXELS) {
      image.resize(0, MAX_SANITIZER_EDGE_PIXELS);
    }

    image.strip();
    image.format = originalFormat;
    if (originalFormat === MagickFormat.Jpeg || originalFormat === MagickFormat.WebP) {
      image.quality = 82;
    }

    const output = image.write(originalFormat, (bytes) => bytes);
    if (!(output instanceof Uint8Array) || output.byteLength === 0) {
      throw new Error("image_encode_failed");
    }
    if (output.byteLength > MAX_SANITIZER_OUTPUT_BYTES) {
      throw new Error("output_too_large");
    }
    return output;
  });
}
