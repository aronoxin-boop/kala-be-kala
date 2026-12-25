import test from "node:test";
import assert from "node:assert/strict";
import { createSavedAdsStore, SAVED_ADS_STORAGE_KEY } from "../src/services/saved-ads.js";

function memoryStorage(initial = null) {
  const values = new Map(initial === null ? [] : [[SAVED_ADS_STORAGE_KEY, initial]]);
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, value); },
  };
}

test("saves and removes listing identifiers persistently", () => {
  const storage = memoryStorage();
  const store = createSavedAdsStore(storage);
  assert.deepEqual(store.toggle("42"), ["42"]);
  assert.equal(store.has(42), true);
  assert.deepEqual(createSavedAdsStore(storage).list(), ["42"]);
  assert.deepEqual(store.toggle(42), []);
});

test("normalizes duplicates and rejects malformed saved values", () => {
  const storage = memoryStorage(JSON.stringify(["a", "a", "", null, 9, {}, "b"]));
  assert.deepEqual(createSavedAdsStore(storage).list(), ["a", "9", "b"]);
});

test("works for the current session when storage is unavailable or throws", () => {
  const store = createSavedAdsStore(null);
  assert.deepEqual(store.toggle("local-1"), ["local-1"]);
  const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  const fallback = createSavedAdsStore(blocked);
  assert.deepEqual(fallback.toggle("local-2"), ["local-2"]);
  assert.deepEqual(fallback.list(), ["local-2"]);
});

test("caps the number of saved identifiers", () => {
  const store = createSavedAdsStore(memoryStorage());
  for (let i = 0; i < 210; i += 1) store.toggle(String(i));
  assert.equal(store.list().length, 200);
});

test("retains only identifiers that still refer to active ads", () => {
  const store = createSavedAdsStore(memoryStorage());
  store.toggle("active");
  store.toggle("expired");
  assert.deepEqual(store.retain(["active"]), ["active"]);
});
