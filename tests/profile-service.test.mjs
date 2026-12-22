import test from "node:test";
import assert from "node:assert/strict";
import { createProfileService } from "../src/services/profiles.js";

function fakeClient({ user, authError = null, insertError = null } = {}) {
  const calls = [];
  const client = {
    auth: {
      async getUser() {
        calls.push(["getUser"]);
        return { data: { user: user ?? { id: "verified-user", user_metadata: { full_name: "کاربر آزمایشی" } } }, error: authError };
      },
    },
    from(table) {
      calls.push(["from", table]);
      return {
        insert(row) {
          calls.push(["insert", row]);
          return Promise.resolve({ error: insertError });
        },
      };
    },
  };
  return { client, calls };
}

test("derives profile identity from verified Auth user and metadata", async () => {
  const { client, calls } = fakeClient();
  const result = await createProfileService(client).ensureCurrentUserProfile();
  assert.deepEqual(result, { id: "verified-user", created: true });
  assert.deepEqual(calls, [
    ["getUser"],
    ["from", "profiles"],
    ["insert", { id: "verified-user", display_name: "کاربر آزمایشی" }],
  ]);
});

test("never accepts a caller-supplied user id", async () => {
  const { client, calls } = fakeClient();
  await createProfileService(client).ensureCurrentUserProfile({
    id: "attacker-id",
    displayName: "نام دلخواه",
  });
  assert.deepEqual(calls.at(-1), ["insert", {
    id: "verified-user",
    display_name: "نام دلخواه",
  }]);
});

test("rejects unauthenticated users", async () => {
  const { client, calls } = fakeClient({ user: null });
  await assert.rejects(
    () => createProfileService(client).ensureCurrentUserProfile(),
    /ابتدا وارد حساب/,
  );
  assert.equal(calls.length, 1);
});

test("requires a valid display name", async () => {
  const { client, calls } = fakeClient({ user: { id: "verified-user", user_metadata: {} } });
  await assert.rejects(
    () => createProfileService(client).ensureCurrentUserProfile(),
    /نام نمایشی/,
  );
  assert.equal(calls.length, 1);
});

test("treats a concurrent existing profile as success without changing it", async () => {
  const { client } = fakeClient({ insertError: { code: "23505", message: "duplicate key" } });
  assert.deepEqual(
    await createProfileService(client).ensureCurrentUserProfile(),
    { id: "verified-user", created: false },
  );
});

test("propagates Auth and database errors", async () => {
  const { client: authClient } = fakeClient({ authError: new Error("Auth unavailable") });
  await assert.rejects(() => createProfileService(authClient).ensureCurrentUserProfile(), /Auth unavailable/);

  const { client: dbClient } = fakeClient({ insertError: { code: "42501", message: "RLS denied" } });
  await assert.rejects(
    () => createProfileService(dbClient).ensureCurrentUserProfile(),
    error => error.code === "42501",
  );
});

test("rejects invalid client", () => {
  assert.throws(() => createProfileService({}), /authenticated Supabase client/);
});
