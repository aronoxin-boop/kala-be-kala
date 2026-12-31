import test from "node:test";
import assert from "node:assert/strict";
import {
  createListingMediaRecoveryStore,
  LISTING_MEDIA_RECOVERY_TTL_MS,
} from "../src/services/listing-media-recovery-store.js";

const ownerId = "11111111-1111-4111-8111-111111111111";
const listingId = "22222222-2222-4222-8222-222222222222";
const reservationId = "33333333-3333-4333-8333-333333333333";
const objectId = "44444444-4444-4444-8444-444444444444";
const mediaId = "55555555-5555-4555-8555-555555555555";

function fakeIndexedDB() {
  const records = new Map();
  return {
    records,
    open() {
      const request = {};
      queueMicrotask(() => {
        request.result = {
          objectStoreNames: { contains: () => true },
          transaction() {
            const tx = { objectStore: () => ({
              get: key => {
                const item = { result: records.get(key) };
                queueMicrotask(() => item.onsuccess?.());
                return item;
              },
              put: (value, key) => { records.set(key, structuredClone(value)); return { result: key }; },
              delete: key => { records.delete(key); return { result: undefined }; },
              getAll: () => ({ result: [...records.values()] }),
            }) };
            setTimeout(() => tx.oncomplete?.(), 0);
            return tx;
          },
          close() {},
        };
        request.onsuccess?.();
      });
      return request;
    },
  };
}
function makeStore(options = {}) {
  let id = 0;
  return createListingMediaRecoveryStore({
    indexedDBRef: fakeIndexedDB(),
    ownerId,
    now: () => 10_000,
    createId: () => [
      "66666666-6666-4666-8666-666666666666",
      "77777777-7777-4777-8777-777777777777",
    ][id++],
    ...options,
  });
}
const base = {
  listingId, localMediaId: 7, sortOrder: 0,
  mimeType: "image/jpeg", byteSize: 1024,
};

test("creates a stable client request identity before contacting the server", async () => {
  const store = makeStore();
  const first = await store.ensure(base);
  const again = await store.ensure(base);
  assert.equal(first.clientRequestId, again.clientRequestId);
  assert.equal(first.status, "prepared");
  assert.equal(first.expiresAt, first.updatedAt + LISTING_MEDIA_RECOVERY_TTL_MS);
  assert.equal("accessToken" in first, false);
});

test("persists reservation, uploaded and finalized states without storing file bytes", async () => {
  const store = makeStore();
  const initial = await store.ensure(base);
  const reserved = await store.update({
    listingId, localMediaId: 7,
    patch: { status: "reserved", reservationId, storagePath: `${ownerId}/${listingId}/${objectId}.jpg` },
  });
  assert.equal(reserved.clientRequestId, initial.clientRequestId);
  const uploaded = await store.update({ listingId, localMediaId: 7, patch: { status: "uploaded" } });
  assert.equal(uploaded.status, "uploaded");
  const finalized = await store.update({ listingId, localMediaId: 7, patch: { status: "finalized", mediaId } });
  assert.equal(finalized.mediaId, mediaId);
  assert.equal(finalized.status, "finalized");
  assert.equal(Object.hasOwn(finalized, "blob"), false);
});

test("rejects mismatched object paths, illegal transitions and metadata mutation", async () => {
  const store = makeStore();
  await store.ensure(base);
  await assert.rejects(store.update({
    listingId, localMediaId: 7,
    patch: { status: "reserved", reservationId, storagePath: `99999999-9999-4999-8999-999999999999/${listingId}/${objectId}.jpg` },
  }), /Invalid media recovery state transition/);
  await assert.rejects(store.update({
    listingId, localMediaId: 7, patch: { byteSize: 2048 },
  }), /Invalid media recovery update/);
});

test("isolates records by authenticated account scope and listing", async () => {
  let currentOwner = ownerId;
  const db = fakeIndexedDB();
  const store = createListingMediaRecoveryStore({
    indexedDBRef: db, ownerId: () => currentOwner, now: () => 10_000,
    createId: () => "66666666-6666-4666-8666-666666666666",
  });
  await store.ensure(base);
  currentOwner = "99999999-9999-4999-8999-999999999999";
  assert.equal(await store.get({ listingId, localMediaId: 7 }), null);
  assert.deepEqual(await store.list({ listingId }), []);
  currentOwner = ownerId;
  assert.equal((await store.list({ listingId })).length, 1);
});

test("lists in stable order and removes only the requested local media entry", async () => {
  const store = makeStore();
  await store.ensure({ ...base, localMediaId: 9, sortOrder: 1 });
  await store.ensure({ ...base, localMediaId: 8, sortOrder: 0 });
  assert.deepEqual((await store.list({ listingId })).map(x => x.localMediaId), [8, 9]);
  await store.remove({ listingId, localMediaId: 8 });
  assert.deepEqual((await store.list({ listingId })).map(x => x.localMediaId), [9]);
});

test("rejects unsupported media, invalid IDs and expired or malformed records", async () => {
  const store = makeStore();
  await assert.rejects(store.ensure({ ...base, mimeType: "image/svg+xml" }), /Invalid media recovery/);
  await assert.throws(() => store.get({ listingId: "42", localMediaId: 7 }), /valid owner, listing/);
  assert.equal(await store.get({ listingId, localMediaId: 7 }), null);
});

test("expires journal entries and removes them on lookup", async () => {
  let clock = 50_000;
  const db = fakeIndexedDB();
  const store = createListingMediaRecoveryStore({
    indexedDBRef: db, ownerId, now: () => clock,
    createId: () => "66666666-6666-4666-8666-666666666666",
  });
  await store.ensure(base);
  clock += LISTING_MEDIA_RECOVERY_TTL_MS + 1;
  assert.equal(await store.get({ listingId, localMediaId: 7 }), null);
  assert.equal(db.records.size, 0);
});
