import test from "node:test";
import assert from "node:assert/strict";
import { createAdMediaService } from "../src/services/ad-media.js";

function makeClient({ reserve, upload, finalize, user = { id: "user-1" } } = {}) {
  const calls = [];
  const client = {
    auth: { getUser: async () => ({ data: { user }, error: null }) },
    functions: {
      invoke: async (name, options) => {
        calls.push(["invoke", name, options]);
        if (name === "reserve-ad-media-upload") return reserve
          ? reserve(options) : { data: { status: "reserved", reservationId: "r1", storagePath: "user-1/42/file.jpg" }, error: null };
        if (name === "finalize-ad-media") return finalize
          ? finalize(options) : { data: { status: "finalized", mediaId: "media-1" }, error: null };
        throw new Error("unexpected function");
      },
    },
    storage: {
      from: (bucket) => ({
        upload: async (path, file, options) => {
          calls.push(["upload", bucket, path, file, options]);
          return upload ? upload(path, file, options) : { error: null };
        },
      }),
    },
  };
  return { client, calls };
}

const file = (name = "one.jpg", type = "image/jpeg", size = 10) =>
  new Blob(["0123456789"], { type, size });

test("reserves, uploads privately without upsert, then finalizes in order", async () => {
  const { client, calls } = makeClient();
  const ids = await createAdMediaService(client).uploadForDraft({
    adId: "42", files: [file()],
  });
  assert.deepEqual(ids, ["media-1"]);
  assert.deepEqual(calls.map((call) => call[1]), [
    "reserve-ad-media-upload", "ad-media", "finalize-ad-media",
  ]);
  assert.equal(calls[1][4].upsert, false);
  assert.equal(calls[1][4].contentType, "image/jpeg");
});

test("rejects unauthenticated users before requesting a reservation", async () => {
  const { client, calls } = makeClient({ user: null });
  await assert.rejects(
    createAdMediaService(client).uploadForDraft({ adId: "42", files: [file()] }),
    /وارد حساب/,
  );
  assert.equal(calls.length, 0);
});

test("does not upload when reservation fails", async () => {
  const { client, calls } = makeClient({
    reserve: async () => ({ data: null, error: new Error("reservation denied") }),
  });
  await assert.rejects(
    createAdMediaService(client).uploadForDraft({ adId: "42", files: [file()] }),
    /reservation denied/,
  );
  assert.equal(calls.length, 1);
});

test("does not finalize when Storage upload fails", async () => {
  const { client, calls } = makeClient({
    upload: async () => ({ error: new Error("storage failed") }),
  });
  await assert.rejects(
    createAdMediaService(client).uploadForDraft({ adId: "42", files: [file()] }),
    /storage failed/,
  );
  assert.equal(calls.filter((call) => call[0] === "invoke").length, 1);
});

test("does not report success when finalization fails", async () => {
  const { client } = makeClient({
    finalize: async () => ({ data: null, error: new Error("finalize failed") }),
  });
  await assert.rejects(
    createAdMediaService(client).uploadForDraft({ adId: "42", files: [file()] }),
    /finalize failed/,
  );
});

test("rejects invalid ad IDs and unsupported files", async () => {
  const { client, calls } = makeClient();
  const service = createAdMediaService(client);
  await assert.rejects(service.uploadForDraft({ adId: "42x", files: [file()] }));
  await assert.rejects(service.uploadForDraft({
    adId: "42", files: [file("bad.svg", "image/svg+xml")],
  }));
  assert.equal(calls.length, 0);
});
