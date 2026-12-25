const STORAGE_KEY = "kala-be-kala:saved-listing-ids:v1";
const MAX_SAVED_IDS = 200;

function normalizeIds(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const ids = [];
  for (const item of value) {
    if (typeof item !== "string" && typeof item !== "number") continue;
    const id = String(item).trim();
    if (!id || id.length > 80 || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= MAX_SAVED_IDS) break;
  }
  return ids;
}

/** Stores only listing identifiers; no phone, profile, or listing content is copied. */
function getDefaultStorage() {
  try { return globalThis.localStorage; } catch { return null; }
}

function getDefaultEventTarget() {
  try { return globalThis.window; } catch { return null; }
}

export function createSavedAdsStore(
  storage = getDefaultStorage(),
  eventTarget = getDefaultEventTarget(),
) {
  let memoryIds = [];
  const listeners = new Set();

  const read = () => {
    if (!storage) return memoryIds.slice();
    try {
      const parsed = JSON.parse(storage.getItem(STORAGE_KEY) || "[]");
      memoryIds = normalizeIds(parsed);
      return memoryIds.slice();
    } catch {
      return memoryIds.slice();
    }
  };

  const notify = () => {
    const ids = read();
    for (const listener of listeners) {
      try { listener(ids.slice()); } catch { /* one subscriber must not break others */ }
    }
  };

  const onStorage = (event) => {
    if (event?.key !== STORAGE_KEY && event?.key !== null) return;
    notify();
  };

  const write = (ids) => {
    const nextIds = normalizeIds(ids);
    const changed = nextIds.length !== memoryIds.length || nextIds.some((id, index) => id !== memoryIds[index]);
    memoryIds = nextIds;
    try { storage?.setItem(STORAGE_KEY, JSON.stringify(memoryIds)); } catch { /* private browsing/quota: keep session copy */ }
    if (changed) notify();
    return memoryIds.slice();
  };

  return Object.freeze({
    list: read,
    has(id) { return read().includes(String(id)); },
    toggle(id) {
      const key = String(id ?? "").trim();
      if (!key || key.length > 80) return read();
      const ids = read();
      return write(ids.includes(key) ? ids.filter((item) => item !== key) : [key, ...ids]);
    },
    retain(ids) { return write(ids); },
    clear() { return write([]); },
    subscribe(listener) {
      if (typeof listener !== "function") throw new TypeError("A saved ads listener is required.");
      listeners.add(listener);
      if (listeners.size === 1) eventTarget?.addEventListener?.("storage", onStorage);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) eventTarget?.removeEventListener?.("storage", onStorage);
      };
    },
  });
}

export { STORAGE_KEY as SAVED_ADS_STORAGE_KEY };
