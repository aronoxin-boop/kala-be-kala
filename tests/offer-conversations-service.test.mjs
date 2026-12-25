import test from "node:test";
import assert from "node:assert/strict";
import { createOfferConversationsService } from "../src/services/offer-conversations.js";

const offerId = "b1000000-0000-4000-8000-000000000001";
const conversationId = "c1000000-0000-4000-8000-000000000001";
const messageId = "d1000000-0000-4000-8000-000000000001";

function makeClient({
  user = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", is_anonymous: false },
  authError = null,
  rpcResult = { data: conversationId, error: null },
  messagesResult = { data: [], error: null },
} = {}) {
  const calls = [];
  const query = {
    select(columns) { calls.push({ select: columns }); return this; },
    eq(column, value) { calls.push({ eq: [column, value] }); return this; },
    order(column, options) { calls.push({ order: [column, options] }); return Promise.resolve(messagesResult); },
  };
  return {
    calls,
    auth: { async getUser() { return { data: { user }, error: authError }; } },
    async rpc(name, args) {
      calls.push({ rpc: name, args });
      if (name === "send_conversation_message") return { data: messageId, error: null };
      return rpcResult;
    },
    from(table) { calls.push({ from: table }); return query; },
  };
}

test("chat service requires a permanent account before opening a conversation", async () => {
  for (const user of [null, { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", is_anonymous: true }, { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }]) {
    const client = makeClient({ user });
    const service = createOfferConversationsService(client);
    await assert.rejects(service.open(offerId), (error) => error.code === "AUTH_REQUIRED");
    assert.equal(client.calls.length, 0);
  }
});

test("chat service propagates Auth lookup failures", async () => {
  const authError = new Error("Auth unavailable");
  const client = makeClient({ authError });
  const service = createOfferConversationsService(client);
  await assert.rejects(service.open(offerId), authError);
  assert.equal(client.calls.length, 0);
});

test("permanent user opens an offer conversation through the server RPC", async () => {
  const client = makeClient();
  const service = createOfferConversationsService(client);
  assert.equal(await service.open(offerId), conversationId);
  assert.deepEqual(client.calls, [{
    rpc: "open_offer_conversation",
    args: { p_offer_id: offerId },
  }]);
});

test("chat service rejects malformed offer IDs before RPC", async () => {
  const client = makeClient();
  const service = createOfferConversationsService(client);
  await assert.rejects(service.open("bad-id"), TypeError);
  assert.equal(client.calls.length, 0);
});

test("messages are read only through the membership-protected table query", async () => {
  const messages = [{ id: messageId, conversation_id: conversationId, body: "سلام" }];
  const client = makeClient({ messagesResult: { data: messages, error: null } });
  const service = createOfferConversationsService(client);
  assert.deepEqual(await service.listMessages(conversationId), messages);
  assert.deepEqual(client.calls, [
    { from: "messages" },
    { select: "id,conversation_id,sender_id,body,created_at" },
    { eq: ["conversation_id", conversationId] },
    { order: ["created_at", { ascending: true }] },
  ]);
});

test("anonymous users cannot read chat messages", async () => {
  const client = makeClient({ user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", is_anonymous: true } });
  const service = createOfferConversationsService(client);
  await assert.rejects(service.listMessages(conversationId), (error) => error.code === "AUTH_REQUIRED");
  assert.equal(client.calls.length, 0);
});

test("messages can be sent only through the server RPC and valid body length", async () => {
  const client = makeClient();
  const service = createOfferConversationsService(client);
  assert.equal(await service.send(conversationId, "  سلام  "), messageId);
  assert.deepEqual(client.calls, [{
    rpc: "send_conversation_message",
    args: { p_conversation_id: conversationId, p_body: "  سلام  " },
  }]);
});

test("chat service rejects blank and oversized messages before RPC", async () => {
  const client = makeClient();
  const service = createOfferConversationsService(client);
  await assert.rejects(service.send(conversationId, "   "), TypeError);
  await assert.rejects(service.send(conversationId, "x".repeat(2001)), TypeError);
  assert.equal(client.calls.length, 0);
});

test("chat service propagates server-side membership and rate-limit errors", async () => {
  const rpcError = Object.assign(new Error("Conversation is not available to this user"), { code: "42501" });
  const client = makeClient({ rpcResult: { data: null, error: rpcError } });
  const service = createOfferConversationsService(client);
  await assert.rejects(service.open(offerId), rpcError);
});
