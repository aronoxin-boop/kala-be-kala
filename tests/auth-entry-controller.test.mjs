import test from "node:test";
import assert from "node:assert/strict";
import { createAuthEntryController } from "../src/app/auth-entry-controller.js";

test("keeps Google entry unavailable until provider and redirect are configured", async () => {
  let calls = 0;
  const states = [];
  const controller = createAuthEntryController({
    authService: { async signInWithGoogle() { calls++; } },
    isConfigured: false,
    onState: state => states.push(state),
  });
  assert.equal(controller.getState().status, "unconfigured");
  assert.deepEqual(await controller.signInWithGoogle(), { started: false, reason: "not-configured" });
  assert.equal(calls, 0);
  assert.equal(states.at(-1).status, "unconfigured");
});

test("starts OAuth but never reports authenticated before the verified callback", async () => {
  const states = [];
  let calls = 0;
  const controller = createAuthEntryController({
    authService: { async signInWithGoogle() { calls++; return { url: "https://accounts.example/" }; } },
    isConfigured: true,
    onState: state => states.push(state),
  });
  const result = await controller.signInWithGoogle();
  assert.deepEqual(result, { started: true, status: "redirect-pending" });
  assert.equal(calls, 1);
  assert.equal(states.at(-1).status, "redirect-pending");
  assert.ok(states.every(state => state.status !== "authenticated"));
});

test("prevents concurrent OAuth attempts", async () => {
  let resolve;
  let calls = 0;
  const controller = createAuthEntryController({
    authService: { signInWithGoogle() { calls++; return new Promise(r => { resolve = r; }); } },
    isConfigured: true,
    onState: () => {},
  });
  const first = controller.signInWithGoogle();
  const second = await controller.signInWithGoogle();
  assert.deepEqual(second, { started: false, reason: "busy-or-disposed" });
  assert.equal(calls, 1);
  resolve();
  await first;
});

test("returns a generic error without leaking provider details", async () => {
  const states = [];
  const controller = createAuthEntryController({
    authService: { async signInWithGoogle() { throw new Error("secret provider diagnostic"); } },
    isConfigured: true,
    onState: state => states.push(state),
  });
  const result = await controller.signInWithGoogle();
  assert.deepEqual(result, { started: false, reason: "provider-error" });
  assert.equal(states.at(-1).status, "error");
  assert.equal(JSON.stringify(states).includes("secret provider diagnostic"), false);
});

test("dispose prevents future sign-in and state publication", async () => {
  let calls = 0;
  const states = [];
  const controller = createAuthEntryController({
    authService: { async signInWithGoogle() { calls++; } },
    isConfigured: true,
    onState: state => states.push(state),
  });
  controller.dispose();
  const result = await controller.signInWithGoogle();
  assert.deepEqual(result, { started: false, reason: "busy-or-disposed" });
  assert.equal(calls, 0);
  assert.equal(states.length, 0);
});

test("requires valid dependencies", () => {
  assert.throws(() => createAuthEntryController({ authService: {}, isConfigured: true, onState() {} }), TypeError);
  assert.throws(() => createAuthEntryController({ authService: { signInWithGoogle() {} }, isConfigured: true }), TypeError);
});
