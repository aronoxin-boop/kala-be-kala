import { MAX_MEDIA_FILES, MAX_MEDIA_FILE_BYTES, MAX_MEDIA_TOTAL_BYTES } from "../media/validation.js";

const DATABASE_NAME = "kala-be-kala-local-drafts";
const DATABASE_VERSION = 1;
const STORE_NAME = "drafts";
const ACTIVE_DRAFT_KEY = "active";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function getLocalDraftStorageKey(scope = "device") {
  if (typeof scope !== "string" || !/^[a-zA-Z0-9._:-]{1,128}$/.test(scope)) {
    throw new TypeError("A valid local draft storage scope is required.");
  }
  return `${ACTIVE_DRAFT_KEY}:${scope}`;
}
export const LOCAL_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const LOCAL_DRAFT_MAX_TOTAL_BYTES = 240 * 1024 * 1024;

const ALLOWED_STATUSES = new Set([
  "queued", "processing", "ready", "converted", "video_ready",
  "conversion_required", "failed",
]);

function copyMetadata(file) {
  if (!file || typeof file.slice !== "function" || !Number.isSafeInteger(file.size)
    || file.size <= 0 || file.size > 50 * 1024 * 1024) {
    throw new TypeError("Invalid local draft media file.");
  }
  const name = String(file.name ?? "media").slice(0, 255);
  const type = String(file.type ?? "").slice(0, 128);
  const lastModified = Number.isSafeInteger(file.lastModified) && file.lastModified >= 0
    ? file.lastModified
    : 0;
  return Object.freeze({
    name,
    type,
    lastModified,
    size: file.size,
    blob: file.slice(0, file.size, type || "application/octet-stream"),
  });
}

function assertSourceMediaLimit(media) {
  if (media.length > MAX_MEDIA_FILES) {
    throw new RangeError("A local draft can contain at most eight media files.");
  }
  let totalBytes = 0;
  for (const item of media) {
    const size = item?.source?.size;
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_MEDIA_FILE_BYTES) {
      throw new TypeError("Invalid local draft source media file.");
    }
    totalBytes += size;
    if (!Number.isSafeInteger(totalBytes) || totalBytes > MAX_MEDIA_TOTAL_BYTES) {
      throw new RangeError("Local draft source media exceeds the listing media limit.");
    }
  }
}

function restoreFile(record, FileConstructor) {
  if (!record || typeof record.name !== "string" || record.name.length > 255
    || typeof record.type !== "string" || record.type.length > 128
    || !Number.isSafeInteger(record.lastModified) || record.lastModified < 0
    || !Number.isSafeInteger(record.size) || record.size <= 0
    || record.size > 50 * 1024 * 1024
    || !record.blob || !Number.isSafeInteger(record.blob.size)
    || record.blob.size !== record.size) {
    throw new TypeError("Invalid local draft media record.");
  }
  return new FileConstructor([record.blob], record.name, {
    type: record.type,
    lastModified: record.lastModified,
  });
}

export function createLocalDraftRecord(payload, now = Date.now()) {
  if (!payload || typeof payload !== "object" || !payload.fields || typeof payload.fields !== "object") {
    throw new TypeError("A local draft payload is required.");
  }
  const media = Array.from(payload.media ?? []);
  if (media.length > 8) throw new RangeError("A local draft can contain at most eight media files.");
  const mediaIds = new Set();
  const safeMedia = media.map((entry, index) => {
    if (!entry || !ALLOWED_STATUSES.has(entry.status)) {
      throw new TypeError("Invalid local draft media status.");
    }
    const id = Number.isSafeInteger(entry.id) && entry.id > 0 ? entry.id : index + 1;
    if (mediaIds.has(id)) throw new TypeError("Duplicate local draft media id.");
    mediaIds.add(id);
    return Object.freeze({
      id,
      status: entry.status,
      source: copyMetadata(entry.source),
      prepared: entry.preparedFile ? copyMetadata(entry.preparedFile) : null,
    });
  });
  assertSourceMediaLimit(safeMedia);
  const totalMediaBytes = safeMedia.reduce((total, item) =>
    total + item.source.size + (item.prepared?.size ?? 0), 0);
  if (totalMediaBytes > LOCAL_DRAFT_MAX_TOTAL_BYTES) {
    throw new RangeError("Local draft media exceeds the total storage limit.");
  }
  const fields = payload.fields;
  const rawAttributes = fields.categoryAttributes && typeof fields.categoryAttributes === "object" && !Array.isArray(fields.categoryAttributes)
    ? fields.categoryAttributes
    : {};
  const categoryAttributes = {};
  for (const [key, value] of Object.entries(rawAttributes).slice(0, 40)) {
    if (key.length <= 100 && ["string", "number", "boolean"].includes(typeof value)) {
      const normalized = String(value);
      categoryAttributes[key] = normalized.slice(0, 160);
    }
  }
  const wants = Array.from(fields.wants ?? [], value => String(value)).slice(0, 5).map(value => value.slice(0, 160));
  return Object.freeze({
    version: 1,
    remoteDraftId: payload.remoteDraftId == null ? null : (UUID.test(payload.remoteDraftId) ? payload.remoteDraftId.toLowerCase() : (() => { throw new TypeError("Invalid remote draft identity."); })()),
    savedAt: now,
    expiresAt: now + LOCAL_DRAFT_TTL_MS,
    fields: Object.freeze({
      title: String(fields.title ?? "").slice(0, 100),
      category: String(fields.category ?? "").slice(0, 80),
      province: String(fields.province ?? "").slice(0, 60),
      city: String(fields.city ?? "").slice(0, 60),
      offeredItem: String(fields.offeredItem ?? "").slice(0, 160),
      wants: Object.freeze(wants),
      description: String(fields.description ?? "").slice(0, 3000),
      categoryAttributes: Object.freeze({ ...categoryAttributes }),
      cashDirection: String(fields.cashDirection ?? "none"),
      cashAmount: fields.cashAmount == null ? null : String(fields.cashAmount),
    }),
    media: Object.freeze(safeMedia),
  });
}

function restoreDraftFields(fields) {
  const text = (value, maxLength) => typeof value === "string" ? value.slice(0, maxLength) : "";
  const wants = Array.isArray(fields.wants)
    ? fields.wants.slice(0, 5).filter(value => typeof value === "string").map(value => value.slice(0, 160))
    : [];
  const rawAttributes = fields.categoryAttributes && typeof fields.categoryAttributes === "object"
    && !Array.isArray(fields.categoryAttributes) ? fields.categoryAttributes : {};
  const categoryAttributes = {};
  for (const [key, value] of Object.entries(rawAttributes).slice(0, 40)) {
    if (key.length <= 100 && ["string", "number", "boolean"].includes(typeof value)) {
      const normalized = String(value);
      categoryAttributes[key] = normalized.slice(0, 160);
    }
  }
  return Object.freeze({
    title: text(fields.title, 100),
    category: text(fields.category, 80),
    province: text(fields.province, 60),
    city: text(fields.city, 60),
    offeredItem: text(fields.offeredItem, 160),
    wants: Object.freeze(wants),
    description: text(fields.description, 3000),
    categoryAttributes: Object.freeze(categoryAttributes),
    cashDirection: ["none", "pay", "receive"].includes(fields.cashDirection) ? fields.cashDirection : "none",
    cashAmount: fields.cashAmount == null ? null : text(fields.cashAmount, 40),
  });
}

export function restoreLocalDraftMediaQueue(media) {
  if (!Array.isArray(media) || media.length > 8) {
    throw new TypeError("Invalid local draft media queue.");
  }
  const ids = new Set();
  let totalMediaBytes = 0;
  assertSourceMediaLimit(media);
  return Object.freeze(media.map((item, index) => {
    if (!item || !ALLOWED_STATUSES.has(item.status) || !Number.isSafeInteger(item.id)
      || item.id <= 0 || ids.has(item.id)
      || !item.source || typeof item.source.slice !== "function"
      || !Number.isSafeInteger(item.source.size) || item.source.size <= 0
      || item.source.size > 50 * 1024 * 1024
      || (item.preparedFile && (typeof item.preparedFile.slice !== "function"
        || !Number.isSafeInteger(item.preparedFile.size) || item.preparedFile.size <= 0
        || item.preparedFile.size > 50 * 1024 * 1024))) {
      throw new TypeError("Invalid local draft media queue item.");
    }
    ids.add(item.id);
    totalMediaBytes += item.source.size + (item.preparedFile?.size ?? 0);
    if (totalMediaBytes > LOCAL_DRAFT_MAX_TOTAL_BYTES) {
      throw new RangeError("Local draft media exceeds the total storage limit.");
    }
    const preparedFile = item.preparedFile ?? null;
    let status = item.status;
    if (!preparedFile && ["processing", "ready", "converted", "video_ready"].includes(status)) {
      status = "failed";
    }
    return Object.freeze({
      id: item.id,
      source: item.source,
      status,
      preparedFile,
      cancelled: false,
      order: index,
    });
  }));
}

export function restoreLocalDraftRecord(record, options = {}) {
  const now = options.now ?? Date.now();
  const FileConstructor = options.FileConstructor ?? globalThis.File;
  if (!record || record.version !== 1 || (record.remoteDraftId != null && (typeof record.remoteDraftId !== "string" || !UUID.test(record.remoteDraftId))) || !Number.isFinite(record.savedAt)
    || !Number.isFinite(record.expiresAt) || record.expiresAt <= now
    || record.expiresAt > record.savedAt + LOCAL_DRAFT_TTL_MS
    || !FileConstructor || !record.fields || typeof record.fields !== "object"
    || !Array.isArray(record.media) || record.media.length > 8) return null;
  try {
    const ids = new Set();
    let totalMediaBytes = 0;
    assertSourceMediaLimit(record.media);
    const media = Array.from(record.media, entry => {
      if (!entry || !ALLOWED_STATUSES.has(entry.status)
        || !Number.isSafeInteger(entry.id) || entry.id <= 0 || ids.has(entry.id)) {
        throw new TypeError("Invalid local draft media entry.");
      }
      ids.add(entry.id);
      totalMediaBytes += (entry.source?.size ?? 0) + (entry.prepared?.size ?? 0);
      if (totalMediaBytes > LOCAL_DRAFT_MAX_TOTAL_BYTES) {
        throw new RangeError("Local draft media exceeds the total storage limit.");
      }
      return Object.freeze({
      id: entry.id,
      status: entry.status,
      source: restoreFile(entry.source, FileConstructor),
      preparedFile: entry.prepared ? restoreFile(entry.prepared, FileConstructor) : null,
      cancelled: false,
    });
    });
    return Object.freeze({
      savedAt: record.savedAt,
      remoteDraftId: record.remoteDraftId == null ? null : record.remoteDraftId.toLowerCase(),
      fields: restoreDraftFields(record.fields),
      media: Object.freeze(media),
    });
  } catch {
    return null;
  }
}

function openDatabase(indexedDBRef) {
  return new Promise((resolve, reject) => {
    const request = indexedDBRef.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("local_draft_database_open_failed"));
    request.onblocked = () => reject(new Error("local_draft_database_blocked"));
  });
}

async function transact(indexedDBRef, mode, operation) {
  const database = await openDatabase(indexedDBRef);
  return new Promise((resolve, reject) => {
    let result;
    let settled = false;
    const transaction = database.transaction(STORE_NAME, mode);
    const store = transaction.objectStore(STORE_NAME);
    try {
      result = operation(store);
    } catch (error) {
      database.close();
      reject(error);
      return;
    }
    transaction.oncomplete = () => {
      if (settled) return;
      settled = true;
      database.close();
      resolve(result && typeof result === "object" && "result" in result ? result.result : result);
    };
    transaction.onerror = () => {
      if (settled) return;
      settled = true;
      database.close();
      reject(transaction.error ?? new Error("local_draft_transaction_failed"));
    };
    transaction.onabort = () => {
      if (settled) return;
      settled = true;
      database.close();
      reject(transaction.error ?? new Error("local_draft_transaction_aborted"));
    };
  });
}

export function createLocalDraftStore(options = {}) {
  const indexedDBRef = options.indexedDBRef ?? globalThis.indexedDB;
  const now = options.now ?? Date.now;
  const FileConstructor = options.FileConstructor ?? globalThis.File;
  const getStorageKey = () => getLocalDraftStorageKey(
    typeof options.scope === "function" ? options.scope() : (options.scope ?? "device"),
  );
  if (!indexedDBRef || typeof indexedDBRef.open !== "function") {
    return Object.freeze({
      available: false,
      async save() { throw new Error("local_draft_storage_unavailable"); },
      async load() { return null; },
      async clear() { return false; },
    });
  }
  let writeQueue = Promise.resolve();
  const enqueueWrite = operation => {
    const result = writeQueue.then(operation, operation);
    writeQueue = result.catch(() => {});
    return result;
  };
  const clearKey = key => enqueueWrite(async () => {
    await transact(indexedDBRef, "readwrite", store => store.delete(key));
    return true;
  });
  const clear = async () => clearKey(getStorageKey());
  return Object.freeze({
    available: true,
    async save(payload) {
      const key = getStorageKey();
      const record = createLocalDraftRecord(payload, now());
      await enqueueWrite(() => transact(indexedDBRef, "readwrite", store => store.put(record, key)));
      return Object.freeze({ savedAt: record.savedAt, expiresAt: record.expiresAt });
    },
    async load() {
      const key = getStorageKey();
      return enqueueWrite(async () => {
        let record = await transact(indexedDBRef, "readonly", store => store.get(key));
        if (!record && key === getLocalDraftStorageKey("device")) {
          const migratedRecord = await transact(indexedDBRef, "readwrite", store => {
            const targetRequest = store.get(key);
            const legacyRequest = store.get(ACTIVE_DRAFT_KEY);
            const result = { result: null };
            let targetReady = false;
            let legacyReady = false;
            const migrateIfReady = () => {
              if (!targetReady || !legacyReady) return;
              if (targetRequest.result) {
                result.result = targetRequest.result;
                return;
              }
              if (!legacyRequest.result) return;
              result.result = legacyRequest.result;
              store.put(legacyRequest.result, key);
              store.delete(ACTIVE_DRAFT_KEY);
            };
            targetRequest.onsuccess = () => {
              targetReady = true;
              migrateIfReady();
            };
            legacyRequest.onsuccess = () => {
              legacyReady = true;
              migrateIfReady();
            };
            return result;
          });
          if (migratedRecord) record = migratedRecord;
          // Re-read the destination after migration commits. Another tab may
          // have saved or cleared the device draft while the legacy lookup ran.
          // The committed destination is authoritative over the earlier read.
          record = await transact(indexedDBRef, "readonly", store => store.get(key));
        }
        if (!record) return null;
        const restored = restoreLocalDraftRecord(record, { now: now(), FileConstructor });
        if (!restored) {
          await transact(indexedDBRef, "readwrite", store => store.delete(key));
          return null;
        }
        return restored;
      });
    },
    async setRemoteDraftId(remoteDraftId) {
      if (remoteDraftId !== null && (typeof remoteDraftId !== "string" || !UUID.test(remoteDraftId))) {
        throw new TypeError("Invalid remote draft identity.");
      }
      const key = getStorageKey();
      return enqueueWrite(() => transact(indexedDBRef, "readwrite", store => {
        const request = store.get(key);
        const result = { result: false, error: null };
        request.onsuccess = () => {
          const record = request.result;
          if (!record || record.version !== 1 || !Number.isFinite(record.expiresAt)) {
            result.error = new Error("local_draft_record_unavailable");
            return;
          }
          store.put({ ...record, remoteDraftId: remoteDraftId?.toLowerCase() ?? null }, key);
          result.result = true;
        };
        return result;
      }));
    },
    clear,
  });
}
