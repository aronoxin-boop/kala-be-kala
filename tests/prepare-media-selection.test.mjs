import test from "node:test";
import assert from "node:assert/strict";
import { prepareMediaSelection } from "../src/features/media/prepare-media-selection.js";

const media = (name, type, size = 1024) => ({ name, type, size });

test("keeps canonical images and videos upload-ready without changing their identity", async () => {
  const jpg = media("photo.jpg", "image/jpeg");
  const mp4 = media("clip.mp4", "video/mp4");
  const result = await prepareMediaSelection([jpg, mp4]);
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
