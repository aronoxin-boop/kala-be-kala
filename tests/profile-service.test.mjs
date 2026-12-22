import test from "node:test";
import assert from "node:assert/strict";
import { createProfileService } from "../src/services/profiles.js";

function fakeClient({
  user = { id: "verified-user", user_metadata: { full_name: "کاربر آزمایشی" } },
  authError = null,
  insertError = null,
  existingProfile = null,
  selectError = null,
} = {}) {
  const calls = [];
  const client = {
    auth: {
      async getUser() {
        calls.push(["getUser"]);
        return { data: { user }, error: authError };
      },
    },
    from(table) {
      calls.push(["from", table]);
      return {
        select(columns) {
          calls.push(["select", columns]);
          return {
            eq(column, value) {
              calls.push(["eq", column, value]);
              return {
                async maybeSingle() {
                  calls.push(["maybeSingle"]);
                  return { data: existingProfile, error: selectError };
                },
              };
            },
          };
        },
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
    ["select", "id"],
    ["eq", "id", "verified-user"],
    ["maybeSingle"],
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

test("rejects a session switch before creating another user's profile", async () => {
  const { client, calls } = fakeClient();
  await assert.rejects(
    () => createProfileService(client).ensureCurrentUserProfile({
      expectedUserId: "different-user",
      displayName: "نام دلخواه",
    }),
    /حساب کاربری تغییر کرده است/,
  );
  assert.equal(calls.some(call => call[0] === "insert"), false);
});

test("requires a valid display name", async () => {
  const { client, calls } = fakeClient({ user: { id: "verified-user", user_metadata: {} } });
  await assert.rejects(
    () => createProfileService(client).ensureCurrentUserProfile(),
    /نام نمایشی/,
  );
  assert.equal(calls.length, 5);
});

test("returns an existing profile without requiring a new display name", async () => {
  const { client, calls } = fakeClient({
    user: { id: "verified-user", user_metadata: {} },
    existingProfile: { id: "verified-user" },
  });
  assert.deepEqual(
    await createProfileService(client).ensureCurrentUserProfile(),
    { id: "verified-user", created: false },
  );
  assert.equal(calls.some(call => call[0] === "insert"), false);
});

test("propagates profile lookup errors", async () => {
  const { client } = fakeClient({ selectError: { code: "42501", message: "RLS denied" } });
  await assert.rejects(
    () => createProfileService(client).ensureCurrentUserProfile(),
    error => error.code === "42501",
  );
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
