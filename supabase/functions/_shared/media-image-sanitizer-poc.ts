import {
  ImageMagick,
  initializeImageMagick,
  MagickColor,
  MagickFormat,
  Orientation,
  ResourceLimits,
} from "npm:@imagemagick/magick-wasm@0.0.47";

const PACKAGE_SPECIFIER = "npm:@imagemagick/magick-wasm@0.0.47";
const wasmBytes = await Deno.readFile(
  new URL(import.meta.resolve(`${PACKAGE_SPECIFIER}/magick.wasm`)),
);
await initializeImageMagick(wasmBytes);

// ImageMagick-level limits are applied before any untrusted bytes are decoded.
// They supplement (not replace) the Edge worker's own CPU and memory limits.
ResourceLimits.width = 4096n;
ResourceLimits.height = 4096n;
// Keep ImageMagick's internal list limit at its safe default; the decoded
// collection is explicitly rejected unless it contains exactly one frame.
ResourceLimits.maxProfileSize = 1_048_576n;
ResourceLimits.memory = 96n * 1024n * 1024n;
ResourceLimits.maxMemoryRequest = 96n * 1024n * 1024n;
ResourceLimits.time = 2n;

// Conservative experiment limits only; these are not production-approved limits.
export const MAX_INPUT_BYTES = 4 * 1024 * 1024;
export const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
export const MAX_DECODED_PIXELS = 4_000_000;
export const MAX_EDGE_PIXELS = 2048;

const ALLOWED_INPUT_FORMATS = new Set<MagickFormat>([
  MagickFormat.Jpeg,
  MagickFormat.Png,
  MagickFormat.WebP,
]);

export function sanitizeImage(input: Uint8Array): Uint8Array {
  if (!(input instanceof Uint8Array) || input.byteLength === 0) {
    throw new Error("invalid_image");
  }
  if (input.byteLength > MAX_INPUT_BYTES) {
    throw new Error("input_too_large");
  }

  return ImageMagick.readCollection(input, (images) => {
    if (images.length !== 1) throw new Error("multiple_frames_not_supported");

    const image = images[0];
    if (!ALLOWED_INPUT_FORMATS.has(image.format)) {
      throw new Error("unsupported_image_format");
    }

    const pixels = image.width * image.height;
    if (
      !Number.isSafeInteger(pixels) ||
      image.width <= 0 ||
      image.height <= 0 ||
      pixels > MAX_DECODED_PIXELS
    ) {
      throw new Error("image_dimensions_exceeded");
    }

    image.autoOrient();
    // Pixels are now normalized; do not write an orientation tag back out.
    image.orientation = Orientation.Undefined;

    if (image.width > MAX_EDGE_PIXELS) {
      image.resize(MAX_EDGE_PIXELS, 0);
    } else if (image.height > MAX_EDGE_PIXELS) {
      image.resize(0, MAX_EDGE_PIXELS);
    }

    image.strip();
    image.format = MagickFormat.WebP;
    image.quality = 82;

    const output = image.write(MagickFormat.WebP, (bytes) => bytes);
    if (!(output instanceof Uint8Array) || output.byteLength === 0) {
      throw new Error("image_encode_failed");
    }
    if (output.byteLength > MAX_OUTPUT_BYTES) {
      throw new Error("output_too_large");
    }
    return output;
  });
}

// Test-only fixture builder. The injected EXIF profile is opaque; real GPS-bearing
// camera fixtures are still required before any production privacy claim.
export function createMetadataFixture(): Uint8Array {
  return ImageMagick.read(new MagickColor("#d946ef"), 24, 16, (image) => {
    image.format = MagickFormat.Jpeg;
    image.quality = 90;
    image.comment = "private-location-fixture";
    image.setProfile("exif", new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0, 1, 2]));
    return image.write(MagickFormat.Jpeg, (bytes) => bytes);
  });
}
