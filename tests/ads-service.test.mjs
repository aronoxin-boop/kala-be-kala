import test from "node:test";
import assert from "node:assert/strict";
import { createAdsService } from "../src/services/ads.js";

function createClient(response) {
  const calls = [];
  const query = {
    select(value) { calls.push(["select", value]); return this; },
    eq(...args) { calls.push(["eq", ...args]); return this; },
    in(...args) { calls.push(["in", ...args]); return Promise.resolve(response); },
    order(...args) { calls.push(["order", ...args]); return this; },
    range(from, to) { calls.push(["range", from, to]); return Promise.resolve(response); },
  };
  return { client: { from(table) { calls.push(["from", table]); return query; } }, calls };
}

test("lists only active ads with a bounded page size and offset", async () => {
  const rows = [{ id: 1, title: "نمونه" }];
  const { client, calls } = createClient({ data: rows, error: null });
  const result = await createAdsService(client).listActive({ limit: 500, offset: 120 });
  assert.deepEqual(result, rows);
  assert.deepEqual(calls.find(([name]) => name === "from"), ["from", "ads"]);
  assert.deepEqual(calls.find(([name]) => name === "eq"), ["eq", "status", "active"]);
  assert.deepEqual(calls.filter(([name]) => name === "order"), [
    ["order", "created_at", { ascending: false }],
    ["order", "id", { ascending: false }],
  ]);
  assert.deepEqual(calls.find(([name]) => name === "range"), ["range", 120, 219]);
});

test("propagates database errors", async () => {
  const failure = new Error("database unavailable");
  const { client } = createClient({ data: null, error: failure });
  await assert.rejects(() => createAdsService(client).listActive(), failure);
});

test("rejects an absent client", () => {
  assert.throws(() => createAdsService(null), /Supabase client/);
});

test("fetches only active saved ads for a bounded set of identifiers", async () => {
  const rows = [{ id: 1, title: "ذخیره‌شده" }];
  const { client, calls } = createClient({ data: rows, error: null });
  const result = await createAdsService(client).listByIds(["1", 2, "1", "", null]);
  assert.deepEqual(result, rows);
  assert.deepEqual(calls.find(([name]) => name === "eq"), ["eq", "status", "active"]);
  assert.deepEqual(calls.find(([name]) => name === "in"), ["in", "id", ["1", "2"]]);
});

test("does not query the database for an empty saved list", async () => {
  const { client, calls } = createClient({ data: [], error: null });
  assert.deepEqual(await createAdsService(client).listByIds([]), []);
  assert.deepEqual(calls, []);
});
