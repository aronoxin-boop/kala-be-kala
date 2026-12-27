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

function makeHandler(sendSms) {
  return createSendSmsHookHandler({
    getSecret: () => secret,
    verifyWebhook: testVerifier,
    sendSms,
  });
}

test("rejects unsigned, stale and invalid requests", async () => {
  const unsigned = await makeHandler()(new Request("https://beta.invalid/hook", { method: "POST", body: "{}" }));
  assert.equal(unsigned.status, 401);
  assert.equal((await makeHandler()(request("{}", now - 301))).status, 401);
  assert.equal((await makeHandler()(request("{"))).status, 401);
  assert.equal((await makeHandler()(request("{}", now, "ZmFrZQ=="))).status, 401);
});

test("fails closed when no provider is configured", async () => {
  const body = JSON.stringify({ user: { phone: "+989123456789" }, sms: { otp: "123456" } });
  const response = await makeHandler()(request(body));
  assert.equal(response.status, 503);
});

test("passes only verified payload to injected provider", async () => {
  const sent = [];
  const body = JSON.stringify({ user: { phone: "+989123456789" }, sms: { otp: "123456" } });
  const response = await makeHandler(async (message) => sent.push(message))(request(body));
  assert.equal(response.status, 200);
  assert.deepEqual(sent, [{ phone: "+989123456789", otp: "123456", eventId: "test-event" }]);
});

test("rejects non-Iranian numbers and masks provider errors", async () => {
  const invalid = JSON.stringify({ user: { phone: "09123456789" }, sms: { otp: "123456" } });
  assert.equal((await makeHandler(async () => {})(request(invalid))).status, 400);
  const body = JSON.stringify({ user: { phone: "+989123456789" }, sms: { otp: "123456" } });
  const failed = await makeHandler(async () => { throw new Error("private provider details"); })(request(body));
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { error: "sms_delivery_failed" });
});


test("rejects malformed signed webhook event IDs", async () => {
  const body = JSON.stringify({ user: { phone: "+989123456789" }, sms: { otp: "123456" } });
  const invalidId = "bad event id";
  const response = await makeHandler(async () => {})(request(body, now, sign(body, now, invalidId), invalidId));
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "invalid_webhook_signature" });
});

test("forwards the authenticated event ID as an idempotency input", async () => {
  const received = [];
  const body = JSON.stringify({ user: { phone: "+989123456789" }, sms: { otp: "123456" } });
  const eventId = "evt_20261227_0001";
  const response = await makeHandler(async value => received.push(value))(
    request(body, now, sign(body, now, eventId), eventId),
  );
  assert.equal(response.status, 200);
  assert.equal(received[0].eventId, eventId);
});
