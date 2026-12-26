import test from "node:test";
import assert from "node:assert/strict";
import { createListingDraftService } from "../src/services/listing-drafts.js";

const valid = {
  title: "تعویض لپ‌تاپ با گوشی",
  category: "موبایل و دیجیتال",
  province: "خوزستان",
  city: "اهواز",
  offeredItem: "لپ‌تاپ سالم",
  wants: ["گوشی سامسونگ"],
  description: "لپ‌تاپ سالم و آماده معاوضه است.",
  cashDirection: "receive",
  cashAmount: 25000000,
  files: [],
};

function fakeClient({ user = { id: "user-1", is_anonymous: false }, rpcResult = { data: "draft-1", error: null } } = {}) {
  const calls = [];
  return {
    calls,
    client: {
      auth: { async getUser() { calls.push(["getUser"]); return { data: { user }, error: null }; } },
      async rpc(name, args) { calls.push(["rpc", name, args]); return rpcResult; },
      from() { throw new Error("Direct table writes are forbidden."); },
    },
  };
}

test("creates a draft through exactly one atomic RPC", async () => {
  const { client, calls } = fakeClient();
  const result = await createListingDraftService(client).createDraft({ ...valid, categoryAttributes: { device_type: "laptop" } });
  assert.equal(result, "draft-1");
  assert.equal(calls.length, 2);
  assert.equal(calls[1][1], "create_listing_draft");
  assert.equal(calls[1][2].p_cash_direction, "owner_receives");
  assert.equal(calls[1][2].p_cash_amount_minor, 250000000);
  assert.equal(calls[1][2].p_category_slug, "digital");
  assert.deepEqual(calls[1][2].p_category_attributes, { device_type: "laptop" });
  assert.equal(calls[1][2].p_category_attributes_version, 1);
  assert.equal("p_owner_id" in calls[1][2], false);
  assert.equal("p_status" in calls[1][2], false);
});

test("rejects invalid input before any database call", async () => {
  const { client, calls } = fakeClient();
  await assert.rejects(() => createListingDraftService(client).createDraft({ ...valid, title: "bad" }), /معتبر نیست/);
  assert.equal(calls.length, 0);
});

test("rejects anonymous Auth user before the listing draft RPC", async () => {
  const { client, calls } = fakeClient({ user: { id: "user-1", is_anonymous: true } });
  await assert.rejects(
    () => createListingDraftService(client).createDraft(valid),
    /حساب دائمی/,
  );
  assert.deepEqual(calls.map(([name]) => name), ["getUser"]);
});

test("requires a verified signed-in user before RPC", async () => {
  const { client, calls } = fakeClient({ user: null });
  await assert.rejects(() => createListingDraftService(client).createDraft(valid), /وارد حساب/);
  assert.deepEqual(calls.map(([name]) => name), ["getUser"]);
});

test("propagates database errors", async () => {
  const { client } = fakeClient({ rpcResult: { data: null, error: new Error("rpc denied") } });
  await assert.rejects(() => createListingDraftService(client).createDraft(valid), /rpc denied/);
});

test("rejects clients without Auth and RPC", () => {
  assert.throws(() => createListingDraftService({}), /authenticated Supabase client/);
});

test("maps the current preview form offered field to the RPC", async () => {
  const { client, calls } = fakeClient();
  const { offeredItem, ...rest } = valid;
  await createListingDraftService(client).createDraft({ ...rest, offered: offeredItem });
  assert.equal(calls[1][2].p_offered_item, offeredItem);
});


test("maps every supported Persian category to its stable database slug", async () => {
  const cases = [
    ["ملک و زمین", "real-estate"],
    ["خودرو", "vehicles"],
    ["موبایل و دیجیتال", "digital"],
    ["لوازم منزل", "home-appliances"],
    ["کشاورزی و صنعتی", "agriculture-industry"],
    ["مغازه و کسب‌وکار", "business"],
    ["سایر کالاها", "other"],
  ];

  for (const [category, slug] of cases) {
    const { client, calls } = fakeClient();
    await createListingDraftService(client).createDraft({
      ...valid,
      category,
      categoryAttributes: {},
      cashDirection: "none",
      cashAmount: null,
    });
    assert.equal(calls[1][2].p_category_slug, slug);
  }
});

test("rejects fractional and unsafe cash amounts before Auth or RPC", async () => {
  for (const cashAmount of [12.5, Number.MAX_SAFE_INTEGER, "12.75"]) {
    const { client, calls } = fakeClient();
    await assert.rejects(
      () => createListingDraftService(client).createDraft({ ...valid, cashAmount }),
      (error) => Boolean(error.validation?.cashAmount),
    );
    assert.equal(calls.length, 0);
  }
});


test("fails closed when media is selected but upload is not implemented", async () => {
  const { client, calls } = fakeClient();
  const file = { type: "image/jpeg", size: 1024, name: "photo.jpg" };
  await assert.rejects(
    () => createListingDraftService(client).createDraft({ ...valid, files: [file] }),
    /آپلود عکس و ویدئو هنوز فعال نشده/,
  );
  assert.deepEqual(calls, []);
});
