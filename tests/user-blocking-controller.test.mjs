import test from "node:test";
import assert from "node:assert/strict";
import { createUserBlockingController } from "../src/app/user-blocking.js";
const listingId = "b2000000-0000-4000-8000-000000000001";
const userId = "a2000000-0000-4000-8000-000000000001";
function setup() {
  const calls = [];
  let rows = [];
  const service = {
    async blockListingOwner(id) { calls.push(["block", id]); rows = [{ userId, blockedAt: null }]; },
    async listBlockedUsers() { calls.push(["list"]); return rows; },
    async unblockUser(id) { calls.push(["unblock", id]); rows = []; },
  };
  const states = [];
  const controller = createUserBlockingController({ service, onState: state => states.push(state.status) });
  return { controller, calls, states };
}
test("block listing then refreshes private blocked-user list", async () => {
  const { controller, calls, states } = setup();
  assert.equal(await controller.blockListing(listingId), true);
  assert.deepEqual(calls, [["block", listingId], ["list"]]);
  assert.equal(controller.getState().blockedUsers[0].userId, userId);
  assert.deepEqual(states, ["blocking", "success"]);
});
test("unblock refreshes list and removes row", async () => {
  const { controller } = setup();
  await controller.blockListing(listingId);
  assert.equal(await controller.unblock(userId), true);
  assert.equal(controller.getState().blockedUsers.length, 0);
});
test("invalid listing and user IDs are ignored", async () => {
  const { controller, calls } = setup();
  assert.equal(await controller.blockListing("bad"), false);
  assert.equal(await controller.unblock("bad"), false);
  assert.equal(calls.length, 0);
});
test("prevents concurrent mutations and ignores late result after disposal", async () => {
  let finish;
  const service = {
    blockListingOwner: () => new Promise(resolve => { finish = resolve; }),
    async listBlockedUsers() { return []; },
    async unblockUser() {},
  };
  const controller = createUserBlockingController({ service });
  const pending = controller.blockListing(listingId);
  assert.equal(await controller.refresh(), false);
  controller.dispose();
  finish(true);
  assert.equal(await pending, false);
});
test("maps authentication failure to a safe message", async () => {
  const service = {
    async blockListingOwner() { throw Object.assign(new Error("private backend"), { code: "AUTH_REQUIRED" }); },
    async listBlockedUsers() { return []; },
    async unblockUser() {},
  };
  const controller = createUserBlockingController({ service });
  await controller.blockListing(listingId);
  assert.equal(controller.getState().status, "auth");
  assert.doesNotMatch(controller.getState().message, /private backend/);
});
