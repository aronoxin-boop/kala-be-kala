import test from "node:test";
import assert from "node:assert/strict";
import { prepareMediaSelection } from "../src/features/media/prepare-media-selection.js";

const media = (name, type, size = 1024) => ({ name, type, size });

test("keeps canonical images and videos upload-ready without changing their identity", async () => {
  const jpg = media("photo.jpg", "image/jpeg");
  const mp4 = media("clip.mp4", "video/mp4");
  const result = await prepareMediaSelection([jpg, mp4], {
    normalizeImage: async source => ({ file: source, converted: false }),
  });
  assert.equal(result.ready, true);
  assert.deepEqual(result.files, [jpg, mp4]);
  assert.deepEqual(result.statuses.map((item) => item.status), ["ready", "video_ready"]);
});

test("uses normalized image derivatives for non-canonical mobile photos", async () => {
  const heic = media("iphone.heic", "image/heic");
  const derivative = media("iphone.webp", "image/webp");
  const result = await prepareMediaSelection([heic], {
    normalizeImage: async (source) => ({
      file: derivative,
      converted: true,
      sourceName: source.name,
    }),
  });
  assert.equal(result.ready, true);
  assert.deepEqual(result.files, [derivative]);
  assert.equal(result.statuses[0].status, "converted");
});

test("does not pass through a source image when browser conversion fails", async () => {
  const raw = media("camera.dng", "image/x-adobe-dng");
  const result = await prepareMediaSelection([raw], {
    normalizeImage: async () => { throw new Error("browser_cannot_decode_source_image"); },
  });
  assert.equal(result.ready, false);
  assert.deepEqual(result.files, []);
  assert.equal(result.statuses[0].status, "unsupported");
  assert.equal(result.statuses[0].reason, "browser_cannot_decode_source_image");
});

test("accepts canonical MP4 when a mobile browser omits the MIME type", async () => {
  const mp4 = media("camera.mp4", "");
  const result = await prepareMediaSelection([mp4]);
  assert.equal(result.ready, true);
  assert.deepEqual(result.files, [mp4]);
});

test("does not mark MOV, 3GP or M4V as upload-ready without transcoding", async () => {
  for (const [name, type] of [
    ["iphone.mov", "video/quicktime"],
    ["legacy.3gp", "video/3gpp"],
    ["apple.m4v", "video/x-m4v"],
  ]) {
    const source = media(name, type);
    const result = await prepareMediaSelection([source]);
    assert.equal(result.ready, false, name);
    assert.deepEqual(result.files, []);
    assert.equal(result.statuses[0].status, "conversion_required");
    assert.equal(result.statuses[0].file, source);
  }
});

test("prepares independent files and reports a partial failure explicitly", async () => {
  const heic = media("photo.heic", "image/heic");
  const mov = media("clip.mov", "video/quicktime");
  const result = await prepareMediaSelection([heic, mov], {
    normalizeImage: async () => { throw new Error("decoder_unavailable"); },
  });
  assert.equal(result.ready, false);
  assert.deepEqual(result.files, []);
  assert.deepEqual(result.statuses.map((item) => item.status), ["unsupported", "conversion_required"]);
});

test("rejects a browser File whose bytes do not match its filename before image decoding", async () => {
  const blob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])]);
  const disguised = {
    name: "disguised.jpg",
    type: "image/jpeg",
    size: blob.size,
    slice: blob.slice.bind(blob),
  };
  let decoderCalled = false;
  const result = await prepareMediaSelection([disguised], {
    normalizeImage: async () => { decoderCalled = true; throw new Error("should_not_run"); },
  });
  assert.equal(result.ready, false);
  assert.equal(result.statuses[0].status, "unsupported");
  assert.equal(result.statuses[0].reason, "media_signature_mismatch");
  assert.equal(decoderCalled, false);
});

test("accepts an MP4 browser File after its ISO-BMFF signature is checked", async () => {
  const bytes = new Uint8Array([
    0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
    0, 0, 0, 0, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0,
  ]);
  const blob = new Blob([bytes]);
  const mp4 = { name: "camera.mp4", type: "video/mp4", size: blob.size, slice: blob.slice.bind(blob) };
  const result = await prepareMediaSelection([mp4]);
  assert.equal(result.ready, true);
  assert.equal(result.statuses[0].status, "video_ready");
});


test("isolates signature inspection errors and continues preparing later files", async () => {
  const broken = {
    name: "broken.jpg",
    type: "image/jpeg",
    size: 12,
    slice() { throw new Error("read_failed"); },
  };
  const good = media("good.jpg", "image/jpeg");
  const result = await prepareMediaSelection([broken, good], {
    normalizeImage: async source => ({ file: source, converted: false }),
  });
  assert.equal(result.ready, false);
  assert.deepEqual(result.files, [good]);
  assert.deepEqual(result.statuses.map((item) => item.status), ["unsupported", "ready"]);
  assert.equal(result.statuses[0].reason, "media_signature_inspection_failed");
});
