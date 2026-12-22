import test from "node:test";
import assert from "node:assert/strict";
import { createProtectedRouteGuard } from "../src/app/protected-route-guard.js";

test("denies anonymous access and invokes the sign-in callback", async () => {
  let prompted = 0;
  const guard = createProtectedRouteGuard({
    authService: { async getCurrentUser() { return null; } },
    onUnauthenticated() { prompted++; },
  });
  assert.deepEqual(await guard.authorize(), { allowed: false, user: null });
  assert.equal(prompted, 1);
});

test("authorizes only the user returned by Supabase Auth", async () => {
  const user = { id: "verified-user" };
  const guard = createProtectedRouteGuard({
    authService: { async getCurrentUser() { return user; } },
  });
  assert.deepEqual(await guard.authorize(), { allowed: true, user });
});

test("does not execute a protected action for anonymous users", async () => {
  let executed = false;
  const guard = createProtectedRouteGuard({
    authService: { async getCurrentUser() { return null; } },
  });
  assert.deepEqual(await guard.run(() => { executed = true; }), {
    allowed: false,
    value: undefined,
  });
  assert.equal(executed, false);
});

test("executes protected actions after verifying the current user", async () => {
  const guard = createProtectedRouteGuard({
    authService: { async getCurrentUser() { return { id: "verified-user" }; } },
  });
  assert.deepEqual(await guard.run(value => value.toUpperCase(), "ok"), {
    allowed: true,
    value: "OK",
  });
});

test("propagates Auth errors instead of granting access", async () => {
  const guard = createProtectedRouteGuard({
    authService: { async getCurrentUser() { throw new Error("Auth unavailable"); } },
  });
  await assert.rejects(() => guard.authorize(), /Auth unavailable/);
});

test("rejects invalid dependencies", () => {
  assert.throws(() => createProtectedRouteGuard({}), /Auth service/);
  assert.throws(() => createProtectedRouteGuard({
    authService: { async getCurrentUser() { return null; } },
    onUnauthenticated: true,
  }), /onUnauthenticated/);
});
