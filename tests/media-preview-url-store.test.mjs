import test from "node:test";
import assert from "node:assert/strict";
import { createMediaPreviewUrlStore } from "../src/features/media/media-preview-url-store.js";

function harness() {
  let sequence = 0;
  const created = [];
  const revoked = [];
  const store = createMediaPreviewUrlStore({
    createObjectURL(file) {
      const url = "blob:test-" + (++sequence);
      created.push({ file, url });
      return url;
    },
    revokeObjectURL(url) { revoked.push(url); },
  });
  return { store, created, revoked };
}

test("reuses the same object URL for an unchanged file across renders", () => {
  const h = harness();
  const file = {};
  assert.equal(h.store.get(1, file), "blob:test-1");
  assert.equal(h.store.get(1, file), "blob:test-1");
  assert.equal(h.created.length, 1);
  assert.deepEqual(h.revoked, []);
});

test("releases an old URL when a queue entry receives a replacement file", () => {
  const h = harness();
  const first = {}, second = {};
  h.store.get(7, first);
  assert.equal(h.store.get(7, second), "blob:test-2");
  assert.deepEqual(h.revoked, ["blob:test-1"]);
  assert.equal(h.store.size, 1);
});

test("releases only removed or changed entries during stale cleanup", () => {
  const h = harness();
  const kept = {}, changed = {}, replacement = {};
  h.store.get(1, kept);
  h.store.get(2, changed);
  h.store.get(3, {});
  h.store.releaseStale([
    { id: 1, preparedFile: kept },
    { id: 2, preparedFile: replacement },
  ]);
  assert.deepEqual(h.revoked, ["blob:test-2", "blob:test-3"]);
  assert.equal(h.store.size, 1);
});

test("releaseAll revokes every remaining URL and is safe to repeat", () => {
  const h = harness();
  h.store.get("a", {});
  h.store.get("b", {});
  h.store.releaseAll();
  h.store.releaseAll();
  assert.deepEqual(h.revoked, ["blob:test-1", "blob:test-2"]);
  assert.equal(h.store.size, 0);
});
