/**
 * Durable, account-scoped journal for resumable listing-media uploads.
 *
 * The local draft store remains the source of File/Blob bytes. This journal
 * stores only the minimum server workflow metadata and a stable client request
 * UUID so the server can make reservation retries idempotent.
 */
const DATABASE_NAME = "kala-be-kala-media-recovery";
const DATABASE_VERSION = 1;
const STORE_NAME = "uploads";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "video/mp4", "video/webm"]);
const EXTENSIONS = Object.freeze({
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "video/mp4": "mp4", "video/webm": "webm",
});
export const LISTING_MEDIA_RECOVERY_TTL_MS = 24 * 60 * 60 * 1000;

function validScope(value) {
  return typeof value === "string" && UUID.test(value);
}
function validInput(value) {
  return value && validScope(value.ownerId) && validScope(value.listingId) &&
    Number.isSafeInteger(value.localMediaId) && value.localMediaId > 0 &&
    Number.isInteger(value.sortOrder) && value.sortOrder >= 0 && value.sortOrder <= 7 &&
    MIME_TYPES.has(value.mimeType) && Number.isSafeInteger(value.byteSize) &&
    value.byteSize > 0 && value.byteSize <= 50 * 1024 * 1024;
}
function recordKey(ownerId, listingId, localMediaId) {
  return `${ownerId.toLowerCase()}:${listingId.toLowerCase()}:${localMediaId}`;
}
function validateRecord(record, now) {
  if (!record || record.version !== 1 || !validInput(record) ||
      !UUID.test(record.clientRequestId) ||
      !["prepared", "reserved", "uploaded", "finalized"].includes(record.status) ||
      !Number.isFinite(record.updatedAt) || !Number.isFinite(record.expiresAt) ||
      record.expiresAt <= now || record.expiresAt > record.updatedAt + LISTING_MEDIA_RECOVERY_TTL_MS) return false;
  if (record.status === "prepared") {
    return record.reservationId == null && record.storagePath == null && record.mediaId == null;
  }
  const expectedPrefix = `${record.ownerId}/${record.listingId}/`;
  const path = record.storagePath;
  const suffix = `.${EXTENSIONS[record.mimeType]}`;
  if (!UUID.test(record.reservationId) || typeof path !== "string" ||
      !path.startsWith(expectedPrefix) || !path.endsWith(suffix) ||
      !UUID.test(path.slice(expectedPrefix.length, -suffix.length))) return false;
  if (record.status === "finalized") return UUID.test(record.mediaId);
  return record.mediaId == null;
}
function openDatabase(indexedDBRef) {
  return new Promise((resolve, reject) => {
    const request = indexedDBRef.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("media_recovery_database_open_failed"));
    request.onblocked = () => reject(new Error("media_recovery_database_blocked"));
  });
}
async function transact(indexedDBRef, mode, operation) {
  const database = await openDatabase(indexedDBRef);
  return new Promise((resolve, reject) => {
    let result;
    let settled = false;
    const transaction = database.transaction(STORE_NAME, mode);
    try { result = operation(transaction.objectStore(STORE_NAME)); }
    catch (error) { database.close(); reject(error); return; }
    transaction.oncomplete = () => {
      if (settled) return;
      settled = true;
      database.close();
      if (result?.error) reject(result.error);
      else resolve(result && typeof result === "object" && "result" in result ? result.result : result);
    };
    transaction.onerror = () => {
      if (settled) return;
      settled = true;
      database.close();
      reject(transaction.error ?? new Error("media_recovery_transaction_failed"));
    };
    transaction.onabort = () => {
      if (settled) return;
      settled = true;
      database.close();
      reject(transaction.error ?? new Error("media_recovery_transaction_aborted"));
    };
  });
}
function cloneSafe(record) {
  return Object.freeze({ ...record });
}

export function createListingMediaRecoveryStore(options = {}) {
  const indexedDBRef = options.indexedDBRef ?? globalThis.indexedDB;
  const now = options.now ?? Date.now;
  const createId = options.createId ?? (() => globalThis.crypto.randomUUID());
  const getOwnerId = () => typeof options.ownerId === "function" ? options.ownerId() : options.ownerId;
  if (!indexedDBRef || typeof indexedDBRef.open !== "function") {
    return Object.freeze({
      available: false,
      async ensure() { throw new Error("media_recovery_storage_unavailable"); },
      async get() { return null; },
      async list() { return []; },
      async update() { throw new Error("media_recovery_storage_unavailable"); },
      async remove() { return false; },
    });
  }
  let queue = Promise.resolve();
  const enqueue = operation => {
    const result = queue.then(operation, operation);
    queue = result.catch(() => {});
    return result;
  };
  const keyFor = (listingId, localMediaId) => {
    const ownerId = getOwnerId();
    if (!validScope(ownerId) || !validScope(listingId) ||
        !Number.isSafeInteger(localMediaId) || localMediaId < 1) {
      throw new TypeError("A valid owner, listing and local media identity are required.");
    }
    return recordKey(ownerId, listingId, localMediaId);
  };

  return Object.freeze({
    available: true,
    async ensure(input) {
      const ownerId = getOwnerId();
      if (!validInput({ ...input, ownerId })) throw new TypeError("Invalid media recovery identity or metadata.");
      const key = keyFor(input.listingId, input.localMediaId);
      return enqueue(async () => transact(indexedDBRef, "readwrite", store => {
        const request = store.get(key);
        const result = { result: null, error: null };
        request.onsuccess = () => {
          try {
          const existing = request.result;
          if (existing && validateRecord(existing, now())) {
            if (existing.mimeType !== input.mimeType || existing.byteSize !== input.byteSize ||
                existing.sortOrder !== input.sortOrder) {
              result.error = new Error("media_recovery_identity_conflict");
              return;
            }
            result.result = cloneSafe(existing);
            return;
          }
          const timestamp = now();
          const record = {
            version: 1, ownerId: ownerId.toLowerCase(), listingId: input.listingId.toLowerCase(),
            localMediaId: input.localMediaId, sortOrder: input.sortOrder,
            mimeType: input.mimeType, byteSize: input.byteSize,
            clientRequestId: createId(), status: "prepared",
            reservationId: null, storagePath: null, mediaId: null,
            updatedAt: timestamp, expiresAt: timestamp + LISTING_MEDIA_RECOVERY_TTL_MS,
          };
          store.put(record, key);
          result.result = cloneSafe(record);
          } catch (error) { result.error = error; }
        };
        return result;
      }));
    },
    async get({ listingId, localMediaId }) {
      const key = keyFor(listingId, localMediaId);
      return enqueue(async () => {
        const record = await transact(indexedDBRef, "readonly", store => store.get(key));
        if (!record) return null;
        if (!validateRecord(record, now())) {
          await transact(indexedDBRef, "readwrite", store => store.delete(key));
          return null;
        }
        return cloneSafe(record);
      });
    },
    async list({ listingId }) {
      const ownerId = getOwnerId();
      if (!validScope(ownerId) || !validScope(listingId)) throw new TypeError("A valid owner and listing are required.");
      return enqueue(async () => {
        const records = await transact(indexedDBRef, "readonly", store => store.getAll());
        const matches = [];
        for (const record of Array.isArray(records) ? records : []) {
          if (record?.ownerId?.toLowerCase() !== ownerId.toLowerCase() ||
              record?.listingId?.toLowerCase() !== listingId.toLowerCase()) continue;
          if (validateRecord(record, now())) matches.push(cloneSafe(record));
        }
        return Object.freeze(matches.sort((a, b) => a.sortOrder - b.sortOrder));
      });
    },
    async update({ listingId, localMediaId, patch }) {
      const key = keyFor(listingId, localMediaId);
      if (!patch || typeof patch !== "object" || Array.isArray(patch) ||
          Object.keys(patch).some(field => !["status", "reservationId", "storagePath", "mediaId"].includes(field))) {
        throw new TypeError("Invalid media recovery update.");
      }
      return enqueue(async () => transact(indexedDBRef, "readwrite", store => {
        const request = store.get(key);
        const result = { result: null, error: null };
        request.onsuccess = () => {
          try {
            const current = request.result;
            if (!validateRecord(current, now())) {
              result.error = new Error("media_recovery_record_unavailable");
              return;
            }
            const timestamp = now();
            const next = { ...current, ...patch, updatedAt: timestamp,
              expiresAt: timestamp + LISTING_MEDIA_RECOVERY_TTL_MS };
            const transitions = {
              prepared: ["prepared", "reserved"],
              reserved: ["reserved", "uploaded"],
              uploaded: ["uploaded", "finalized"],
              finalized: ["finalized"],
            };
            if (!transitions[current.status]?.includes(next.status) ||
                !validateRecord(next, timestamp)) {
              result.error = new TypeError("Invalid media recovery state transition.");
              return;
            }
            store.put(next, key);
            result.result = cloneSafe(next);
          } catch (error) { result.error = error; }
        };
        return result;
      }));
    },
    async remove({ listingId, localMediaId }) {
      const key = keyFor(listingId, localMediaId);
      return enqueue(async () => {
        await transact(indexedDBRef, "readwrite", store => store.delete(key));
        return true;
      });
    },
  });
}
