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

export function createSavedAdsStore(storage = getDefaultStorage()) {
  let memoryIds = [];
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
  const write = (ids) => {
    memoryIds = normalizeIds(ids);
    try { storage?.setItem(STORAGE_KEY, JSON.stringify(memoryIds)); } catch { /* private browsing/quota: keep session copy */ }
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
  });
}

export { STORAGE_KEY as SAVED_ADS_STORAGE_KEY };
