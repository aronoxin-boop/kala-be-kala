import test from "node:test";
import assert from "node:assert/strict";
import {
  createLocalDraftStore,
  createLocalDraftRecord,
  restoreLocalDraftRecord,
  restoreLocalDraftMediaQueue,
  LOCAL_DRAFT_TTL_MS,
  LOCAL_DRAFT_MAX_TOTAL_BYTES,
  getLocalDraftStorageKey,
} from "../src/features/listings/local-draft-store.js";

class FakeFile extends Blob {
  constructor(parts, name, options = {}) {
    super(parts, options);
    this.name = name;
    this.lastModified = options.lastModified ?? 0;
  }
}

const makeFile = (name, type, content = "media") =>
  new FakeFile([content], name, { type, lastModified: 1234 });

test("stores only allowlisted listing fields and local media blobs with a seven-day expiry", () => {
  const source = makeFile("camera.jpg", "image/jpeg");
  const prepared = makeFile("camera.webp", "image/webp");
  const record = createLocalDraftRecord({
    fields: {
      title: "زمین برای معاوضه",
      category: "ملک و زمین",
      province: "خوزستان",
      city: "اهواز",
      offeredItem: "زمین",
      wants: ["خودرو"],
      description: "توضیح",
      categoryAttributes: { property_type: "land" },
      cashDirection: "none",
      cashAmount: null,
      accessToken: "must-not-be-saved",
    },
    media: [{ id: 7, status: "converted", source, preparedFile: prepared }],
    remoteDraftId: "22222222-2222-4222-8222-222222222222",
  }, 1000);

  assert.equal(record.expiresAt, 1000 + LOCAL_DRAFT_TTL_MS);
  assert.equal(record.fields.title, "زمین برای معاوضه");
  assert.equal(record.remoteDraftId, "22222222-2222-4222-8222-222222222222");
  assert.equal("accessToken" in record.fields, false);
  assert.equal(record.media[0].source.blob.size, source.size);
  assert.equal(record.media[0].prepared.blob.size, prepared.size);
});

test("restores local media as File objects while preserving order and status", () => {
  const first = makeFile("one.jpg", "image/jpeg");
  const second = makeFile("two.mp4", "video/mp4");
  const record = createLocalDraftRecord({
    fields: { title: "Draft", wants: ["one"] },
    media: [
      { id: 1, status: "ready", source: first, preparedFile: first },
      { id: 2, status: "video_ready", source: second, preparedFile: second },
    ],
  }, 1000);
  const restored = restoreLocalDraftRecord(record, { now: 2000, FileConstructor: FakeFile });
  assert.equal(restored.media.length, 2);
  assert.deepEqual(restored.media.map(item => item.source.name), ["one.jpg", "two.mp4"]);
  assert.deepEqual(restored.media.map(item => item.status), ["ready", "video_ready"]);
  assert.equal(restored.media[0].preparedFile.type, "image/jpeg");
});

test("rejects expired drafts and malformed records without restoring their files", () => {
  const file = makeFile("one.jpg", "image/jpeg");
  const record = createLocalDraftRecord({
    fields: { title: "Draft" },
    media: [{ status: "ready", source: file, preparedFile: file }],
  }, 1000);
  assert.equal(restoreLocalDraftRecord(record, { now: record.expiresAt, FileConstructor: FakeFile }), null);
  assert.equal(restoreLocalDraftRecord({ ...record, version: 99 }, { now: 2000, FileConstructor: FakeFile }), null);
});

test("rejects unsupported media statuses and more than eight media files", () => {
  const file = makeFile("one.jpg", "image/jpeg");
  assert.throws(() => createLocalDraftRecord({
    fields: {},
    media: [{ status: "uploaded", source: file }],
  }), /Invalid local draft media status/);
  assert.throws(() => createLocalDraftRecord({
    fields: {},
    media: Array.from({ length: 9 }, () => ({ status: "ready", source: file })),
  }), /at most eight/);
});

test("rejects empty or oversized media before storing a draft", () => {
  const empty = makeFile("empty.jpg", "image/jpeg", "");
  assert.throws(() => createLocalDraftRecord({
    fields: {},
    media: [{ status: "ready", source: empty }],
  }), /Invalid local draft media file/);
});


test("restores only safe allowlisted fields from a locally modified record", () => {
  const record = createLocalDraftRecord({
    fields: {
      title: "Draft",
      wants: ["car", "land"],
      cashDirection: "pay",
      categoryAttributes: { area: 120, nested: { unsafe: true } },
    },
  }, 1000);
  const tampered = {
    ...record,
    fields: {
      ...record.fields,
      accessToken: "must-not-return",
      wants: ["car", 42, "land", "house", "phone", "extra"],
      cashDirection: "unexpected",
      categoryAttributes: { area: 120, nested: { unsafe: true }, extra: false },
    },
  };
  const restored = restoreLocalDraftRecord(tampered, { now: 2000, FileConstructor: FakeFile });
  assert.equal("accessToken" in restored.fields, false);
  assert.deepEqual(restored.fields.wants, ["car", "land", "house", "phone"]);
  assert.equal(restored.fields.cashDirection, "none");
  assert.deepEqual(restored.fields.categoryAttributes, { area: "120", extra: "false" });
});


test("normalizes interrupted media processing and never marks missing prepared files ready", () => {
  const source = makeFile("one.jpg", "image/jpeg");
  const readySource = makeFile("two.jpg", "image/jpeg");
  const prepared = makeFile("two.webp", "image/webp");
  const restored = restoreLocalDraftMediaQueue([
    { id: 1, source, status: "processing", preparedFile: null },
    { id: 2, source: readySource, status: "ready", preparedFile: prepared },
    { id: 3, source: readySource, status: "converted", preparedFile: null },
    { id: 4, source: readySource, status: "queued", preparedFile: null },
    { id: 5, source: readySource, status: "conversion_required", preparedFile: null },
  ]);
  assert.deepEqual(restored.map(item => item.status), [
    "failed", "ready", "failed", "queued", "conversion_required",
  ]);
  assert.deepEqual(restored.map(item => item.id), [1, 2, 3, 4, 5]);
  assert.equal(restored[1].preparedFile.name, "two.webp");
  assert.equal(restored[0].cancelled, false);
  assert.throws(() => restoreLocalDraftMediaQueue([{ id: 1, source, status: "unknown" }]), /Invalid local draft media queue item/);
  assert.throws(() => restoreLocalDraftMediaQueue([
    { id: 7, source, status: "queued" },
    { id: 7, source, status: "queued" },
  ]), /Invalid local draft media queue item/);
});



test("enforces a combined source and prepared-media storage limit", () => {
  const sizedFile = size => ({
    name: "large.bin",
    type: "application/octet-stream",
    lastModified: 1,
    size,
    slice: () => ({ size }),
  });
  const sourceFile = sizedFile(40 * 1024 * 1024);
  const preparedFile = sizedFile(50 * 1024 * 1024);
  const items = Array.from({ length: 3 }, (_, index) => ({
    id: index + 1,
    status: "ready",
    source: sourceFile,
    preparedFile,
  }));
  assert.equal(LOCAL_DRAFT_MAX_TOTAL_BYTES, 240 * 1024 * 1024);
  assert.throws(() => createLocalDraftRecord({
    fields: {},
    media: items,
  }), /total storage limit/);
  assert.throws(() => restoreLocalDraftMediaQueue(items.map(item => ({
    ...item,
    source: sourceFile,
  }))), /total storage limit/);
});

test("local draft storage keys are isolated by validated account scope", () => {
  assert.equal(getLocalDraftStorageKey("anonymous"), "active:anonymous");
  assert.equal(getLocalDraftStorageKey("user-123"), "active:user-123");
  assert.notEqual(getLocalDraftStorageKey("user-123"), getLocalDraftStorageKey("user-456"));
  assert.throws(() => getLocalDraftStorageKey("../shared"), /valid local draft storage scope/);
  assert.throws(() => getLocalDraftStorageKey(""), /valid local draft storage scope/);
});

test("bounds locally saved text and category attributes before persistence", () => {
  const record = createLocalDraftRecord({
    fields: {
      title: "t".repeat(150),
      category: "c".repeat(100),
      province: "p".repeat(100),
      city: "x".repeat(100),
      offeredItem: "o".repeat(200),
      wants: Array.from({ length: 8 }, () => "w".repeat(200)),
      description: "d".repeat(4000),
      categoryAttributes: Object.fromEntries(
        Array.from({ length: 45 }, (_, index) => [`field_${index}`, "a".repeat(200)]),
      ),
    },
  }, 1000);

  assert.equal(record.fields.title.length, 100);
  assert.equal(record.fields.category.length, 80);
  assert.equal(record.fields.province.length, 60);
  assert.equal(record.fields.city.length, 60);
  assert.equal(record.fields.offeredItem.length, 160);
  assert.equal(record.fields.wants.length, 5);
  assert.equal(record.fields.wants[0].length, 160);
  assert.equal(record.fields.description.length, 3000);
  assert.equal(Object.keys(record.fields.categoryAttributes).length, 40);
  assert.equal(record.fields.categoryAttributes.field_0.length, 160);
});


test("bounds restored text fields from locally modified IndexedDB records", () => {
  const record = createLocalDraftRecord({ fields: { title: "safe" } }, 1000);
  const tampered = {
    ...record,
    fields: {
      ...record.fields,
      title: "t".repeat(150),
      description: "d".repeat(5000),
      cashAmount: "9".repeat(100),
      wants: ["w".repeat(300)],
    },
  };
  const restored = restoreLocalDraftRecord(tampered, { now: 2000, FileConstructor: FakeFile });
  assert.equal(restored.fields.title.length, 100);
  assert.equal(restored.fields.description.length, 3000);
  assert.equal(restored.fields.cashAmount.length, 40);
  assert.equal(restored.fields.wants[0].length, 160);
});




test("does not restore a locally modified draft with an extended lifetime", () => {
  const record = createLocalDraftRecord({ fields: { title: "Draft" } }, 1000);
  const extended = {
    ...record,
    expiresAt: record.savedAt + LOCAL_DRAFT_TTL_MS + 1,
  };
  assert.equal(restoreLocalDraftRecord(extended, {
    now: 2000,
    FileConstructor: FakeFile,
  }), null);
});

test("rejects locally modified media metadata that does not match the stored blob", () => {
  const file = makeFile("one.jpg", "image/jpeg");
  const record = createLocalDraftRecord({
    fields: { title: "Draft" },
    media: [{ id: 1, status: "ready", source: file, preparedFile: file }],
  }, 1000);
  const tampered = {
    ...record,
    media: [{
      ...record.media[0],
      source: { ...record.media[0].source, size: record.media[0].source.size + 1 },
    }],
  };
  assert.equal(restoreLocalDraftRecord(tampered, {
    now: 2000,
    FileConstructor: FakeFile,
  }), null);
});

test("rejects duplicate or invalid media IDs in locally saved and restored records", () => {
  const file = makeFile("one.jpg", "image/jpeg");
  assert.throws(() => createLocalDraftRecord({
    fields: {},
    media: [
      { id: 4, status: "queued", source: file },
      { id: 4, status: "queued", source: file },
    ],
  }), /Duplicate local draft media id/);

  const record = createLocalDraftRecord({
    fields: {},
    media: [{ id: 4, status: "queued", source: file }],
  }, 1000);
  const tampered = {
    ...record,
    media: [{ ...record.media[0], id: -1 }],
  };
  assert.equal(restoreLocalDraftRecord(tampered, {
    now: 2000,
    FileConstructor: FakeFile,
  }), null);
});

function makeFakeIndexedDB(options = {}) {
  const records = new Map();
  let openCount = 0;
  return {
    records,
    open() {
      const request = {};
      const currentOpen = ++openCount;
      const delay = options.openDelay?.(currentOpen) ?? 0;
      setTimeout(() => {
        request.result = {
          objectStoreNames: { contains: () => true },
          transaction(_storeName, mode) {
            const transaction = {
              objectStore() {
                return {
                  put(value, key) { records.set(key, value); return { result: key }; },
                  get(key) {
                    const request = { result: records.get(key) };
                    queueMicrotask(() => request.onsuccess?.());
                    return request;
                  },
                  delete(key) { records.delete(key); return { result: undefined }; },
                };
              },
            };
            setTimeout(() => {
              options.afterTransactionComplete?.({ mode, records });
              transaction.oncomplete?.();
            }, 0);
            return transaction;
          },
          close() {},
        };
        request.onsuccess?.();
      }, delay);
      return request;
    },
  };
}

test("serializes concurrent writes so the newest requested draft wins", async () => {
  const store = createLocalDraftStore({
    indexedDBRef: makeFakeIndexedDB({ openDelay: count => count === 1 ? 25 : 0 }),
    FileConstructor: FakeFile,
    now: () => 5000,
  });

  await Promise.all([
    store.save({ fields: { title: "نسخه قدیمی" } }),
    store.save({ fields: { title: "آخرین نسخه" } }),
  ]);

  assert.equal((await store.load()).fields.title, "آخرین نسخه");
});

test("serializes legacy migration ahead of a newer save", async () => {
  const indexedDBRef = makeFakeIndexedDB({
    openDelay: count => count === 1 ? 25 : 0,
  });
  const legacyRecord = createLocalDraftRecord({
    fields: { title: "پیش‌نویس قدیمی" },
  }, 1000);
  indexedDBRef.records.set("active", legacyRecord);
  const store = createLocalDraftStore({
    indexedDBRef,
    FileConstructor: FakeFile,
    now: () => 5000,
  });

  const pendingLoad = store.load();
  const pendingSave = store.save({ fields: { title: "پیش‌نویس جدید" } });
  assert.equal((await pendingLoad).fields.title, "پیش‌نویس قدیمی");
  await pendingSave;
  assert.equal((await store.load()).fields.title, "پیش‌نویس جدید");
  assert.equal(indexedDBRef.records.has("active"), false);
  assert.equal(indexedDBRef.records.get("active:device").fields.title, "پیش‌نویس جدید");
});

test("local draft store resolves the active account scope for each operation", async () => {
  let activeScope = "user-a";
  const store = createLocalDraftStore({
    indexedDBRef: makeFakeIndexedDB(),
    FileConstructor: FakeFile,
    now: () => 2000,
    scope: () => activeScope,
  });

  const pendingSave = store.save({ fields: { title: "پیش‌نویس حساب اول" } });
  activeScope = "user-b";
  await pendingSave;
  activeScope = "user-a";
  assert.equal((await store.load()).fields.title, "پیش‌نویس حساب اول");
  activeScope = "user-b";
  await store.save({ fields: { title: "پیش‌نویس حساب دوم" } });

  assert.equal((await store.load()).fields.title, "پیش‌نویس حساب دوم");
  await store.clear();
  assert.equal(await store.load(), null);

  activeScope = "user-a";
  assert.equal((await store.load()).fields.title, "پیش‌نویس حساب اول");
});


test("enforces the listing source-media quota when saving and restoring a queue", () => {
  const sizedFile = (name, size) => ({
    name, type: "image/jpeg", lastModified: 1, size,
    slice: () => ({ size }),
  });
  const oversizedQueue = Array.from({ length: 3 }, (_, index) => ({
    id: index + 1,
    status: "queued",
    source: sizedFile(`photo-${index}.jpg`, 50 * 1024 * 1024),
    preparedFile: null,
  }));
  assert.throws(() => createLocalDraftRecord({
    fields: {}, media: oversizedQueue,
  }), /source media exceeds the listing media limit/);
  assert.throws(() => restoreLocalDraftMediaQueue(oversizedQueue), /source media exceeds the listing media limit/);
});

test("accepts the exact 120 MiB source-media quota in local drafts", () => {
  const sizedFile = (name, size) => ({
    name, type: "image/jpeg", lastModified: 1, size,
    slice: () => ({ size }),
  });
  const media = [50, 50, 20].map((mb, index) => ({
    id: index + 1,
    status: "queued",
    source: sizedFile(`photo-${index}.jpg`, mb * 1024 * 1024),
  }));
  const record = createLocalDraftRecord({ fields: {}, media }, 1000);
  assert.equal(record.media.length, 3);
  assert.equal(restoreLocalDraftMediaQueue(media).length, 3);
});


test("rejects a locally modified stored draft above the source-media quota", () => {
  const size = 50 * 1024 * 1024;
  const record = {
    version: 1,
    savedAt: 1000,
    expiresAt: 1000 + LOCAL_DRAFT_TTL_MS,
    fields: {},
    media: Array.from({ length: 3 }, (_, index) => ({
      id: index + 1,
      status: "queued",
      source: {
        name: `photo-${index}.jpg`,
        type: "image/jpeg",
        lastModified: 1,
        size,
        blob: { size },
      },
      prepared: null,
    })),
  };
  assert.equal(restoreLocalDraftRecord(record, {
    now: 2000,
    FileConstructor: FakeFile,
  }), null);
});


test("pending loads stay bound to the account scope captured when the operation starts", async () => {
  let activeScope = "user-a";
  const store = createLocalDraftStore({
    indexedDBRef: makeFakeIndexedDB(),
    FileConstructor: FakeFile,
    now: () => 3000,
    scope: () => activeScope,
  });
  await store.save({ fields: { title: "پیش‌نویس الف" } });
  activeScope = "user-b";
  await store.save({ fields: { title: "پیش‌نویس ب" } });

  activeScope = "user-a";
  const pendingLoad = store.load();
  activeScope = "user-b";
  assert.equal((await pendingLoad).fields.title, "پیش‌نویس الف");
  assert.equal((await store.load()).fields.title, "پیش‌نویس ب");
});

test("pending clears cannot delete another account draft after a scope switch", async () => {
  let activeScope = "user-a";
  const store = createLocalDraftStore({
    indexedDBRef: makeFakeIndexedDB(),
    FileConstructor: FakeFile,
    now: () => 4000,
    scope: () => activeScope,
  });
  await store.save({ fields: { title: "پیش‌نویس الف" } });
  activeScope = "user-b";
  await store.save({ fields: { title: "پیش‌نویس ب" } });

  activeScope = "user-a";
  const pendingClear = store.clear();
  activeScope = "user-b";
  await pendingClear;
  assert.equal((await store.load()).fields.title, "پیش‌نویس ب");
  activeScope = "user-a";
  assert.equal(await store.load(), null);
});


test("legacy migration preserves a device draft written by another tab before migration starts", async () => {
  const legacyRecord = createLocalDraftRecord({
    fields: { title: "پیش‌نویس قدیمی" },
  }, 1000);
  const newerDeviceRecord = createLocalDraftRecord({
    fields: { title: "پیش‌نویس جدید دستگاه" },
  }, 2000);
  let injected = false;
  const indexedDBRef = makeFakeIndexedDB({
    afterTransactionComplete: ({ mode, records }) => {
      if (mode === "readonly" && !injected) {
        injected = true;
        records.set("active:device", newerDeviceRecord);
      }
    },
  });
  indexedDBRef.records.set("active", legacyRecord);
  const store = createLocalDraftStore({
    indexedDBRef,
    FileConstructor: FakeFile,
    now: () => 5000,
  });

  const restored = await store.load();
  assert.equal(restored.fields.title, "پیش‌نویس جدید دستگاه");
  assert.equal(indexedDBRef.records.get("active:device").fields.title, "پیش‌نویس جدید دستگاه");
  assert.equal(indexedDBRef.records.get("active").fields.title, "پیش‌نویس قدیمی");
});


test("persists and clears a remote draft UUID without rewriting local media bytes", async () => {
  const indexedDBRef = makeFakeIndexedDB();
  const store = createLocalDraftStore({
    indexedDBRef, FileConstructor: FakeFile, now: () => 5000, scope: "user-123",
  });
  const file = makeFile("persisted.jpg", "image/jpeg");
  await store.save({
    fields: { title: "پیش‌نویس" },
    media: [{ id: 11, status: "ready", source: file, preparedFile: file }],
  });
  const before = indexedDBRef.records.get("active:user-123");
  assert.equal(await store.setRemoteDraftId("22222222-2222-4222-8222-222222222222"), true);
  const after = indexedDBRef.records.get("active:user-123");
  assert.equal(after.remoteDraftId, "22222222-2222-4222-8222-222222222222");
  assert.equal(after.media[0].source.blob, before.media[0].source.blob);
  assert.equal((await store.load()).remoteDraftId, "22222222-2222-4222-8222-222222222222");
  await store.setRemoteDraftId(null);
  assert.equal((await store.load()).remoteDraftId, null);
  await assert.rejects(store.setRemoteDraftId("not-a-uuid"), /Invalid remote draft identity/);
});
