import test from "node:test";
import assert from "node:assert/strict";
import { createUserBlockingService } from "../src/services/user-blocking.js";
const listingId = "b2000000-0000-4000-8000-000000000001";
const userId = "a2000000-0000-4000-8000-000000000001";
function client({ user = { id: userId, is_anonymous: false }, responses = {} } = {}) {
  const calls = [];
  return {
    calls,
    auth: { async getUser() { return { data: { user }, error: null }; } },
    async rpc(name, args) { calls.push({ name, args }); return responses[name] ?? { data: true, error: null }; },
  };
}
test("blocking resolves listing owner server-side using listing ID only", async () => {
  const c = client();
  const service = createUserBlockingService(c);
  assert.equal(await service.blockListingOwner(listingId), true);
  assert.deepEqual(c.calls, [{ name: "block_listing_owner", args: { p_listing_id: listingId } }]);
});
test("anonymous users cannot call block RPC", async () => {
  const c = client({ user: { id: userId, is_anonymous: true } });
  const service = createUserBlockingService(c);
  await assert.rejects(service.blockListingOwner(listingId), error => error.code === "AUTH_REQUIRED");
  assert.equal(c.calls.length, 0);
});
test("blocked-user list validates and maps server rows", async () => {
  const c = client({ responses: { list_my_blocked_users: { data: [{ blocked_user_id: userId, blocked_at: "2026-12-27T00:00:00Z" }], error: null } } });
  const result = await createUserBlockingService(c).listBlockedUsers();
  assert.deepEqual(result, [{ userId, blockedAt: "2026-12-27T00:00:00Z" }]);
});
test("invalid IDs are rejected before network calls", async () => {
  const c = client();
  const service = createUserBlockingService(c);
  await assert.rejects(service.blockListingOwner("not-a-uuid"), TypeError);
  await assert.rejects(service.unblockUser("not-a-uuid"), TypeError);
  assert.equal(c.calls.length, 0);
});
