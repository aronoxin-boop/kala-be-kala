import test from "node:test";
import assert from "node:assert/strict";
import { createSwapOfferController } from "../src/app/swap-offer-controller.js";
const target = "b2000000-0000-4000-8000-000000000001";
const mine = "a2000000-0000-4000-8000-000000000001";
const mine2 = "a2000000-0000-4000-8000-000000000002";
const offerId = "c2000000-0000-4000-8000-000000000001";
function setup({ rows = [{ id: mine, title: "موتور" }, { id: mine2, title: "لپ‌تاپ" }] } = {}) {
  const calls = [];
  const controller = createSwapOfferController({
    myListingsService: { async listActive() { calls.push(["list"]); return rows; } },
    offersService: { async submit(input) { calls.push(["submit", input]); return offerId; } },
  });
  return { controller, calls };
}
test("opens listing composer and loads only eligible own listings", async () => {
  const { controller, calls } = setup({ rows: [{ id: mine, title: "موتور" }, { id: target, title: "هدف" }] });
  assert.equal(await controller.open(target), true);
  assert.equal(controller.getState().status, "ready");
  assert.deepEqual(controller.getState().ownListings.map(x => x.id), [mine]);
  assert.deepEqual(calls, [["list"]]);
});
test("submits initial proposal with target listing fixed on recipient side", async () => {
  const { controller, calls } = setup();
  await controller.open(target);
  assert.equal(await controller.submit({ proposerListingIds: [mine, mine2], cash: { payerSide: "proposer", amountToman: 500 } }), true);
  assert.deepEqual(calls[1], ["submit", {
    targetListingId: target, proposerListingIds: [mine, mine2],
    recipientListingIds: [target], cash: { payerSide: "proposer", amountToman: 500 },
  }]);
  assert.equal(controller.getState().status, "success");
  assert.equal(controller.getState().submittedOfferId, offerId);
});
test("requires at least one selected owned listing and blocks forged IDs", async () => {
  const { controller, calls } = setup();
  await controller.open(target);
  assert.equal(await controller.submit({ proposerListingIds: [] }), false);
  assert.equal(await controller.submit({ proposerListingIds: [target] }), false);
  assert.equal(calls.filter(x => x[0] === "submit").length, 0);
});
test("prevents proposing against the authenticated user's own listing", async () => {
  const { controller, calls } = setup({ rows: [{ id: target, title: "آگهی خودم" }] });
  assert.equal(await controller.open(target), false);
  assert.equal(controller.getState().status, "ownTarget");
  assert.equal(calls.filter(call => call[0] === "submit").length, 0);
});
test("handles no own listings and authentication errors safely", async () => {
  const empty = setup({ rows: [{ id: "d2000000-0000-4000-8000-000000000001", title: "دیگری" }] });
  await empty.controller.open(target);
  assert.equal(empty.controller.getState().status, "empty");
  const auth = createSwapOfferController({
    myListingsService: { async listActive() { throw Object.assign(new Error("secret"), { code: "AUTH_REQUIRED" }); } },
    offersService: { async submit() { throw new Error("not called"); } },
  });
  await auth.open(target);
  assert.equal(auth.getState().status, "auth");
  assert.doesNotMatch(auth.getState().message, /secret/);
});
test("prevents duplicate submissions and ignores late result after disposal", async () => {
  let finish;
  const controller = createSwapOfferController({
    myListingsService: { async listActive() { return [{ id: mine, title: "موتور" }]; } },
    offersService: { submit() { return new Promise(resolve => { finish = resolve; }); } },
  });
  await controller.open(target);
  const pending = controller.submit({ proposerListingIds: [mine] });
  assert.equal(await controller.submit({ proposerListingIds: [mine] }), false);
  controller.dispose();
  finish(offerId);
  assert.equal(await pending, false);
});
