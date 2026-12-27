import test from "node:test";
import assert from "node:assert/strict";
import { createAuthService } from "../src/services/auth.js";

function fakeClient(overrides = {}) {
  const calls = [];
  const auth = {
    async getUser() { calls.push(["getUser"]); return { data: { user: { id: "user-1" } }, error: null }; },
    async signInWithOAuth(value) { calls.push(["signInWithOAuth", value]); return { data: { url: "https://accounts.google.com" }, error: null }; },
    async signInWithOtp(value) { calls.push(["signInWithOtp", value]); return { data: { messageId: "test-message" }, error: null }; },
    async verifyOtp(value) { calls.push(["verifyOtp", value]); return { data: { user: { id: "user-1" }, session: { access_token: "test-token" } }, error: null }; },
    async signOut(value) { calls.push(["signOut", value]); return { error: null }; },
    onAuthStateChange(callback) {
      calls.push(["onAuthStateChange"]);
      return { data: { subscription: { unsubscribe() { calls.push(["unsubscribe"]); } } } };
    },
    ...overrides,
  };
  return { client: { auth }, calls };
}

test("gets a server-verified current user", async () => {
  const { client, calls } = fakeClient();
  assert.deepEqual(await createAuthService(client).getCurrentUser(), { id: "user-1" });
  assert.deepEqual(calls[0], ["getUser"]);
});

test("requires an exact HTTPS or local development redirect before Google OAuth", async () => {
  const { client, calls } = fakeClient();
  const service = createAuthService(client);
  await assert.rejects(() => service.signInWithGoogle(), /exact HTTPS redirect/);
  assert.equal(calls.length, 0);
  await createAuthService(client, { redirectTo: "https://example.com/auth/callback" }).signInWithGoogle();
  assert.deepEqual(calls[0], ["signInWithOAuth", {
    provider: "google",
    options: { redirectTo: "https://example.com/auth/callback" },
  }]);
});

test("rejects insecure non-local redirects", async () => {
  const { client } = fakeClient();
  const service = createAuthService(client, { redirectTo: "http://example.com/callback" });
  await assert.rejects(() => service.signInWithGoogle(), /exact HTTPS redirect/);
});

test("signs out only the current browser session", async () => {
  const { client, calls } = fakeClient();
  await createAuthService(client).signOut();
  assert.deepEqual(calls[0], ["signOut", { scope: "local" }]);
});

test("returns an unsubscribe function for auth state changes", () => {
  const { client, calls } = fakeClient();
  const unsubscribe = createAuthService(client).onAuthStateChange(() => {});
  unsubscribe();
  assert.deepEqual(calls.map(([name]) => name), ["onAuthStateChange", "unsubscribe"]);
});

test("rejects an invalid Auth client", () => {
  assert.throws(() => createAuthService({}), /Supabase Auth client/);
});

test("forwards the exact Supabase Auth event and session to the watcher", () => {
  let supabaseListener;
  const { client } = fakeClient({
    onAuthStateChange(callback) {
      supabaseListener = callback;
      return { data: { subscription: { unsubscribe() {} } } };
    },
  });
  const received = [];
  const stop = createAuthService(client).onAuthStateChange((event, session) => {
    received.push({ event, session });
  });
  const session = { user: { id: "verified-user" }, access_token: "test-token" };
  supabaseListener("SIGNED_IN", session);
  assert.deepEqual(received, [{ event: "SIGNED_IN", session }]);
  stop();
});

test("unsubscribe remains safe when the SDK response has no subscription object", () => {
  const { client } = fakeClient({
    onAuthStateChange() { return { data: {} }; },
  });
  const stop = createAuthService(client).onAuthStateChange(() => {});
  assert.doesNotThrow(stop);
});
