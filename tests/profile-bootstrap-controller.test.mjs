import test from "node:test";
import assert from "node:assert/strict";
import { createProfileBootstrapController } from "../src/app/profile-bootstrap-controller.js";

const tick = () => new Promise(resolve => setImmediate(resolve));

test("creates a profile automatically when Auth metadata provides a name", async () => {
  const calls = [];
  const states = [];
  const controller = createProfileBootstrapController({
    profileService: { async ensureCurrentUserProfile(args) { calls.push(args); return { id: "u1", created: true }; } },
    onState: state => states.push(state),
  });
  controller.start({ id: "u1", user_metadata: { full_name: "نام" } });
  await tick();
  assert.deepEqual(calls, [{ expectedUserId: "u1" }]);
  assert.equal(states.at(-1).status, "ready");
});

test("asks for a display name only when no existing profile or metadata is found", async () => {
  const calls = [];
  const states = [];
  const controller = createProfileBootstrapController({
    profileService: { async ensureCurrentUserProfile(args) {
      calls.push(args);
      if (!args.displayName) throw new Error("نام نمایشی باید بین ۲ تا ۶۰ نویسه باشد.");
      return { id: "u1", created: true };
    } },
    onState: state => states.push(state),
  });
  controller.start({ id: "u1" });
  await tick();
  assert.equal(states.at(-1).status, "needs-name");
  await controller.submitDisplayName("کاربر یک");
  assert.deepEqual(calls[1], { expectedUserId: "u1", displayName: "کاربر یک" });
  assert.equal(states.at(-1).status, "ready");
});

test("ignores duplicate session events while a profile check is pending", async () => {
  let resolve;
  let count = 0;
  const controller = createProfileBootstrapController({
    profileService: { ensureCurrentUserProfile() { count++; return new Promise(r => { resolve = r; }); } },
    onState: () => {},
  });
  controller.start({ id: "u1" });
  controller.start({ id: "u1" });
  await tick();
  assert.equal(count, 1);
  resolve({ id: "u1", created: false });
  await tick();
});

test("does not publish an old user's result after account switch", async () => {
  let resolve;
  const states = [];
  const controller = createProfileBootstrapController({
    profileService: { ensureCurrentUserProfile() { return new Promise(r => { resolve = r; }); } },
    onState: state => states.push(state),
  });
  controller.start({ id: "u1" });
  await tick();
  controller.start({ id: "u2" });
  resolve({ id: "u1", created: true });
  await tick();
  assert.notEqual(states.at(-1).status, "ready");
});

test("reset clears the active profile bootstrap", () => {
  const states = [];
  const controller = createProfileBootstrapController({
    profileService: { async ensureCurrentUserProfile() { return { created: true }; } },
    onState: state => states.push(state),
  });
  controller.start({ id: "u1" });
  controller.reset();
  assert.equal(states.at(-1).status, "signed-out");
});

test("ignores an earlier session result after logout and re-login with the same user", async () => {
  const releases = [];
  const states = [];
  const controller = createProfileBootstrapController({
    profileService: {
      ensureCurrentUserProfile() {
        return new Promise(resolve => releases.push(resolve));
      },
    },
    onState: state => states.push(state),
  });

  controller.start({ id: "same-user" });
  await tick();
  controller.reset();
  controller.start({ id: "same-user" });
  await tick();

  assert.equal(releases.length, 2);
  releases[0]({ id: "same-user", created: true });
  await tick();
  assert.equal(states.at(-1).status, "checking");

  releases[1]({ id: "same-user", created: false });
  await tick();
  assert.equal(states.at(-1).status, "ready");
  assert.equal(states.at(-1).created, false);
});
