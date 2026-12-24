import test from "node:test";
import assert from "node:assert/strict";
import { mountAuthEntryView } from "../src/app/auth-entry-view.js";

class FakeElement {
  constructor() {
    this.disabled = false;
    this.textContent = "";
    this.listeners = new Map();
    this.attributes = new Map();
  }
  addEventListener(type, callback) { this.listeners.set(type, callback); }
  removeEventListener(type, callback) {
    if (this.listeners.get(type) === callback) this.listeners.delete(type);
  }
  setAttribute(name, value) { this.attributes.set(name, value); }
  click() { this.listeners.get("click")?.(); }
}

test("renders unconfigured state and prevents the disabled sign-in action", () => {
  const button = new FakeElement();
  const status = new FakeElement();
  let calls = 0;
  const view = mountAuthEntryView({
    button, status,
    controller: {
      getState: () => ({ status: "unconfigured", message: "فعلاً غیرفعال" }),
      async signInWithGoogle() { calls++; },
    },
  });
  assert.equal(button.disabled, true);
  assert.equal(status.textContent, "فعلاً غیرفعال");
  button.click();
  assert.equal(calls, 0);
  view.destroy();
});

test("enables configured entry, invokes controller once, and exposes busy state", () => {
  const button = new FakeElement();
  const status = new FakeElement();
  let calls = 0;
  const view = mountAuthEntryView({
    button, status,
    controller: {
      getState: () => ({ status: "idle", message: "ورود با Google" }),
      async signInWithGoogle() { calls++; },
    },
  });
  assert.equal(button.disabled, false);
  button.click();
  assert.equal(calls, 1);
  view.update({ status: "redirecting", message: "در حال انتقال" });
  assert.equal(button.disabled, true);
  assert.equal(button.attributes.get("aria-busy"), "true");
  view.destroy();
  assert.equal(button.listeners.has("click"), false);
});

test("validates the view dependencies", () => {
  assert.throws(() => mountAuthEntryView({ button: {}, status: {}, controller: {} }), TypeError);
});
