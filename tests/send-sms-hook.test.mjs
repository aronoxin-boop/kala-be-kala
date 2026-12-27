import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { createSendSmsHookHandler } from "../supabase/functions/_shared/send-sms-hook.mjs";

const now = 1798000000;
const key = randomBytes(32);
const secret = `v1,whsec_${key.toString("base64")}`;

function request(body, timestamp = now) {
  const id = "test-event";
  const signature = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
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

function makeHandler(sendSms) {
  return createSendSmsHookHandler({ getSecret: () => secret, sendSms, nowSeconds: () => now });
}

test("rejects unsigned, stale and invalid requests", async () => {
  const unsigned = await makeHandler()(new Request("https://beta.invalid/hook", { method: "POST", body: "{}" }));
  assert.equal(unsigned.status, 401);
  assert.equal((await makeHandler()(request("{}", now - 301))).status, 401);
  assert.equal((await makeHandler()(request("{"))).status, 400);
});

test("fails closed when no provider is configured", async () => {
  const body = JSON.stringify({ user: { phone: "+989123456789" }, sms: { otp: "123456" } });
  const response = await makeHandler()(request(body));
  assert.equal(response.status, 503);
});

test("passes only signed payload to injected provider", async () => {
  const sent = [];
  const body = JSON.stringify({ user: { phone: "+989123456789" }, sms: { otp: "123456" } });
  const response = await makeHandler(async (message) => sent.push(message))(request(body));
  assert.equal(response.status, 200);
  assert.deepEqual(sent, [{ phone: "+989123456789", otp: "123456" }]);
});

test("rejects non-Iranian numbers and masks provider errors", async () => {
  const invalid = JSON.stringify({ user: { phone: "09123456789" }, sms: { otp: "123456" } });
  assert.equal((await makeHandler(async () => {})(request(invalid))).status, 400);
  const body = JSON.stringify({ user: { phone: "+989123456789" }, sms: { otp: "123456" } });
  const failed = await makeHandler(async () => { throw new Error("private provider details"); })(request(body));
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { error: "sms_delivery_failed" });
});
