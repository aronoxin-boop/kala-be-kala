import test from "node:test";
import assert from "node:assert/strict";
import { createListingMediaRuntime } from "../src/app/listing-media-runtime.js";

const ownerId = "11111111-1111-4111-8111-111111111111";

function makeClient() {
  return {
    auth: {
      async getUser() { return { data: { user: { id: ownerId, is_anonymous: false } }, error: null }; },
      async signInWithOAuth() { return { data: null, error: null }; },
      async signInWithOtp() { return { data: null, error: null }; },
      async verifyOtp() { return { data: null, error: null }; },
      async signOut() { return { error: null }; },
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
    },
    functions: { async invoke() { return { data: null, error: null }; } },
    storage: { from() { return { async upload() { return { data: null, error: null }; } }; } },
    rpc() { return Promise.resolve({ data: null, error: null }); },
  };
}

test("composes the account-scoped recovery journal, media service and listing workflow", () => {
  const recoveryStore = {
    available: true,
    async ensure() { return null; },
    async update() { return null; },
  };
  const runtime = createListingMediaRuntime({
    client: makeClient(),
    ownerId,
    recoveryStore,
    onState() {},
  });
  assert.equal(runtime.ownerId, ownerId);
  assert.equal(runtime.recoveryStore, recoveryStore);
  assert.equal(typeof runtime.mediaService.uploadForDraft, "function");
  assert.equal(typeof runtime.workflow.submit, "function");
  assert.equal(typeof runtime.workflow.recoverDraft, "function");
});

test("does not construct a runtime for anonymous or malformed owner identity", () => {
  assert.throws(() => createListingMediaRuntime({
    client: makeClient(), ownerId: "anonymous", onState() {},
  }), /permanent account UUID/);
});

test("fails closed when durable recovery storage is unavailable", () => {
  assert.throws(() => createListingMediaRuntime({
    client: makeClient(),
    ownerId,
    recoveryStore: { available: false },
    onState() {},
  }), /Durable local media recovery storage/);
});
