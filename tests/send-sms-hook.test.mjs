import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createSendSmsHookHandler } from "../supabase/functions/_shared/send-sms-hook.mjs";

const now = 1798000000;
const secret = "test-only-secret";

function sign(body, timestamp = now, id = "test-event") {
  return createHmac("sha256", secret).update(`${id}.${timestamp}.${body}`).digest("base64");
}

function request(body, timestamp = now, signature = sign(body, timestamp), id = "test-event") {
  return new Request("https://beta.invalid/hook", {
    method: "POST",
    headers: {
      "webhook-id": id,
      "webhook-timestamp": String(timestamp),
      "webhook-signature": `v1,${signature}`,
      "content-type": "application/json",
    },
    body,
  });
}

function testVerifier(rawBody, headers, configuredSecret) {
  if (configuredSecret !== secret) throw new Error("invalid test secret");
  const id = headers.get("webhook-id");
  const timestampText = headers.get("webhook-timestamp");
  const timestamp = Number(timestampText);
  if (!id || !Number.isSafeInteger(timestamp) || Math.abs(now - timestamp) > 300) {
    throw new Error("invalid timestamp");
  }
  const supplied = headers.get("webhook-signature")?.match(/^v1,([A-Za-z0-9+/]+={0,2})$/)?.[1];
  if (!supplied) throw new Error("missing signature");
  const expected = Buffer.from(sign(rawBody, timestamp, id), "base64");
  const actual = Buffer.from(supplied, "base64");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new Error("invalid signature");
  }
  return JSON.parse(rawBody);
}

// Deterministic test double only. This Map is NOT a production persistence layer.
function createMemoryStore() {
  const events = new Map();
  return {
    events,
    async claim(eventId) {
      const current = events.get(eventId);
      if (current) return { status: current };
      events.set(eventId, "processing");
      return { status: "claimed" };
    },
    async markSent(eventId) {
      events.set(eventId, "sent");
      return true;
    },
    async markUncertain(eventId) { events.set(eventId, "uncertain"); },
  };
}

function makeHandler(sendSms, idempotencyStore = createMemoryStore()) {
  return createSendSmsHookHandler({
    getSecret: () => secret,
    verifyWebhook: testVerifier,
    sendSms,
    idempotencyStore,
  });
}

const validBody = JSON.stringify({
  user: { phone: "+989123456789" },
  sms: { otp: "123456" },
});

test("rejects unsigned, stale and invalid requests", async () => {
  const unsigned = await makeHandler()(new Request("https://beta.invalid/hook", { method: "POST", body: "{}" }));
  assert.equal(unsigned.status, 401);
  assert.equal((await makeHandler()(request("{}", now - 301))).status, 401);
  assert.equal((await makeHandler()(request("{"))).status, 401);
  assert.equal((await makeHandler()(request("{}", now, "ZmFrZQ=="))).status, 401);
});

test("fails closed when no provider is configured", async () => {
  const response = await makeHandler()(request(validBody));
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "sms_provider_not_configured" });
});

test("fails closed when durable idempotency storage is missing", async () => {
  let sends = 0;
  const handler = createSendSmsHookHandler({
    getSecret: () => secret,
    verifyWebhook: testVerifier,
    sendSms: async () => { sends += 1; },
  });
  const response = await handler(request(validBody));
  assert.equal(response.status, 503);
  assert.equal(sends, 0);
});

test("passes only verified payload and records terminal success", async () => {
  const sent = [];
  const store = createMemoryStore();
  const response = await makeHandler(async (message) => sent.push(message), store)(request(validBody));
  assert.equal(response.status, 200);
  assert.deepEqual(sent, [{ phone: "+989123456789", otp: "123456", eventId: "test-event" }]);
  assert.equal(store.events.get("test-event"), "sent");
});

test("duplicate delivery after success is acknowledged without sending twice", async () => {
  let sends = 0;
  const store = createMemoryStore();
  const handler = makeHandler(async () => { sends += 1; }, store);
  assert.equal((await handler(request(validBody))).status, 200);
  assert.equal((await handler(request(validBody))).status, 200);
  assert.equal(sends, 1);
});

test("concurrent duplicate delivery cannot claim or send twice", async () => {
  let sends = 0;
  let releaseSend;
  let signalStarted;
  const pendingSend = new Promise(resolve => { releaseSend = resolve; });
  const started = new Promise(resolve => { signalStarted = resolve; });
  const store = createMemoryStore();
  const handler = makeHandler(async () => {
    sends += 1;
    signalStarted();
    await pendingSend;
  }, store);

  const first = handler(request(validBody));
  await started;
  const second = await handler(request(validBody));
  assert.equal(second.status, 503);
  assert.deepEqual(await second.json(), { error: "sms_event_in_progress" });
  assert.equal(sends, 1);

  releaseSend();
  assert.equal((await first).status, 200);
  assert.equal(store.events.get("test-event"), "sent");
  assert.equal(sends, 1);
});

test("ambiguous provider failure is held and never automatically resent", async () => {
  let sends = 0;
  const store = createMemoryStore();
  const handler = makeHandler(async () => {
    sends += 1;
    throw new Error("provider timeout after possible acceptance");
  }, store);

  const first = await handler(request(validBody));
  assert.equal(first.status, 502);
  assert.deepEqual(await first.json(), { error: "sms_delivery_failed" });
  assert.equal(store.events.get("test-event"), "uncertain");

  const retry = await handler(request(validBody));
  assert.equal(retry.status, 503);
  assert.deepEqual(await retry.json(), { error: "sms_delivery_status_unknown" });
  assert.equal(sends, 1);
});

test("failure to persist success leaves processing claim non-retryable", async () => {
  let sends = 0;
  const base = createMemoryStore();
  const store = {
    claim: base.claim,
    markUncertain: base.markUncertain,
    async markSent() { throw new Error("storage unavailable"); },
  };
  const handler = makeHandler(async () => { sends += 1; }, store);
  const first = await handler(request(validBody));
  assert.equal(first.status, 503);
  assert.equal((await first.json()).error, "sms_delivery_status_unknown");
  assert.equal((await handler(request(validBody))).status, 503);
  assert.equal(sends, 1);
});


test("does not acknowledge delivery unless durable success returns exactly true", async () => {
  for (const result of [false, undefined]) {
    let sends = 0;
    const base = createMemoryStore();
    const store = {
      claim: base.claim,
      markUncertain: base.markUncertain,
      async markSent(eventId) {
        base.events.set(eventId, "processing");
        return result;
      },
    };
    const handler = makeHandler(async () => { sends += 1; }, store);
    const first = await handler(request(validBody));
    assert.equal(first.status, 503);
    assert.deepEqual(await first.json(), { error: "sms_delivery_status_unknown" });
    assert.equal(base.events.get("test-event"), "processing");
    const retry = await handler(request(validBody));
    assert.equal(retry.status, 503);
    assert.deepEqual(await retry.json(), { error: "sms_event_in_progress" });
    assert.equal(sends, 1);
  }
});

test("idempotency store errors fail closed before provider dispatch", async () => {
  let sends = 0;
  const store = {
    async claim() { throw new Error("database unavailable"); },
    async markSent() {},
    async markUncertain() {},
  };
  const response = await makeHandler(async () => { sends += 1; }, store)(request(validBody));
  assert.equal(response.status, 503);
  assert.equal(sends, 0);
});

test("rejects non-Iranian numbers and masks provider errors", async () => {
  const invalid = JSON.stringify({ user: { phone: "09123456789" }, sms: { otp: "123456" } });
  assert.equal((await makeHandler(async () => {})(request(invalid))).status, 400);
  const failed = await makeHandler(async () => { throw new Error("private provider details"); })(request(validBody));
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { error: "sms_delivery_failed" });
});

test("rejects malformed signed webhook event IDs", async () => {
  const invalidId = "bad event id";
  const response = await makeHandler(async () => {})(request(validBody, now, sign(validBody, now, invalidId), invalidId));
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "invalid_webhook_signature" });
});

test("forwards the authenticated event ID as an idempotency input", async () => {
  const received = [];
  const eventId = "evt_20261227_0001";
  const response = await makeHandler(async value => received.push(value))(
    request(validBody, now, sign(validBody, now, eventId), eventId),
  );
  assert.equal(response.status, 200);
  assert.equal(received[0].eventId, eventId);
});
