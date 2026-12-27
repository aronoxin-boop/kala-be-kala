import test from "node:test";
import assert from "node:assert/strict";
import { createAuthService } from "../src/services/auth.js";

function fakeClient() {
  const calls = [];
  const auth = {
    async getUser() { calls.push(["getUser"]); return { data: { user: { id: "verified-user" } }, error: null }; },
    async signInWithOAuth() { return { data: null, error: null }; },
    async signInWithOtp(value) { calls.push(["request", value]); return { data: { messageId: "test" }, error: null }; },
    async verifyOtp(value) { calls.push(["verify", value]); return { data: { user: { id: "verified-user" }, session: {} }, error: null }; },
    async signOut() { return { error: null }; },
    onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
  };
  return { client: { auth }, calls };
}

test("requests an SMS OTP only after strict Iranian number normalization", async () => {
  const { client, calls } = fakeClient();
  const result = await createAuthService(client).requestPhoneOtp("۰۹۱۲ ۳۴۵ ۶۷۸۹");
  assert.deepEqual(result, { messageId: "test" });
  assert.deepEqual(calls, [["request", {
    phone: "+989123456789",
    options: { channel: "sms", shouldCreateUser: true },
  }]]);
});


test("forwards a non-empty CAPTCHA token to Supabase phone OTP", async () => {
  const { client, calls } = fakeClient();
  await createAuthService(client).requestPhoneOtp("09123456789", { captchaToken: "  captcha-proof  " });
  assert.deepEqual(calls, [["request", {
    phone: "+989123456789",
    options: {
      channel: "sms",
      shouldCreateUser: true,
      captchaToken: "captcha-proof",
    },
  }]]);
});

test("omits an empty CAPTCHA token from Supabase phone OTP", async () => {
  const { client, calls } = fakeClient();
  await createAuthService(client).requestPhoneOtp("09123456789", { captchaToken: "  " });
  assert.deepEqual(calls, [["request", {
    phone: "+989123456789",
    options: { channel: "sms", shouldCreateUser: true },
  }]]);
});

test("rejects invalid numbers before calling Supabase", async () => {
  const { client, calls } = fakeClient();
  await assert.rejects(() => createAuthService(client).requestPhoneOtp("02112345678"), /شماره موبایل/);
  assert.deepEqual(calls, []);
});

test("verifies a six-digit SMS OTP against the normalized phone", async () => {
  const { client, calls } = fakeClient();
  const result = await createAuthService(client).verifyPhoneOtp("09123456789", "123456");
  assert.equal(result.user.id, "verified-user");
  assert.deepEqual(calls, [["verify", {
    phone: "+989123456789",
    token: "123456",
    type: "sms",
  }], ["getUser"]]);
});

test("rejects malformed OTP codes before calling Supabase", async () => {
  const { client, calls } = fakeClient();
  for (const token of ["12345", "1234567", "12ab56", "", null]) {
    await assert.rejects(() => createAuthService(client).verifyPhoneOtp("09123456789", token), /کد تأیید/);
  }
  assert.deepEqual(calls, []);
});

test("propagates SDK failures for controller-level generic handling", async () => {
  const { client } = fakeClient();
  client.auth.signInWithOtp = async () => ({ data: null, error: new Error("provider diagnostic") });
  await assert.rejects(() => createAuthService(client).requestPhoneOtp("09123456789"), /provider diagnostic/);
});

test("normalizes Persian and Arabic OTP digits before verification", async () => {
  for (const token of ["۱۲۳۴۵۶", "١٢٣٤٥٦"]) {
    const { client, calls } = fakeClient();
    await createAuthService(client).verifyPhoneOtp("09123456789", token);
    assert.equal(calls[0][1].token, "123456");
  }
});

test("does not accept an OTP if the subsequent server user lookup fails", async () => {
  const { client } = fakeClient();
  client.auth.getUser = async () => ({ data: { user: null }, error: null });
  await assert.rejects(
    () => createAuthService(client).verifyPhoneOtp("09123456789", "123456"),
    /Auth user verification failed/,
  );
});
