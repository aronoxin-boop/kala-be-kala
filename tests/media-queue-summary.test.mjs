import test from "node:test";
import assert from "node:assert/strict";
import { formatMediaQueueSummary, summarizeMediaQueue } from "../src/features/media/media-queue-summary.js";

test("summarizes queue states and source byte sizes without changing entries", () => {
  const entries = [
    { status: "ready", source: { size: 1024 } },
    { status: "converted", source: { size: 2048 } },
    { status: "video_ready", source: { size: 4096 } },
    { status: "processing", source: { size: 512 } },
    { status: "queued", source: { size: 256 } },
    { status: "conversion_required", source: { size: 128 } },
    { status: "failed", source: { size: 64 } },
  ];
  const result = summarizeMediaQueue(entries);
  assert.deepEqual(result, {
    total: 7,
    ready: 3,
    processing: 1,
    queued: 1,
    failed: 1,
    conversionRequired: 1,
    totalBytes: 8128,
  });
  assert.equal(entries.length, 7);
});

test("handles an empty queue and invalid source sizes safely", () => {
  assert.deepEqual(summarizeMediaQueue([]), {
    total: 0, ready: 0, processing: 0, queued: 0,
    failed: 0, conversionRequired: 0, totalBytes: 0,
  });
  assert.equal(summarizeMediaQueue([{ status: "ready", source: { size: -4 } }]).totalBytes, 0);
});

test("formats a concise Persian queue summary", () => {
  const summary = summarizeMediaQueue([
    { status: "ready", source: { size: 1024 * 1024 * 2 } },
    { status: "failed", source: { size: 1024 * 512 } },
  ]);
  const text = formatMediaQueueSummary(summary);
  assert.match(text, /آماده/);
  assert.match(text, /ناموفق/);
  assert.match(text, /حجم کل/);
  assert.match(text, /مگابایت/);
});
