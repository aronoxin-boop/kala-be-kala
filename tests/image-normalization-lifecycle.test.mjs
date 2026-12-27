import test from "node:test";
import assert from "node:assert/strict";
import { normalizeImageForUpload } from "../src/features/media/image-normalization.js";

function makeHarness({ failEncoding = false } = {}) {
  const state = { bitmapClosed: 0, canvasWidth: 0, canvasHeight: 0, encodeCalls: 0 };
  const bitmap = {
    width: 1200,
    height: 800,
    close() { state.bitmapClosed += 1; },
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext() {
      return {
        drawImage() {},
        clearRect() {},
        fillRect() {},
      };
    },
    toBlob(callback, type) {
      state.encodeCalls += 1;
      if (failEncoding) {
        callback(null);
        return;
      }
      callback(new Blob(["encoded-image"], { type }));
    },
    set width(value) { state.canvasWidth = value; },
    get width() { return state.canvasWidth; },
    set height(value) { state.canvasHeight = value; },
    get height() { return state.canvasHeight; },
  };
  class TestFile extends Blob {
    constructor(parts, name, options) {
      super(parts, options);
      this.name = name;
      this.lastModified = options.lastModified;
    }
  }
  return {
    state,
    options: {
      createImageBitmapImpl: async () => bitmap,
      createCanvasImpl: () => canvas,
      FileImpl: TestFile,
    },
  };
}

test("releases decoded bitmap and canvas backing store after successful normalization", async () => {
  const harness = makeHarness();
  const result = await normalizeImageForUpload(
    { name: "photo.jpg", type: "image/jpeg", size: 12, lastModified: 1 },
    harness.options,
  );

  assert.equal(result.file.type, "image/webp");
  assert.equal(harness.state.bitmapClosed, 1);
  assert.equal(harness.state.canvasWidth, 0);
  assert.equal(harness.state.canvasHeight, 0);
});

test("releases decoded bitmap and canvas backing store when encoding fails", async () => {
  const harness = makeHarness({ failEncoding: true });

  await assert.rejects(
    normalizeImageForUpload(
      { name: "photo.jpg", type: "image/jpeg", size: 12, lastModified: 1 },
      harness.options,
    ),
    /image_encode_failed/,
  );

  assert.equal(harness.state.bitmapClosed, 1);
  assert.equal(harness.state.canvasWidth, 0);
  assert.equal(harness.state.canvasHeight, 0);
  assert.equal(harness.state.encodeCalls, 2);
});
