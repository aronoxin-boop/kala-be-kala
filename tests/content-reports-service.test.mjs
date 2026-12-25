import test from "node:test";
import assert from "node:assert/strict";
import { createContentReportsService } from "../src/services/content-reports.js";

const targetId = "b2000000-0000-4000-8000-000000000001";
const reportId = "e2000000-0000-4000-8000-000000000001";

function makeClient({
  user = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", is_anonymous: false },
  authError = null,
  rpcResult = { data: reportId, error: null },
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

test("content report service requires a permanent account", async () => {
  for (const user of [null, { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", is_anonymous: true }, { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }]) {
    const client = makeClient({ user });
    const service = createContentReportsService(client);
    await assert.rejects(service.submit({
      targetKind: "message", targetId, reasonCode: "unwanted_sexual_message",
    }), (error) => error.code === "AUTH_REQUIRED");
    assert.equal(client.calls.length, 0);
  }
});

test("report submission sends only the selected message or listing and a valid reason", async () => {
  const client = makeClient();
  const service = createContentReportsService(client);
  assert.equal(await service.submit({
    targetKind: "message",
    targetId,
    reasonCode: "fetish_or_sexualized_exchange",
    details: "  لطفاً زمینه پیام بررسی شود.  ",
  }), reportId);
  assert.deepEqual(client.calls, [{
    name: "submit_content_report",
    args: {
      p_target_kind: "message",
      p_target_id: targetId,
      p_reason_code: "fetish_or_sexualized_exchange",
      p_details: "لطفاً زمینه پیام بررسی شود.",
    },
  }]);
});

test("invalid report targets and reasons are rejected before RPC", async () => {
  const client = makeClient();
  const service = createContentReportsService(client);
  await assert.rejects(service.submit({ targetKind: "profile", targetId, reasonCode: "other" }), TypeError);
  await assert.rejects(service.submit({ targetKind: "listing", targetId: "bad", reasonCode: "other" }), TypeError);
  await assert.rejects(service.submit({ targetKind: "listing", targetId, reasonCode: "invented_reason" }), TypeError);
  assert.equal(client.calls.length, 0);
});

test("report details are length-limited before RPC", async () => {
  const client = makeClient();
  const service = createContentReportsService(client);
  await assert.rejects(service.submit({
    targetKind: "listing", targetId, reasonCode: "sexualized_listing", details: "x".repeat(1001),
  }), TypeError);
  assert.equal(client.calls.length, 0);
});

test("Auth lookup failures are propagated without submitting a report", async () => {
  const authError = new Error("Auth unavailable");
  const client = makeClient({ authError });
  const service = createContentReportsService(client);
  await assert.rejects(service.submit({
    targetKind: "listing", targetId, reasonCode: "sexualized_listing",
  }), authError);
  assert.equal(client.calls.length, 0);
});

test("report history is retrieved through the reporter-scoped RPC", async () => {
  const rows = [{ report_id: reportId, status: "pending", reason_code: "sexualized_listing" }];
  const client = makeClient({ rpcResult: { data: rows, error: null } });
  const service = createContentReportsService(client);
  assert.deepEqual(await service.listMine(), rows);
  assert.deepEqual(client.calls, [{ name: "list_my_content_reports", args: undefined }]);
});

test("server-side report rate limits and authorization errors are propagated", async () => {
  const rpcError = Object.assign(new Error("Content report rate limit exceeded"), { code: "P0001" });
  const client = makeClient({ rpcResult: { data: null, error: rpcError } });
  const service = createContentReportsService(client);
  await assert.rejects(service.submit({
    targetKind: "listing", targetId, reasonCode: "other",
  }), rpcError);
});
