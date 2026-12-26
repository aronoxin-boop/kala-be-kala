import test from "node:test";
import assert from "node:assert/strict";
import {
  IMAGE_NORMALIZATION_LIMITS,
  normalizeImageForUpload,
} from "../src/features/media/image-normalization.js";

class FakeFile {
  constructor(parts, name, options = {}) {
    this.parts = parts;
    this.name = name;
    this.type = options.type ?? "";
    this.lastModified = options.lastModified ?? 0;
    this.size = parts.reduce((total, part) => total + (part.size ?? part.length ?? 0), 0);
  }
}

function makeFile(name = "camera.heic", type = "image/heic", size = 1024) {
  return { name, type, size, lastModified: 1234 };
}

function makeCanvas(blobFactory, draws) {
  return {
    width: 0,
    height: 0,
    getContext() {
      return { drawImage: (...args) => draws.push(args) };
    },
    convertToBlob: blobFactory,
  };
}

test("re-encodes canonical JPEG, PNG and WebP to create metadata-free derivatives", async () => {
  for (const [name, type] of [
    ["photo.jpg", "image/jpeg"],
    ["photo.png", "image/png"],
    ["photo.webp", "image/webp"],
  ]) {
    let closed = false;
    const source = makeFile(name, type);
    const result = await normalizeImageForUpload(source, {
      createImageBitmapImpl: async () => ({ width: 1200, height: 800, close() { closed = true; } }),
      createCanvasImpl: () => makeCanvas(async ({ type: outputType }) => new Blob(["clean-image"], { type: outputType }), []),
      FileImpl: FakeFile,
    });
    assert.notEqual(result.file, source);
    assert.equal(result.converted, true);
    assert.equal(result.file.type, "image/webp");
    assert.equal(closed, true);
  }
});

test("normalizes HEIC into a resized WebP derivative and closes the decoder", async () => {
  const draws = [];
  let closed = false;
  const bitmap = { width: 6000, height: 4000, close() { closed = true; } };
  const result = await normalizeImageForUpload(makeFile(), {
    createImageBitmapImpl: async (_file, options) => {
      assert.equal(options.resizeWidth, 3000);
      assert.equal(options.resizeQuality, "high");
      return bitmap;
    },
    createCanvasImpl: (width, height) => {
      assert.equal(width, 3000);
      assert.equal(height, 2000);
      return makeCanvas(async ({ type }) => new Blob(["webp-data"], { type }), draws);
    },
    FileImpl: FakeFile,
  });
  assert.equal(result.converted, true);
  assert.equal(result.file.name, "camera.webp");
  assert.equal(result.file.type, "image/webp");
  assert.deepEqual(draws[0].slice(1), [0, 0, 3000, 2000]);
  assert.equal(closed, true);
});

test("falls back to JPEG and composites transparency onto a cleared white canvas", async () => {
  const operations = [];
  const result = await normalizeImageForUpload(makeFile("raw.avif", "image/avif"), {
    createImageBitmapImpl: async () => ({ width: 100, height: 50, close() {} }),
    createCanvasImpl: () => {
      let calls = 0;
      return {
        width: 100,
        height: 50,
        getContext() {
          return {
            drawImage: () => operations.push("draw"),
            clearRect: () => operations.push("clear"),
            fillRect: () => operations.push("white"),
            set fillStyle(value) { operations.push(value); },
          };
        },
        convertToBlob: async ({ type }) => {
          calls += 1;
          if (calls === 1) throw new Error("webp unavailable");
          return new Blob(["jpeg-data"], { type });
        },
      };
    },
    FileImpl: FakeFile,
  });
  assert.equal(result.file.name, "raw.jpg");
  assert.equal(result.file.type, "image/jpeg");
  assert.deepEqual(operations, ["draw", "clear", "#ffffff", "white", "draw"]);
});

test("fails closed when the browser cannot decode an input format", async () => {
  await assert.rejects(
    normalizeImageForUpload(makeFile(), {
      createImageBitmapImpl: async () => { throw new Error("unsupported"); },
    }),
    /browser_cannot_decode_source_image/,
  );
});

test("rejects excessive decoded pixel dimensions and still releases bitmap", async () => {
  let closed = false;
  await assert.rejects(
    normalizeImageForUpload(makeFile(), {
      createImageBitmapImpl: async () => ({
        width: 10001,
        height: 10000,
        close() { closed = true; },
      }),
      FileImpl: FakeFile,
    }),
    /image_dimensions_not_supported/,
  );
  assert.equal(closed, true);
});

test("rejects images above the decoded pixel budget and releases the bitmap", async () => {
  let closed = false;
  await assert.rejects(
    normalizeImageForUpload(makeFile(), {
      createImageBitmapImpl: async () => ({
        width: 4000,
        height: 4001,
        close() { closed = true; },
      }),
      FileImpl: FakeFile,
    }),
    /image_dimensions_not_supported/,
  );
  assert.equal(closed, true);
});

test("does not treat videos or unknown extensions as still images", async () => {
  await assert.rejects(
    normalizeImageForUpload(makeFile("clip.mov", "video/quicktime")),
    /unsupported_image_format/,
  );
  await assert.rejects(
    normalizeImageForUpload(makeFile("archive.bin", "application/octet-stream")),
    /unsupported_image_format/,
  );
});

test("publishes conservative normalization limits", () => {
  assert.equal(IMAGE_NORMALIZATION_LIMITS.maxOutputDimension, 3000);
  assert.equal(IMAGE_NORMALIZATION_LIMITS.maxDecodedPixels, 16_000_000);
  assert.equal(IMAGE_NORMALIZATION_LIMITS.maxInputBytes, 50 * 1024 * 1024);
});
