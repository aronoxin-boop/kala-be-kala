import {
  ImageMagick,
  MagickColor,
  MagickFormat,
  Orientation,
} from "npm:@imagemagick/magick-wasm@0.0.47";
import {
  MAX_SANITIZER_INPUT_BYTES,
  sanitizeListingImage,
} from "./media-image-sanitizer.ts";


function writeU16LE(view: DataView, offset: number, value: number): void {
  view.setUint16(offset, value, true);
}

function writeU32LE(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value, true);
}

// Build a standards-shaped EXIF APP1 segment with a GPS IFD containing
// latitude 53°33'0" N and longitude 10°0'0" E.
function createGpsExifSegment(): Uint8Array {
  const tiff = new Uint8Array(140);
  const view = new DataView(tiff.buffer);
  tiff.set([0x49, 0x49], 0); // Little-endian TIFF.
  writeU16LE(view, 2, 42);
  writeU32LE(view, 4, 8); // IFD0 offset.
  writeU16LE(view, 8, 1); // One IFD0 entry.
  writeU16LE(view, 10, 0x8825); // GPSInfoIFDPointer.
  writeU16LE(view, 12, 4); // LONG.
  writeU32LE(view, 14, 1);
  writeU32LE(view, 18, 26); // GPS IFD offset.
  writeU32LE(view, 22, 0); // Next IFD.

  writeU16LE(view, 26, 5); // Five GPS IFD entries.
  let entry = 28;
  // GPSVersionID: BYTE[4] = 2.3.0.0
  writeU16LE(view, entry, 0);
  writeU16LE(view, entry + 2, 1);
  writeU32LE(view, entry + 4, 4);
  tiff.set([2, 3, 0, 0], entry + 8);
  entry += 12;
  // GPSLatitudeRef: ASCII "N"
  writeU16LE(view, entry, 1);
  writeU16LE(view, entry + 2, 2);
  writeU32LE(view, entry + 4, 2);
  tiff.set([0x4e, 0], entry + 8);
  entry += 12;
  // GPSLatitude: RATIONAL[3], offset 92.
  writeU16LE(view, entry, 2);
  writeU16LE(view, entry + 2, 5);
  writeU32LE(view, entry + 4, 3);
  writeU32LE(view, entry + 8, 92);
  entry += 12;
  // GPSLongitudeRef: ASCII "E"
  writeU16LE(view, entry, 3);
  writeU16LE(view, entry + 2, 2);
  writeU32LE(view, entry + 4, 2);
  tiff.set([0x45, 0], entry + 8);
  entry += 12;
  // GPSLongitude: RATIONAL[3], offset 116.
  writeU16LE(view, entry, 4);
  writeU16LE(view, entry + 2, 5);
  writeU32LE(view, entry + 4, 3);
  writeU32LE(view, entry + 8, 116);
  writeU32LE(view, 88, 0); // Next IFD.
  const rationals = [
    [53, 1], [33, 1], [0, 1],
    [10, 1], [0, 1], [0, 1],
  ];
  let offset = 92;
  for (const [numerator, denominator] of rationals) {
    writeU32LE(view, offset, numerator);
    writeU32LE(view, offset + 4, denominator);
    offset += 8;
  }

  const payload = new Uint8Array(6 + tiff.length);
  payload.set([0x45, 0x78, 0x69, 0x66, 0, 0], 0); // Exif\0\0
  payload.set(tiff, 6);
  const segment = new Uint8Array(4 + payload.length);
  const segmentView = new DataView(segment.buffer);
  segment.set([0xff, 0xe1], 0);
  segmentView.setUint16(2, payload.length + 2, false);
  segment.set(payload, 4);
  return segment;
}

function injectGpsExif(jpeg: Uint8Array): Uint8Array {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
    throw new Error("GPS fixture base is not a JPEG");
  }
  const segment = createGpsExifSegment();
  const result = new Uint8Array(jpeg.length + segment.length);
  result.set(jpeg.subarray(0, 2), 0);
  result.set(segment, 2);
  result.set(jpeg.subarray(2), 2 + segment.length);
  return result;
}

function injectOrientationExif(jpeg: Uint8Array, orientation = 6): Uint8Array {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
    throw new Error("orientation fixture base is not a JPEG");
  }

  // TIFF header + one IFD0 Orientation SHORT entry (6 = right-top).
  const tiff = new Uint8Array(26);
  const view = new DataView(tiff.buffer);
  tiff.set([0x49, 0x49], 0);
  writeU16LE(view, 2, 42);
  writeU32LE(view, 4, 8);
  writeU16LE(view, 8, 1);
  writeU16LE(view, 10, 0x0112);
  writeU16LE(view, 12, 3);
  writeU32LE(view, 14, 1);
  writeU16LE(view, 18, orientation);
  writeU32LE(view, 22, 0);

  const payload = new Uint8Array(6 + tiff.length);
  payload.set([0x45, 0x78, 0x69, 0x66, 0, 0], 0);
  payload.set(tiff, 6);
  const segment = new Uint8Array(4 + payload.length);
  const segmentView = new DataView(segment.buffer);
  segment.set([0xff, 0xe1], 0);
  segmentView.setUint16(2, payload.length + 2, false);
  segment.set(payload, 4);

  const result = new Uint8Array(jpeg.length + segment.length);
  result.set(jpeg.subarray(0, 2), 0);
  result.set(segment, 2);
  result.set(jpeg.subarray(2), 2 + segment.length);
  return result;
}

function containsGpsIfd(jpeg: Uint8Array): boolean {
  for (let offset = 2; offset + 14 < jpeg.length; offset++) {
    if (
      jpeg[offset] === 0xff && jpeg[offset + 1] === 0xe1 &&
      jpeg[offset + 4] === 0x45 && jpeg[offset + 5] === 0x78 &&
      jpeg[offset + 6] === 0x69 && jpeg[offset + 7] === 0x66
    ) {
      const tiffOffset = offset + 10;
      const view = new DataView(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength);
      const littleEndian = jpeg[tiffOffset] === 0x49 && jpeg[tiffOffset + 1] === 0x49;
      if (!littleEndian || view.getUint16(tiffOffset + 2, true) !== 42) return false;
      const ifd0 = tiffOffset + view.getUint32(tiffOffset + 4, true);
      const count = view.getUint16(ifd0, true);
      for (let i = 0; i < count; i++) {
        const entry = ifd0 + 2 + i * 12;
        if (view.getUint16(entry, true) === 0x8825) return true;
      }
    }
  }
  return false;
}

Deno.test("decodes, normalizes and re-encodes a valid image", () => {
  const fixture = ImageMagick.read(
    new MagickColor("#d946ef"),
    24,
    16,
    (image) => {
      image.format = MagickFormat.Jpeg;
      image.quality = 90;
      return image.write(MagickFormat.Jpeg, (bytes) => bytes);
    },
  );
  const output = sanitizeListingImage(fixture);
  ImageMagick.read(output, (image) => {
    if (image.format !== MagickFormat.Jpeg) {
      throw new Error("output did not preserve the validated JPEG format");
    }
    if (image.width !== 24 || image.height !== 16) {
      throw new Error("output dimensions changed unexpectedly");
    }
  });
});

Deno.test("preserves PNG and WebP formats while re-encoding", () => {
  for (const format of [MagickFormat.Png, MagickFormat.WebP]) {
    const fixture = ImageMagick.read(
      new MagickColor("#336699"),
      32,
      24,
      (image) => {
        image.format = format;
        return image.write(format, (bytes) => bytes);
      },
    );
    const output = sanitizeListingImage(fixture);
    ImageMagick.read(output, (image) => {
      if (image.format !== format) {
        throw new Error("sanitizer changed the Storage extension's media format");
      }
      if (image.width !== 32 || image.height !== 24) {
        throw new Error("image dimensions changed unexpectedly");
      }
    });
  }
});

Deno.test("applies EXIF orientation before writing normalized pixels", () => {
  const baseJpeg = ImageMagick.read(
    new MagickColor("#336699"),
    24,
    16,
    (image) => {
      image.format = MagickFormat.Jpeg;
      image.quality = 90;
      return image.write(MagickFormat.Jpeg, (bytes) => bytes);
    },
  );
  const fixture = injectOrientationExif(baseJpeg);

  ImageMagick.read(fixture, (image) => {
    if (image.orientation !== Orientation.RightTop) {
      throw new Error("orientation fixture did not retain its EXIF orientation");
    }
  });

  const output = sanitizeListingImage(fixture);
  ImageMagick.read(output, (image) => {
    if (image.width !== 16 || image.height !== 24) {
      throw new Error("EXIF orientation was not applied to output dimensions");
    }
    if (image.orientation !== Orientation.Undefined) {
      throw new Error("normalized output retained an EXIF orientation tag");
    }
  });
});

Deno.test("removes a real GPS IFD and free-form image metadata", () => {
  const baseJpeg = ImageMagick.read(
    new MagickColor("#d946ef"),
    24,
    16,
    (image) => {
      image.format = MagickFormat.Jpeg;
      image.quality = 90;
      image.comment = "private-location-fixture";
      return image.write(MagickFormat.Jpeg, (bytes) => bytes);
    },
  );
  const fixture = injectGpsExif(baseJpeg);
  if (!containsGpsIfd(fixture)) {
    throw new Error("test fixture does not contain a GPSInfoIFDPointer");
  }

  ImageMagick.read(fixture, (image) => {
    if (!image.profileNames.some((name) => name.toLowerCase() === "exif")) {
      throw new Error("decoder did not recognize the injected EXIF profile");
    }
    if (image.comment !== "private-location-fixture") {
      throw new Error("test fixture did not retain its private comment");
    }
  });

  const output = sanitizeListingImage(fixture);
  ImageMagick.read(output, (image) => {
    if (image.profileNames.some((name) => name.toLowerCase() === "exif")) {
      throw new Error("EXIF/GPS profile survived sanitization");
    }
    if (image.comment !== null) {
      throw new Error("image comment survived sanitization");
    }
  });
});

Deno.test("rejects malformed or truncated image bytes", () => {
  let rejected = false;
  try {
    sanitizeListingImage(new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x01]));
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error("malformed image unexpectedly decoded");
});

Deno.test("rejects compressed inputs above the production image input cap", () => {
  let rejected = false;
  try {
    sanitizeListingImage(new Uint8Array(MAX_SANITIZER_INPUT_BYTES + 1));
  } catch (error) {
    rejected = error instanceof Error && error.message === "input_too_large";
  }
  if (!rejected) throw new Error("oversized input unexpectedly accepted");
});
