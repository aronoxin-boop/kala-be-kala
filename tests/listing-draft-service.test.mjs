import test from "node:test";
import assert from "node:assert/strict";
import { createListingDraftService } from "../src/services/listing-drafts.js";

const draft = {
  title: "معاوضه خودرو با زمین",
  category: "ملک و زمین",
  province: "خوزستان",
  city: "اهواز",
  offeredItem: "خودروی سواری",
  wants: ["زمین کشاورزی", "واحد مسکونی"],
  description: "توضیحات",
  cashDirection: "pay",
  cashAmount: 125000,
};

function makeClient({ user = { id: "user-1", is_anonymous: false }, authError = null, rpcError = null } = {}) {
  const calls = { auth: 0, rpc: [] };
  return {
    calls,
    client: {
      auth: {
        async getUser() {
          calls.auth += 1;
          return { data: { user }, error: authError };
        },
      },
      async rpc(name, args) {
        calls.rpc.push({ name, args });
        return rpcError
          ? { data: null, error: rpcError }
          : { data: { id: "draft-1", status: "draft" }, error: null };
      },
    },
  };
}

test("creates a draft through exactly one atomic RPC for the verified user", async () => {
  const { client, calls } = makeClient();
  const result = await createListingDraftService(client).createDraft(draft);

  assert.deepEqual(result, { id: "draft-1", status: "draft" });
  assert.equal(calls.auth, 1);
  assert.equal(calls.rpc.length, 1);
  assert.equal(calls.rpc[0].name, "create_listing_draft");
  assert.equal(calls.rpc[0].args.p_category_slug, "real-estate");
  assert.equal(calls.rpc[0].args.p_cash_direction, "owner_pays");
  assert.equal(calls.rpc[0].args.p_cash_amount_minor, 1_250_000);
  assert.deepEqual(calls.rpc[0].args.p_category_attributes, {});
  assert.deepEqual(calls.rpc[0].args.p_wants, draft.wants);
  assert.equal("owner_id" in calls.rpc[0].args, false);
  assert.equal("status" in calls.rpc[0].args, false);
});

test("does not call the RPC when the user is anonymous", async () => {
  const { client, calls } = makeClient({ user: null });
  await assert.rejects(
    createListingDraftService(client).createDraft(draft),
    /وارد حساب دائمی شو/,
  );
  assert.equal(calls.auth, 1);
  assert.equal(calls.rpc.length, 0);
});

test("does not call the RPC when local validation fails", async () => {
  const { client, calls } = makeClient();
  await assert.rejects(
    createListingDraftService(client).createDraft({ ...draft, wants: [] }),
    (error) => Boolean(error.validation?.wants),
  );
  assert.equal(calls.auth, 0);
  assert.equal(calls.rpc.length, 0);
});

test("maps receive and no-cash directions without inventing an amount", async () => {
  const receive = makeClient();
  await createListingDraftService(receive.client).createDraft({
    ...draft, cashDirection: "receive", cashAmount: 50,
  });
  assert.equal(receive.calls.rpc[0].args.p_cash_direction, "owner_receives");
  assert.equal(receive.calls.rpc[0].args.p_cash_amount_minor, 500);

  const none = makeClient();
  await createListingDraftService(none.client).createDraft({
    ...draft, cashDirection: "none", cashAmount: null,
  });
  assert.equal(none.calls.rpc[0].args.p_cash_direction, "none");
  assert.equal(none.calls.rpc[0].args.p_cash_amount_minor, null);
});

test("propagates Auth and database errors without attempting unsafe fallback writes", async () => {
  const authFailure = new Error("auth unavailable");
  const authClient = makeClient({ authError: authFailure });
  await assert.rejects(
    createListingDraftService(authClient.client).createDraft(draft),
    (error) => error === authFailure,
  );
  assert.equal(authClient.calls.rpc.length, 0);

  const rpcFailure = new Error("database rejected draft");
  const rpcClient = makeClient({ rpcError: rpcFailure });
  await assert.rejects(
    createListingDraftService(rpcClient.client).createDraft(draft),
    (error) => error === rpcFailure,
  );
  assert.equal(rpcClient.calls.rpc.length, 1);
});

test("rejects an incomplete Supabase client at construction", () => {
  assert.throws(() => createListingDraftService({}), /Supabase client/);
});

test("fails closed when media files are supplied outside the coordinated upload workflow", async () => {
  const { client, calls } = makeClient();
  const file = { name: "image.jpg", type: "image/jpeg", size: 5 };
  await assert.rejects(
    createListingDraftService(client).createDraft({
      ...draft,
      files: [file],
    }),
    /آپلود عکس و ویدئو هنوز فعال نشده است/,
  );
  assert.equal(calls.auth, 0);
  assert.equal(calls.rpc.length, 0);
});

test("sends validated category-specific attributes through the atomic RPC", async () => {
  const { client, calls } = makeClient();
  await createListingDraftService(client).createDraft({
    ...draft,
    category: "خودرو",
    categoryAttributes: { make: "پژو", year: 1398 },
  });
  assert.equal(calls.rpc.length, 1);
  assert.deepEqual(calls.rpc[0].args.p_category_attributes, { make: "پژو", year: 1398 });
});
