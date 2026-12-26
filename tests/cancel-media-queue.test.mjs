import test from "node:test";
import assert from "node:assert/strict";
import { cancelMediaQueueEntries } from "../src/features/media/cancel-media-queue.js";

test("cancels every queued entry and returns an empty queue", () => {
  const first = { id: 1, cancelled: false };
  const second = { id: 2, cancelled: false };
  const nextQueue = cancelMediaQueueEntries([first, second]);
  assert.deepEqual(nextQueue, []);
  assert.equal(first.cancelled, true);
  assert.equal(second.cancelled, true);
});

test("an empty queue remains empty", () => {
  assert.deepEqual(cancelMediaQueueEntries([]), []);
});

test("rejects a non-array queue", () => {
  assert.throws(() => cancelMediaQueueEntries(null), TypeError);
});
