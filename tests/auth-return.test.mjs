import test from "node:test";
import assert from "node:assert/strict";
import { completeAuthReturn } from "../src/app/auth-return.js";

const userId = "11111111-1111-4111-8111-111111111111";
function makeAuth({ exchangeError = null, user = { id: userId }, userError = null } = {}) {
  const calls = [];
  return {
    calls,
    async exchangeCodeForSession(code) {
      calls.push(["exchange", code]);
      return { error: exchangeError };
    },
    async getUser() {
      calls.push(["getUser"]);
      return { data: { user }, error: userError };
    },
  };
}

test("exchanges PKCE code and verifies the user with Auth", async () => {
  const auth = makeAuth();
  const result = await completeAuthReturn({
    url: "https://example.test/auth/return?code=one-time-code",
    auth,
  });
  assert.deepEqual(result, { status: "authenticated", userId });
  assert.deepEqual(auth.calls, [["exchange", "one-time-code"], ["getUser"]]);
});

test("does not exchange a code when the provider returned an error", async () => {
  const auth = makeAuth();
  const result = await completeAuthReturn({
    url: "https://example.test/auth/return?error=access_denied&error_description=private",
    auth,
  });
  assert.deepEqual(result, { status: "provider-error", code: null });
  assert.deepEqual(auth.calls, []);
  assert.equal(JSON.stringify(result).includes("private"), false);
});

test("fails closed when the PKCE exchange fails", async () => {
  const auth = makeAuth({ exchangeError: new Error("secret detail") });
  const result = await completeAuthReturn({
    url: "https://example.test/auth/return?code=bad",
    auth,
  });
  assert.deepEqual(result, { status: "exchange-failed" });
  assert.deepEqual(auth.calls, [["exchange", "bad"]]);
});

test("does not accept an exchanged session without a verified user", async () => {
  const auth = makeAuth({ user: null });
  const result = await completeAuthReturn({
    url: "https://example.test/auth/return?code=valid",
    auth,
  });
  assert.deepEqual(result, { status: "verification-failed" });
});

test("distinguishes a normal page visit from a callback", async () => {
  const auth = makeAuth();
  const result = await completeAuthReturn({ url: "https://example.test/auth/return", auth });
  assert.deepEqual(result, { status: "no-callback" });
  assert.deepEqual(auth.calls, []);
});

test("rejects malformed URLs and requires a real Auth client", async () => {
  assert.deepEqual(
    await completeAuthReturn({ url: "not a url", auth: makeAuth() }),
    { status: "invalid-return" },
  );
  await assert.rejects(
    completeAuthReturn({ url: "https://example.test", auth: {} }),
    /Supabase Auth client/,
  );
});

test("recognizes provider errors returned in the URL fragment", async () => {
  const auth = makeAuth();
  const result = await completeAuthReturn({
    url: "https://example.test/auth/return#error=access_denied&error_code=provider_rejected",
    auth,
  });
  assert.deepEqual(result, { status: "provider-error", code: "provider_rejected" });
  assert.deepEqual(auth.calls, []);
});

test("does not authenticate when the post-exchange user lookup fails", async () => {
  const auth = makeAuth({ userError: new Error("private backend detail") });
  const result = await completeAuthReturn({
    url: "https://example.test/auth/return?code=valid",
    auth,
  });
  assert.deepEqual(result, { status: "verification-failed" });
  assert.equal(JSON.stringify(result).includes("private"), false);
});

test("contains thrown exchange errors and never returns their details", async () => {
  const auth = {
    async exchangeCodeForSession() { throw new Error("sensitive provider detail"); },
    async getUser() { throw new Error("must not be called"); },
  };
  const result = await completeAuthReturn({
    url: "https://example.test/auth/return?code=one-time",
    auth,
  });
  assert.deepEqual(result, { status: "exchange-failed" });
  assert.equal(JSON.stringify(result).includes("sensitive"), false);
});
