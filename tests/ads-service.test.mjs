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

const listing = {
  id: "22222222-2222-4222-8222-222222222222",
  title: "معاوضه خودرو با زمین",
  description: "شرح آگهی",
  province_name: "خوزستان",
  city_name: "اهواز",
  offered_item: "خودروی سواری",
  created_at: "2026-12-27T09:00:00Z",
  category: { slug: "vehicles", name_fa: "خودرو" },
  listing_wants: [
    { description: "زمین کشاورزی", priority: 1, created_at: "2026-12-27T09:02:00Z" },
    { description: "واحد مسکونی", priority: 5, created_at: "2026-12-27T09:01:00Z" },
  ],
  listing_cash_terms: {
    direction: "owner_pays",
    amount_minor: "25000000",
    currency_code: "IRR",
  },
};

test("lists active canonical listings with a bounded page and nested public relations", async () => {
  const { client, calls } = createClient({ data: [listing], error: null });
  const result = await createAdsService(client).listActive({ limit: 500, offset: 120 });

  assert.deepEqual(result, [{
    id: listing.id,
    title: listing.title,
    description: listing.description,
    category: "خودرو",
    category_slug: "vehicles",
    city: "اهواز",
    province: "خوزستان",
    offered_item: "خودروی سواری",
    wanted_items: "واحد مسکونی، زمین کشاورزی",
    cash_direction: "owner_pays",
    cash_amount_toman: 2_500_000,
    created_at: listing.created_at,
  }]);
  assert.deepEqual(calls.find(([name]) => name === "from"), ["from", "listings"]);
  assert.deepEqual(calls.find(([name]) => name === "eq"), ["eq", "status", "active"]);
  const selected = calls.find(([name]) => name === "select")[1];
  assert.match(selected, /category:categories!inner\(slug,name_fa\)/);
  assert.match(selected, /listing_wants\(description,priority,created_at\)/);
  assert.match(selected, /listing_cash_terms\(direction,amount_minor,currency_code\)/);
  assert.deepEqual(calls.filter(([name]) => name === "order"), [
    ["order", "published_at", { ascending: false }],
    ["order", "id", { ascending: false }],
  ]);
  assert.deepEqual(calls.find(([name]) => name === "range"), ["range", 120, 219]);
});

test("maps owner-receives cash direction without losing the IRR-to-toman unit conversion", async () => {
  const row = {
    ...listing,
    listing_cash_terms: [{ direction: "owner_receives", amount_minor: 1250000, currency_code: "IRR" }],
  };
  const { client } = createClient({ data: [row], error: null });
  const [result] = await createAdsService(client).listActive();
  assert.equal(result.cash_direction, "owner_receives");
  assert.equal(result.cash_amount_toman, 125000);
});

test("fetches only active saved listings for a bounded set of identifiers", async () => {
  const { client, calls } = createClient({ data: [listing], error: null });
  const result = await createAdsService(client).listByIds([listing.id, "bad", listing.id, "", null]);
  assert.equal(result[0].id, listing.id);
  assert.deepEqual(calls.find(([name]) => name === "from"), ["from", "listings"]);
  assert.deepEqual(calls.find(([name]) => name === "eq"), ["eq", "status", "active"]);
  assert.deepEqual(calls.find(([name]) => name === "in"), ["in", "id", [listing.id, "bad"]]);
});

test("propagates database errors", async () => {
  const failure = new Error("database unavailable");
  const { client } = createClient({ data: null, error: failure });
  await assert.rejects(() => createAdsService(client).listActive(), failure);
});

test("rejects an absent client", () => {
  assert.throws(() => createAdsService(null), /Supabase client/);
});

test("does not query the database for an empty saved list", async () => {
  const { client, calls } = createClient({ data: [], error: null });
  assert.deepEqual(await createAdsService(client).listByIds([]), []);
  assert.deepEqual(calls, []);
});
