import test from "node:test";
import assert from "node:assert/strict";
import { createSwapOffersService } from "../src/services/swap-offers.js";
const target = "b2000000-0000-4000-8000-000000000001";
const mine = "a2000000-0000-4000-8000-000000000001";
const secondMine = "a2000000-0000-4000-8000-000000000002";
const offer = "c2000000-0000-4000-8000-000000000001";
const resultId = "d2000000-0000-4000-8000-000000000001";
function makeClient({ user = { id: mine, is_anonymous: false }, responses = {} } = {}) {
  const calls = [];
  return {
    calls,
    auth: { async getUser() { return { data: { user }, error: null }; } },
    async rpc(name, args) {
      calls.push({ name, args });
      return responses[name] ?? { data: name === "submit_swap_offer" ? resultId : "accepted", error: null };
    },
  };
}
test("submits a new offer with both parties' listings and IRR cash minor units", async () => {
  const client = makeClient();
  const id = await createSwapOffersService(client).submit({
    targetListingId: target, proposerListingIds: [mine, secondMine], recipientListingIds: [target],
    cash: { payerSide: "proposer", amountToman: 125000 },
    expiresAt: "2027-01-02T10:00:00+03:30",
  });
  assert.equal(id, resultId);
  assert.deepEqual(client.calls, [{
    name: "submit_swap_offer",
    args: {
      p_target_listing_id: target, p_offer_id: null,
      p_items: [
        { listing_id: mine, giver: "proposer" },
        { listing_id: secondMine, giver: "proposer" },
        { listing_id: target, giver: "recipient" },
      ],
      p_cash: { payer_side: "proposer", amount_minor: "1250000" },
      p_expires_at: "2027-01-02T06:30:00.000Z",
    },
  }]);
});
test("counteroffer preserves canonical party sides and offer ID", async () => {
  const client = makeClient();
  await createSwapOffersService(client).submit({
    offerId: offer, proposerListingIds: [mine], recipientListingIds: [target, secondMine],
  });
  assert.equal(client.calls[0].args.p_target_listing_id, null);
  assert.equal(client.calls[0].args.p_offer_id, offer);
  assert.deepEqual(client.calls[0].args.p_items.map(item => item.giver), ["proposer", "recipient", "recipient"]);
});
test("requires both sides and target listing in initial offer", async () => {
  const client = makeClient();
  const service = createSwapOffersService(client);
  await assert.rejects(service.submit({
    targetListingId: target, proposerListingIds: [mine], recipientListingIds: [secondMine],
  }), /آگهی مقصد/);
  await assert.rejects(service.submit({
    targetListingId: target, proposerListingIds: [], recipientListingIds: [target],
  }), /بین ۱ تا ۹/);
  assert.equal(client.calls.length, 0);
});
test("rejects duplicate, excessive and malformed listing IDs before RPC", async () => {
  const client = makeClient();
  const service = createSwapOffersService(client);
  await assert.rejects(service.submit({
    targetListingId: target, proposerListingIds: [mine, mine], recipientListingIds: [target],
  }), /بیش از یک بار/);
  const recipientIds = [target, ...Array.from({ length: 8 }, (_, i) =>
    (i + 1).toString(16).padStart(8, "0") + "-0000-4000-8000-000000000001")];
  await assert.rejects(service.submit({
    targetListingId: target, proposerListingIds: [mine, secondMine], recipientListingIds: recipientIds,
  }), /حداکثر/);
  await assert.rejects(service.submit({
    targetListingId: target, proposerListingIds: ["bad"], recipientListingIds: [target],
  }), TypeError);
  assert.equal(client.calls.length, 0);
});
test("validates cash direction and integer toman amount", async () => {
  const client = makeClient();
  const service = createSwapOffersService(client);
  const input = { targetListingId: target, proposerListingIds: [mine], recipientListingIds: [target] };
  await assert.rejects(service.submit({ ...input, cash: { payerSide: "both", amountToman: 100 } }), /جهت پرداخت/);
  await assert.rejects(service.submit({ ...input, cash: { payerSide: "proposer", amountToman: 10.5 } }), /مبلغ صحیح/);
  assert.equal(client.calls.length, 0);
});
test("anonymous users are rejected before submit RPC", async () => {
  const client = makeClient({ user: { id: mine, is_anonymous: true } });
  await assert.rejects(createSwapOffersService(client).submit({
    targetListingId: target, proposerListingIds: [mine], recipientListingIds: [target],
  }), error => error.code === "AUTH_REQUIRED");
  assert.equal(client.calls.length, 0);
});
test("offer lifecycle methods map to the documented RPCs", async () => {
  const client = makeClient();
  const service = createSwapOffersService(client);
  for (const [method, rpc] of [
    ["accept", "accept_swap_offer"], ["reject", "reject_swap_offer"],
    ["withdraw", "withdraw_swap_offer"], ["expire", "expire_swap_offer"],
    ["cancel", "cancel_swap_offer"], ["complete", "complete_swap_offer"],
    ["dispute", "dispute_swap_offer"],
  ]) await service[method](offer);
  assert.deepEqual(client.calls.map(call => call.name), [
    "accept_swap_offer", "reject_swap_offer", "withdraw_swap_offer",
    "expire_swap_offer", "cancel_swap_offer", "complete_swap_offer", "dispute_swap_offer",
  ]);
  assert.ok(client.calls.every(call => call.args.p_offer_id === offer));
});
test("rejects malformed offer IDs before RPC", async () => {
  const client = makeClient();
  await assert.rejects(createSwapOffersService(client).accept("bad"), TypeError);
  assert.equal(client.calls.length, 0);
});
