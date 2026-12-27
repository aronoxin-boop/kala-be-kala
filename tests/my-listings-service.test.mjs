import test from "node:test";
import assert from "node:assert/strict";
import { createMyListingsService } from "../src/services/my-listings.js";
const uid = "a2000000-0000-4000-8000-000000000001";
function client({ user = { id: uid, is_anonymous: false }, rows = [] } = {}) {
  const calls = [];
  const query = {
    select(value) { calls.push(["select", value]); return this; },
    eq(...args) { calls.push(["eq", ...args]); return this; },
    not(...args) { calls.push(["not", ...args]); return this; },
    is(...args) { calls.push(["is", ...args]); return this; },
    order(...args) { calls.push(["order", ...args]); return this; },
    limit(...args) { calls.push(["limit", ...args]); return Promise.resolve({ data: rows, error: null }); },
  };
  return {
    calls,
    auth: { async getUser() { return { data: { user }, error: null }; } },
    from(table) { calls.push(["from", table]); return query; },
  };
}
test("loads only the authenticated user's active published listings", async () => {
  const c = client({ rows: [{ id: uid, title: "زمین", offered_item: "زمین ۲۰۰ متری" }] });
  const result = await createMyListingsService(c).listActive();
  assert.deepEqual(result, [{ id: uid, title: "زمین", offeredItem: "زمین ۲۰۰ متری" }]);
  assert.ok(c.calls.some(call => call[0] === "eq" && call[1] === "owner_id" && call[2] === uid));
  assert.ok(c.calls.some(call => call[0] === "eq" && call[1] === "status" && call[2] === "active"));
  assert.ok(c.calls.some(call => call[0] === "not" && call[1] === "published_at"));
  assert.ok(c.calls.some(call => call[0] === "is" && call[1] === "deleted_at"));
});
test("anonymous users are rejected before listings query", async () => {
  const c = client({ user: { id: uid, is_anonymous: true } });
  await assert.rejects(createMyListingsService(c).listActive(), error => error.code === "AUTH_REQUIRED");
  assert.equal(c.calls.length, 0);
});
