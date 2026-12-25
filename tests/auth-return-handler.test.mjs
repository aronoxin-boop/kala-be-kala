import test from "node:test";
import assert from "node:assert/strict";
import { handleAuthReturn } from "../src/app/auth-return-handler.js";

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
function makeReplaceUrl() {
  const calls = [];
  return { calls, replaceUrl(value) { calls.push(value); } };
}

test("verifies PKCE return then removes the one-time code from the address", async () => {
  const auth = makeAuth();
  const history = makeReplaceUrl();
  const result = await handleAuthReturn({
    url: "https://example.test/kala/?campaign=spring&code=one-time-code",
    auth,
    replaceUrl: history.replaceUrl,
  });
  assert.deepEqual(result, { status: "authenticated", userId });
  assert.deepEqual(auth.calls, [["exchange", "one-time-code"], ["getUser"]]);
  assert.deepEqual(history.calls, ["/kala/?campaign=spring"]);
});

test("cleans provider error details from query and fragment without exposing them", async () => {
  const auth = makeAuth();
  const history = makeReplaceUrl();
  const result = await handleAuthReturn({
    url: "https://example.test/callback?error=access_denied&error_description=private&keep=1#state=secret&view=home",
    auth,
    replaceUrl: history.replaceUrl,
  });
  assert.deepEqual(result, { status: "provider-error", code: null });
  assert.deepEqual(history.calls, ["/callback?keep=1#view=home"]);
  assert.deepEqual(auth.calls, []);
  assert.equal(JSON.stringify(result).includes("private"), false);
});

test("cleans callback credentials even when PKCE exchange fails", async () => {
  const auth = makeAuth({ exchangeError: new Error("private") });
  const history = makeReplaceUrl();
  const result = await handleAuthReturn({
    url: "https://example.test/callback?code=bad&next=%2Faccount",
    auth,
    replaceUrl: history.replaceUrl,
  });
  assert.deepEqual(result, { status: "exchange-failed" });
  assert.deepEqual(history.calls, ["/callback?next=%2Faccount"]);
});

test("recognizes provider errors in the fragment and removes sensitive fragment values", async () => {
  const auth = makeAuth();
  const history = makeReplaceUrl();
  const result = await handleAuthReturn({
    url: "https://example.test/callback?keep=yes#error=access_denied&error_code=rejected&error_description=secret&tab=account",
    auth,
    replaceUrl: history.replaceUrl,
  });
  assert.deepEqual(result, { status: "provider-error", code: "rejected" });
  assert.deepEqual(history.calls, ["/callback?keep=yes#tab=account"]);
});

test("does not rewrite a normal URL without callback parameters", async () => {
  const history = makeReplaceUrl();
  const result = await handleAuthReturn({
    url: "https://example.test/kala/?q=phone#category",
    auth: makeAuth(),
    replaceUrl: history.replaceUrl,
  });
  assert.deepEqual(result, { status: "no-callback" });
  assert.deepEqual(history.calls, []);
});

test("rejects a missing URL replacement callback", async () => {
  await assert.rejects(
    handleAuthReturn({ url: "https://example.test/callback", auth: makeAuth() }),
    /URL replacement callback/,
  );
});

test("preserves ordinary anchors exactly while cleaning a query callback", async () => {
  const history = makeReplaceUrl();
  const result = await handleAuthReturn({
    url: "https://example.test/callback?code=one-time#category=mobile",
    auth: makeAuth(),
    replaceUrl: history.replaceUrl,
  });
  assert.deepEqual(result, { status: "authenticated", userId });
  assert.deepEqual(history.calls, ["/callback#category=mobile"]);
});

test("does not treat a state-only URL as an OAuth callback", async () => {
  const history = makeReplaceUrl();
  const auth = makeAuth();
  const result = await handleAuthReturn({
    url: "https://example.test/kala/?state=ordinary-value#category",
    auth,
    replaceUrl: history.replaceUrl,
  });
  assert.deepEqual(result, { status: "no-callback" });
  assert.deepEqual(history.calls, []);
  assert.deepEqual(auth.calls, []);
});

test("preserves an ordinary equals-sign fragment when only the query has callback fields", async () => {
  const history = makeReplaceUrl();
  await handleAuthReturn({
    url: "https://example.test/callback?error=access_denied#tab=account&filter=recent",
    auth: makeAuth(),
    replaceUrl: history.replaceUrl,
  });
  assert.deepEqual(history.calls, ["/callback#tab=account&filter=recent"]);
});

test("does not treat a state-only fragment as a callback", async () => {
  const history = makeReplaceUrl();
  const auth = makeAuth();
  const result = await handleAuthReturn({
    url: "https://example.test/kala/#state=ordinary-anchor",
    auth,
    replaceUrl: history.replaceUrl,
  });
  assert.deepEqual(result, { status: "no-callback" });
  assert.deepEqual(history.calls, []);
  assert.deepEqual(auth.calls, []);
});

