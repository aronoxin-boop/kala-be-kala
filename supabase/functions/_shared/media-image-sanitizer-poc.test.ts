import {
  ImageMagick,
  MagickColor,
  MagickFormat,
  Orientation,
} from "npm:@imagemagick/magick-wasm@0.0.47";
import {
  createMetadataFixture,
  MAX_INPUT_BYTES,
  sanitizeImage,
} from "./media-image-sanitizer-poc.ts";

Deno.test("decodes, normalizes and re-encodes a valid image", () => {
  const output = sanitizeImage(createMetadataFixture());
  ImageMagick.read(output, (image) => {
    if (image.format !== MagickFormat.WebP) {
      throw new Error("output was not encoded as WebP");
    }
    if (image.width !== 24 || image.height !== 16) {
      throw new Error("output dimensions changed unexpectedly");
    }
  });
});

Deno.test("applies EXIF orientation before writing normalized pixels", () => {
  const fixture = ImageMagick.read(
    new MagickColor("#336699"),
    24,
    16,
    (image) => {
      image.format = MagickFormat.Jpeg;
      image.quality = 90;
      image.orientation = Orientation.RightTop;
      return image.write((bytes) => bytes);
    },
  );

  ImageMagick.read(fixture, (image) => {
    if (image.orientation !== Orientation.RightTop) {
      throw new Error("orientation fixture did not retain its EXIF orientation");
    }
  });

  const output = sanitizeImage(fixture);
  ImageMagick.read(output, (image) => {
    if (image.width !== 16 || image.height !== 24) {
      throw new Error("EXIF orientation was not applied to output dimensions");
    }
    if (image.orientation !== Orientation.TopLeft) {
      throw new Error("normalized output retained a non-default orientation");
    }
  });
});

Deno.test("removes an EXIF-named profile and free-form comments", () => {
  const fixture = createMetadataFixture();
  ImageMagick.read(fixture, (image) => {
    if (!image.profileNames.some((name) => name.toLowerCase() === "exif")) {
      throw new Error("test fixture did not retain its injected EXIF-named profile");
    }
    if (image.comment !== "private-location-fixture") {
      throw new Error("test fixture did not retain its private comment");
    }
  });

  const output = sanitizeImage(fixture);
  ImageMagick.read(output, (image) => {
    if (image.profileNames.some((name) => name.toLowerCase() === "exif")) {
      throw new Error("EXIF-named profile survived sanitization");
    }
    if (image.comment !== null) {
      throw new Error("image comment survived sanitization");
    }
  });
});

Deno.test("rejects malformed or truncated image bytes", () => {
  let rejected = false;
  try {
    sanitizeImage(new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x01]));
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error("malformed image unexpectedly decoded");
});

Deno.test("rejects compressed inputs above the experiment byte cap", () => {
  let rejected = false;
  try {
    sanitizeImage(new Uint8Array(MAX_INPUT_BYTES + 1));
  } catch (error) {
    rejected = error instanceof Error && error.message === "input_too_large";
  }
  if (!rejected) throw new Error("oversized input unexpectedly accepted");
});
