import test from "node:test";
import assert from "node:assert/strict";
import { createListingMediaService } from "../src/services/listing-media.js";

const userId = "11111111-1111-4111-8111-111111111111";
const listingId = "22222222-2222-4222-8222-222222222222";
const reservationId = "33333333-3333-4333-8333-333333333333";
const fileId = "44444444-4444-4444-8444-444444444444";
const mediaId = "55555555-5555-4555-8555-555555555555";
const file = (type = "image/jpeg") => new Blob(["1234567890"], { type });

function makeClient({ reserve, upload, finalize, delivery, remove, user = { id: userId } } = {}) {
  const calls = [];
  const client = {
    auth: { getUser: async () => ({ data: { user }, error: null }) },
    functions: { invoke: async (name, options) => {
      calls.push(["invoke", name, options]);
      if (name === "reserve-listing-media-upload") return reserve
        ? reserve(options)
        : { data: { status: "reserved", reservationId, storagePath: `${userId}/${listingId}/${fileId}.jpg` }, error: null };
      if (name === "finalize-listing-media") return finalize
        ? finalize(options)
        : { data: { status: "finalized", mediaId }, error: null };
      if (name === "get-listing-media-urls") return delivery
        ? delivery(options) : { data: { media: [{ id: mediaId, url: "https://signed.example/short" }] }, error: null };
      if (name === "delete-listing-media") return remove
        ? remove(options) : { data: { deleted: true, mediaId: options.body.mediaId }, error: null };
      throw new Error("unexpected function");
    } },
    storage: { from: (bucket) => ({ upload: async (path, selected, options) => {
      calls.push(["upload", bucket, path, selected, options]);
      return upload ? upload(path, selected, options) : { error: null };
    } }) },
  };
  return { client, calls };
}

test("UUID listing upload reserves, uploads privately and finalizes in order", async () => {
  const { client, calls } = makeClient();
  const ids = await createListingMediaService(client).uploadForDraft({ listingId, files: [file()] });
  assert.deepEqual(ids, [mediaId]);
  assert.deepEqual(calls.map((x) => x[1]), [
    "reserve-listing-media-upload", "listing-media", "finalize-listing-media",
  ]);
  assert.equal(calls[1][4].upsert, false);
  assert.deepEqual(calls[0][2].body, { listingId, mimeType: "image/jpeg", byteSize: 10 });
  assert.deepEqual(calls[2][2].body, {
    listingId, storagePath: `${userId}/${listingId}/${fileId}.jpg`, sortOrder: 0,
  });
});

test("rejects unauthenticated user before reservation", async () => {
  const { client, calls } = makeClient({ user: null });
  await assert.rejects(createListingMediaService(client).uploadForDraft({ listingId, files: [file()] }), /وارد حساب/);
  assert.equal(calls.length, 0);
});

test("rejects numeric or malformed listing IDs and unsupported files", async () => {
  const { client, calls } = makeClient();
  const service = createListingMediaService(client);
  await assert.rejects(service.uploadForDraft({ listingId: "42", files: [file()] }));
  await assert.rejects(service.uploadForDraft({
    listingId, files: [new Blob(["x"], { type: "image/svg+xml" })],
  }));
  assert.equal(calls.length, 0);
});

test("rejects a reservation path belonging to another user before Storage upload", async () => {
  const { client, calls } = makeClient({ reserve: async () => ({
    data: { status: "reserved", reservationId, storagePath: `99999999-9999-4999-8999-999999999999/${listingId}/${fileId}.jpg` },
    error: null,
  }) });
  await assert.rejects(createListingMediaService(client).uploadForDraft({ listingId, files: [file()] }), /مسیر فایل/);
  assert.equal(calls.filter((x) => x[0] === "upload").length, 0);
});

test("does not finalize when private Storage upload fails", async () => {
  const { client, calls } = makeClient({ upload: async () => ({ error: new Error("storage failed") }) });
  await assert.rejects(createListingMediaService(client).uploadForDraft({ listingId, files: [file()] }), /storage failed/);
  assert.equal(calls.filter((x) => x[1] === "finalize-listing-media").length, 0);
});

test("does not return success when finalization fails", async () => {
  const { client } = makeClient({ finalize: async () => ({ data: null, error: new Error("finalize failed") }) });
  await assert.rejects(createListingMediaService(client).uploadForDraft({ listingId, files: [file()] }), /finalize failed/);
});

test("requests published media URLs with bounded unique UUIDs", async () => {
  const { client, calls } = makeClient();
  const result = await createListingMediaService(client).getPublishedMediaUrls({ listingId, mediaIds: [mediaId] });
  assert.equal(result.media[0].id, mediaId);
  assert.equal(calls[0][1], "get-listing-media-urls");
  assert.deepEqual(calls[0][2].body, { listingId, mediaIds: [mediaId] });
});

test("deletes draft media only through authenticated server function", async () => {
  const { client, calls } = makeClient();
  assert.equal(await createListingMediaService(client).deleteFromDraft({ mediaId }), true);
  assert.equal(calls[0][1], "delete-listing-media");
  assert.deepEqual(calls[0][2].body, { mediaId });
});

test("reports completed media and absolute index when a later file fails", async () => {
  let reservationCount = 0;
  let uploadCount = 0;
  const secondFileId = "66666666-6666-4666-8666-666666666666";
  const { client, calls } = makeClient({
    reserve: async () => {
      reservationCount += 1;
      const selectedId = reservationCount === 1 ? fileId : secondFileId;
      return { data: {
        status: "reserved", reservationId,
        storagePath: `${userId}/${listingId}/${selectedId}.jpg`,
      }, error: null };
    },
    upload: async () => {
      uploadCount += 1;
      return uploadCount === 1 ? { error: null } : { error: new Error("second file failed") };
    },
  });
  await assert.rejects(
    createListingMediaService(client).uploadForDraft({
      listingId, files: [file(), file()], startOrder: 3,
    }),
    error => {
      assert.deepEqual(error.completedMediaIds, [mediaId]);
      assert.equal(error.failedIndex, 4);
      assert.equal(error.listingId, listingId);
      return /second file failed/.test(error.message);
    },
  );
  const finalization = calls.find(x => x[1] === "finalize-listing-media");
  assert.equal(finalization[2].body.sortOrder, 3);
});

test("rejects a resumed upload that would exceed the eight-file ordering cap", async () => {
  const { client, calls } = makeClient();
  await assert.rejects(
    createListingMediaService(client).uploadForDraft({
      listingId, files: [file(), file()], startOrder: 7,
    }),
    /سقف مجاز/,
  );
  assert.equal(calls.length, 0);
});
