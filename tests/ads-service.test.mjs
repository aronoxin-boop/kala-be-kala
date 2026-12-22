import test from "node:test";
import assert from "node:assert/strict";
import { createAdsService } from "../src/services/ads.js";

function createClient(response) {
  const calls = [];
  const query = {
    select(value) { calls.push(["select", value]); return this; },
    eq(...args) { calls.push(["eq", ...args]); return this; },
    order(...args) { calls.push(["order", ...args]); return this; },
    limit(value) { calls.push(["limit", value]); return Promise.resolve(response); },
  };
  return { client: { from(table) { calls.push(["from", table]); return query; } }, calls };
}

test("lists only active ads with a bounded page size", async () => {
  const rows = [{ id: 1, title: "نمونه" }];
  const { client, calls } = createClient({ data: rows, error: null });
  const result = await createAdsService(client).listActive({ limit: 500 });
  assert.deepEqual(result, rows);
  assert.deepEqual(calls.find(([name]) => name === "from"), ["from", "ads"]);
  assert.deepEqual(calls.find(([name]) => name === "eq"), ["eq", "status", "active"]);
  assert.deepEqual(calls.find(([name]) => name === "limit"), ["limit", 100]);
});

test("propagates database errors", async () => {
  const failure = new Error("database unavailable");
  const { client } = createClient({ data: null, error: failure });
  await assert.rejects(() => createAdsService(client).listActive(), failure);
});

test("rejects an absent client", () => {
  assert.throws(() => createAdsService(null), /Supabase client/);
});
