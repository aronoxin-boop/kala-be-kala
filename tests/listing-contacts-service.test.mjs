import test from "node:test";
import assert from "node:assert/strict";
import { createListingContactsService } from "../src/services/listing-contacts.js";

const listingId = "a1000000-0000-4000-8000-000000000001";
const phone = "+989121234567";

function makeClient({ user = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", is_anonymous: false }, authError = null, rpcResult = { data: phone, error: null } } = {}) {
  const calls = [];
  return {
    calls,
    auth: {
      async getUser() {
        return { data: { user }, error: authError };
      },
    },
    async rpc(name, args) {
      calls.push({ name, args });
      return rpcResult;
    },
  };
}

test("contact service requires a permanent authenticated account before revealing a number", async () => {
  for (const user of [null, { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", is_anonymous: true }, { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }]) {
    const client = makeClient({ user });
    const service = createListingContactsService(client);
    await assert.rejects(service.reveal(listingId), (error) => error.code === "AUTH_REQUIRED");
    assert.equal(client.calls.length, 0);
  }
});

test("contact service does not call RPC when Auth lookup fails", async () => {
  const authError = new Error("Auth unavailable");
  const client = makeClient({ authError });
  const service = createListingContactsService(client);
  await assert.rejects(service.reveal(listingId), authError);
  assert.equal(client.calls.length, 0);
});

test("permanent user can reveal one listing contact through the dedicated RPC", async () => {
  const client = makeClient();
  const service = createListingContactsService(client);
  assert.equal(await service.reveal(listingId), phone);
  assert.deepEqual(client.calls, [{
    name: "get_listing_contact",
    args: { p_listing_id: listingId },
  }]);
});

test("missing contact is represented by null, not an invented number", async () => {
  const client = makeClient({ rpcResult: { data: null, error: null } });
  const service = createListingContactsService(client);
  assert.equal(await service.reveal(listingId), null);
});

test("contact service rejects malformed listing IDs before network access", async () => {
  const client = makeClient();
  const service = createListingContactsService(client);
  await assert.rejects(service.reveal("not-a-uuid"), TypeError);
  assert.equal(client.calls.length, 0);
});

test("contact owner can save or clear a normalized E.164 number through RPC", async () => {
  const client = makeClient({ rpcResult: { data: true, error: null } });
  const service = createListingContactsService(client);
  assert.equal(await service.set(listingId, phone), true);
  assert.equal(await service.set(listingId, null), true);
  assert.deepEqual(client.calls, [
    { name: "set_listing_contact", args: { p_listing_id: listingId, p_phone_e164: phone } },
    { name: "set_listing_contact", args: { p_listing_id: listingId, p_phone_e164: null } },
  ]);
});

test("contact service rejects local-format phone numbers before RPC", async () => {
  const client = makeClient();
  const service = createListingContactsService(client);
  await assert.rejects(service.set(listingId, "09121234567"), TypeError);
  assert.equal(client.calls.length, 0);
});

test("contact service propagates server authorization and rate-limit errors", async () => {
  const rpcError = Object.assign(new Error("Contact reveal rate limit exceeded"), { code: "P0001" });
  const client = makeClient({ rpcResult: { data: null, error: rpcError } });
  const service = createListingContactsService(client);
  await assert.rejects(service.reveal(listingId), rpcError);
});
