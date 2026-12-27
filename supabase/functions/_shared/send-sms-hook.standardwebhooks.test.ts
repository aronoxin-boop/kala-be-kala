import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { Webhook } from "https://esm.sh/standardwebhooks@1.0.0";

Deno.test("Standard Webhooks verifies the signed raw body", async () => {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const secret = btoa(String.fromCharCode(...key));
  const id = "event-test";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({ user: { phone: "+989123456789" }, sms: { otp: "123456" } });
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(id + "." + timestamp + "." + body));
  const encoded = btoa(String.fromCharCode(...new Uint8Array(signature)));
  const webhook = new Webhook(secret);
  const event = webhook.verify(body, {
    "webhook-id": id,
    "webhook-timestamp": timestamp,
    "webhook-signature": "v1," + encoded,
  }) as { user: { phone: string } };
  assertEquals(event.user.phone, "+989123456789");
});

Deno.test("Standard Webhooks rejects a modified payload", async () => {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const secret = btoa(String.fromCharCode(...key));
  const id = "event-test";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = "{}";
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(id + "." + timestamp + "." + body));
  const encoded = btoa(String.fromCharCode(...new Uint8Array(signature)));
  const webhook = new Webhook(secret);
  let rejected = false;
  try {
    webhook.verify("{ }", {
      "webhook-id": id,
      "webhook-timestamp": timestamp,
      "webhook-signature": "v1," + encoded,
    });
  } catch {
    rejected = true;
  }
  assertEquals(rejected, true);
});
