/**
 * Keeps object URLs stable across UI re-renders and revokes them when their
 * source file is removed or replaced.
 */
export function createMediaPreviewUrlStore({
  createObjectURL = URL.createObjectURL.bind(URL),
  revokeObjectURL = URL.revokeObjectURL.bind(URL),
} = {}) {
  const records = new Map();

  function release(id) {
    const key = String(id);
    const record = records.get(key);
    if (!record) return false;
    revokeObjectURL(record.url);
    records.delete(key);
    return true;
  }

  return Object.freeze({
    get(id, file) {
      const key = String(id);
      const current = records.get(key);
      if (current?.file === file) return current.url;
      if (current) release(key);
      const url = createObjectURL(file);
      records.set(key, { file, url });
      return url;
    },
    release,
    releaseStale(entries) {
      const live = new Map(Array.from(entries ?? [], entry => [String(entry.id), entry.preparedFile]));
      for (const [key, record] of records) {
        if (!live.has(key) || live.get(key) !== record.file) release(key);
      }
    },
    releaseAll() {
      for (const key of [...records.keys()]) release(key);
    },
    get size() {
      return records.size;
    },
  });
}
