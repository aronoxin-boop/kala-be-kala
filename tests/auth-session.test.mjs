import test from "node:test";
import assert from "node:assert/strict";
import { watchAuthSession } from "../src/services/auth-session.js";

const tick = () => new Promise(resolve => setImmediate(resolve));

test("publishes loading then the current signed-in user", async () => {
  const states = [];
  let listener;
  const stop = watchAuthSession({
    onAuthStateChange(callback) { listener = callback; return () => {}; },
    async getCurrentUser() { return { id: "user-1" }; },
  }, state => states.push(state));
  await tick();
  assert.deepEqual(states.map(x => x.status), ["loading", "signed-in"]);
  assert.equal(states[1].user.id, "user-1");
  stop();
});

test("auth event wins over a slower initial lookup", async () => {
  const states = [];
  let listener;
  let resolveUser;
  const stop = watchAuthSession({
    onAuthStateChange(callback) { listener = callback; return () => {}; },
    getCurrentUser() { return new Promise(resolve => { resolveUser = resolve; }); },
  }, state => states.push(state));
  await tick();
  listener("SIGNED_IN", { user: { id: "new-user" } });
  resolveUser({ id: "stale-user" });
  await tick();
  assert.equal(states.at(-1).user.id, "new-user");
  stop();
});

test("publishes signed-out and unsubscribes on cleanup", async () => {
  const states = [];
  let listener;
  let unsubscribed = false;
  const stop = watchAuthSession({
    onAuthStateChange(callback) { listener = callback; return () => { unsubscribed = true; }; },
    async getCurrentUser() { return null; },
  }, state => states.push(state));
  await tick();
  assert.equal(states.at(-1).status, "signed-out");
  stop();
  listener("SIGNED_IN", { user: { id: "late-user" } });
  assert.equal(unsubscribed, true);
  assert.equal(states.at(-1).status, "signed-out");
});

test("handles token refresh and sign-out events without stale user state", async () => {
  const states = [];
  let listener;
  const stop = watchAuthSession({
    onAuthStateChange(callback) { listener = callback; return () => {}; },
    async getCurrentUser() { return { id: "initial-user" }; },
  }, state => states.push(state));
  await tick();
  listener("TOKEN_REFRESHED", { user: { id: "initial-user" } });
  listener("SIGNED_OUT", null);
  assert.deepEqual(states.slice(-2).map(x => x.status), ["signed-in", "signed-out"]);
  assert.equal(states.at(-1).user, null);
  stop();
});

test("recovers from initial lookup error when a later Auth event arrives", async () => {
  const states = [];
  let listener;
  const stop = watchAuthSession({
    onAuthStateChange(callback) { listener = callback; return () => {}; },
    async getCurrentUser() { throw new Error("temporary network failure"); },
  }, state => states.push(state));
  await tick();
  assert.equal(states.at(-1).status, "error");
  listener("SIGNED_IN", { user: { id: "recovered-user" } });
  assert.equal(states.at(-1).status, "signed-in");
  assert.equal(states.at(-1).user.id, "recovered-user");
  stop();
});

test("does not publish an initial lookup result after stop", async () => {
  const states = [];
  let resolveUser;
  const stop = watchAuthSession({
    onAuthStateChange() { return () => {}; },
    getCurrentUser() { return new Promise(resolve => { resolveUser = resolve; }); },
  }, state => states.push(state));
  await tick();
  stop();
  resolveUser({ id: "late-user" });
  await tick();
  assert.deepEqual(states.map(x => x.status), ["loading"]);
});

test("an Auth event emitted during subscription wins over the initial user lookup", async () => {
  const states = [];
  let unsubscribeCalls = 0;
  const stop = watchAuthSession({
    onAuthStateChange(callback) {
      callback("SIGNED_IN", { user: { id: "event-user" } });
      return () => { unsubscribeCalls += 1; };
    },
    async getCurrentUser() { return { id: "stale-lookup-user" }; },
  }, state => states.push(state));

  await tick();
  assert.deepEqual(states.map(state => state.status), ["loading", "signed-in"]);
  assert.equal(states.at(-1).user.id, "event-user");
  stop();
  stop();
  assert.equal(unsubscribeCalls, 1);
});

test("does not start an initial user lookup when subscription setup fails", () => {
  let lookups = 0;
  assert.throws(() => watchAuthSession({
    onAuthStateChange() { throw new Error("subscription unavailable"); },
    async getCurrentUser() { lookups += 1; return null; },
  }, () => {}), /subscription unavailable/);
  assert.equal(lookups, 0);
});
