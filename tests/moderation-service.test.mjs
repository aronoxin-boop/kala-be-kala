import test from "node:test";
import assert from "node:assert/strict";
import { createModerationService } from "../src/services/moderation.js";

const reportId = "e2000000-0000-4000-8000-000000000001";
const targetId = "b2000000-0000-4000-8000-000000000001";
const reporterId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const reportedUserId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function makeClient({
  user = { id: reporterId, is_anonymous: false },
  authError = null,
  rpcResult = { data: [], error: null },
} = {}) {
  const calls = [];
  return {
    calls,
    auth: { async getUser() { return { data: { user }, error: authError }; } },
    async rpc(name, args) {
      calls.push({ name, args });
      return rpcResult;
    },
  };
}

const queueRow = {
  report_id: reportId,
  reporter_id: reporterId,
  target_kind: "message",
  target_id: targetId,
  reported_user_id: reportedUserId,
  reason_code: "unwanted_sexual_message",
  details: "لطفاً بررسی شود.",
  context_snapshot: { message_body: "متن گزارش‌شده" },
  priority: "high",
  status: "pending",
  created_at: "2026-12-27T12:00:00.000Z",
};

test("moderation service requires a permanent authenticated account", async () => {
  for (const user of [null, { id: reporterId, is_anonymous: true }, { id: reporterId }]) {
    const client = makeClient({ user });
    const service = createModerationService(client);
    await assert.rejects(service.listQueue(), error => error.code === "AUTH_REQUIRED");
    await assert.rejects(service.resolve({ reportId, action: "dismiss" }), error => error.code === "AUTH_REQUIRED");
    assert.equal(client.calls.length, 0);
  }
});

test("moderation queue calls the protected server RPC and normalizes rows", async () => {
  const client = makeClient({ rpcResult: { data: [queueRow], error: null } });
  const service = createModerationService(client);
  const rows = await service.listQueue({ limit: 25 });
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    reportId, reporterId, targetKind: "message", targetId, reportedUserId,
    reasonCode: "unwanted_sexual_message", details: "لطفاً بررسی شود.",
    context: { message_body: "متن گزارش‌شده" }, priority: "high",
    status: "pending", createdAt: queueRow.created_at,
  });
  assert.equal(Object.isFrozen(rows), true);
  assert.equal(Object.isFrozen(rows[0]), true);
  assert.deepEqual(client.calls, [{
    name: "get_moderation_report_queue",
    args: { p_limit: 25 },
  }]);
});

test("queue limits are validated before authentication or RPC", async () => {
  const client = makeClient();
  const service = createModerationService(client);
  for (const limit of [0, -1, 101, 1.5, "10"]) {
    await assert.rejects(service.listQueue({ limit }), TypeError);
  }
  assert.equal(client.calls.length, 0);
});

test("malformed moderation queue rows are rejected", async () => {
  for (const row of [
    { ...queueRow, report_id: "bad" },
    { ...queueRow, target_kind: "profile" },
    { ...queueRow, target_id: "bad" },
    { ...queueRow, priority: "critical" },
    { ...queueRow, status: "resolved" },
    { ...queueRow, context_snapshot: [] },
  ]) {
    const service = createModerationService(makeClient({ rpcResult: { data: [row], error: null } }));
    await assert.rejects(service.listQueue(), TypeError);
  }
});

test("moderator decisions send only validated, normalized arguments", async () => {
  const client = makeClient({ rpcResult: { data: true, error: null } });
  const service = createModerationService(client);
  assert.equal(await service.resolve({
    reportId, action: "restrict_chat", note: "  بررسی و محدودیت موقت  ", restrictionHours: 48,
  }), true);
  assert.deepEqual(client.calls, [{
    name: "resolve_content_report",
    args: {
      p_report_id: reportId,
      p_action: "restrict_chat",
      p_note: "بررسی و محدودیت موقت",
      p_restriction_hours: 48,
    },
  }]);
});

test("invalid moderator actions, identifiers, notes and durations are rejected before RPC", async () => {
  const client = makeClient();
  const service = createModerationService(client);
  await assert.rejects(service.resolve({ reportId: "bad", action: "dismiss" }), TypeError);
  await assert.rejects(service.resolve({ reportId, action: "make_admin" }), TypeError);
  await assert.rejects(service.resolve({ reportId, action: "dismiss", note: "x".repeat(1001) }), TypeError);
  await assert.rejects(service.resolve({ reportId, action: "restrict_chat", restrictionHours: 0 }), TypeError);
  await assert.rejects(service.resolve({ reportId, action: "restrict_chat", restrictionHours: 721 }), TypeError);
  assert.equal(client.calls.length, 0);
});

test("non-restriction decisions use the server default duration", async () => {
  const client = makeClient({ rpcResult: { data: true, error: null } });
  const service = createModerationService(client);
  await service.resolve({ reportId, action: "dismiss", note: "  گزارش تأیید نشد  " });
  assert.deepEqual(client.calls[0], {
    name: "resolve_content_report",
    args: {
      p_report_id: reportId,
      p_action: "dismiss",
      p_note: "گزارش تأیید نشد",
      p_restriction_hours: 24,
    },
  });
});

test("authorization and database failures are propagated without masking", async () => {
  const rpcError = Object.assign(new Error("Moderator access required"), { code: "42501" });
  const client = makeClient({ rpcResult: { data: null, error: rpcError } });
  const service = createModerationService(client);
  await assert.rejects(service.listQueue(), rpcError);
});

test("unexpected false or null moderation results are not reported as success", async () => {
  for (const data of [false, null, 0, "true"]) {
    const service = createModerationService(makeClient({ rpcResult: { data, error: null } }));
    await assert.rejects(service.resolve({ reportId, action: "dismiss" }), TypeError);
  }
});
