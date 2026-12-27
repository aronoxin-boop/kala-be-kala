import test from "node:test";
import assert from "node:assert/strict";
import { createSmsIdempotencyStore } from "../supabase/functions/_shared/sms-idempotency-store.mjs";

test("claims an event through the exact RPC contract", async () => {
  const calls = [];
  const store = createSmsIdempotencyStore({
    async rpc(name, args) { calls.push({ name, args }); return { data: "claimed", error: null }; },
  });
  assert.deepEqual(await store.claim("evt_1"), { status: "claimed" });
  assert.deepEqual(calls, [{ name: "claim_sms_webhook_event", args: { p_event_id: "evt_1" } }]);
});

test("accepts only documented claim states", async () => {
  for (const status of ["claimed", "sent", "processing", "uncertain"]) {
    const store = createSmsIdempotencyStore({ async rpc() { return { data: status, error: null }; } });
    assert.deepEqual(await store.claim("evt_1"), { status });
  }
  const invalid = createSmsIdempotencyStore({ async rpc() { return { data: "retry", error: null }; } });
  await assert.rejects(() => invalid.claim("evt_1"), /invalid state/);
});

test("treats only boolean true as a persisted state transition", async () => {
  for (const data of [true, false, undefined, "true", 1]) {
    const store = createSmsIdempotencyStore({ async rpc() { return { data, error: null }; } });
    assert.equal(await store.markSent("evt_1"), data === true);
    assert.equal(await store.markUncertain("evt_1"), data === true);
  }
});

test("fails closed and sanitizes RPC errors", async () => {
  const store = createSmsIdempotencyStore({ async rpc() { return { data: null, error: { message: "private database detail" } }; } });
  await assert.rejects(() => store.claim("evt_1"), error => error.message === "SMS idempotency claim failed" && !error.message.includes("private"));
  await assert.rejects(() => store.markSent("evt_1"), /SMS idempotency success state failed/);
  await assert.rejects(() => store.markUncertain("evt_1"), /SMS idempotency uncertain state failed/);
});

test("rejects malformed event IDs before calling RPC", async () => {
  let calls = 0;
  const store = createSmsIdempotencyStore({ async rpc() { calls += 1; return { data: "claimed", error: null }; } });
  await assert.rejects(() => store.claim("bad event"), /Invalid SMS webhook event ID/);
  await assert.rejects(() => store.markSent(""), /Invalid SMS webhook event ID/);
  await assert.rejects(() => store.markUncertain(null), /Invalid SMS webhook event ID/);
  await assert.rejects(() => store.claim("evt with spaces"), /Invalid SMS webhook event ID/);
  await assert.rejects(() => store.claim("évt_1"), /Invalid SMS webhook event ID/);
  await assert.rejects(() => store.claim("x".repeat(257)), /Invalid SMS webhook event ID/);
  assert.deepEqual(await store.claim("!".repeat(256)), { status: "claimed" });
  assert.equal(calls, 1);
});
