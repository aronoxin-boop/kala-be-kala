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

function eventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
    dispatch(type, event) { for (const listener of listeners.get(type) ?? []) listener(event); },
    count(type) { return listeners.get(type)?.size ?? 0; },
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

test("notifies same-tab subscribers when saved ads change", () => {
  const store = createSavedAdsStore(memoryStorage());
  const changes = [];
  const unsubscribe = store.subscribe((ids) => changes.push(ids));
  store.toggle("first");
  store.toggle("second");
  store.clear();
  assert.deepEqual(changes, [["first"], ["second", "first"], []]);
  unsubscribe();
});

test("synchronizes other tabs through the browser storage event", () => {
  const storage = memoryStorage();
  const events = eventTarget();
  const firstTab = createSavedAdsStore(storage, events);
  const secondTab = createSavedAdsStore(storage, events);
  const changes = [];
  const unsubscribe = secondTab.subscribe((ids) => changes.push(ids));
  firstTab.toggle("shared");
  events.dispatch("storage", { key: SAVED_ADS_STORAGE_KEY });
  assert.deepEqual(secondTab.list(), ["shared"]);
  assert.deepEqual(changes, [["shared"]]);
  events.dispatch("storage", { key: "unrelated-key" });
  assert.equal(changes.length, 1);
  unsubscribe();
  assert.equal(events.count("storage"), 0);
});

test("a storage clear event refreshes subscribers", () => {
  const storage = memoryStorage();
  const events = eventTarget();
  const store = createSavedAdsStore(storage, events);
  const changes = [];
  store.subscribe((ids) => changes.push(ids));
  storage.setItem(SAVED_ADS_STORAGE_KEY, JSON.stringify(["old"]));
  events.dispatch("storage", { key: null });
  assert.deepEqual(changes, [["old"]]);
});


test("does not notify subscribers when the saved identifier list is unchanged", () => {
  const store = createSavedAdsStore(memoryStorage());
  const changes = [];
  store.subscribe((ids) => changes.push(ids));
  store.toggle("same");
  store.retain(["same"]);
  assert.deepEqual(changes, [["same"]]);
});
