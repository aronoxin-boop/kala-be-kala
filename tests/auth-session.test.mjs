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
