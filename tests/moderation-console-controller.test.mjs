import test from "node:test";
import assert from "node:assert/strict";
import { createModerationConsoleController } from "../src/app/moderation-console-controller.js";

const rowA = Object.freeze({ reportId: "report-a", priority: "urgent" });
const rowB = Object.freeze({ reportId: "report-b", priority: "normal" });

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test("moderation console loads and publishes immutable queue state", async () => {
  const states = [];
  const controller = createModerationConsoleController({
    moderationService: { async listQueue() { return [rowA, rowB]; }, async resolve() {} },
    onState(state) { states.push(state); },
  });
  assert.equal(await controller.load(), true);
  assert.equal(controller.getState().status, "ready");
  assert.deepEqual(controller.getState().reports, [rowA, rowB]);
  assert.equal(Object.isFrozen(controller.getState()), true);
  assert.equal(Object.isFrozen(controller.getState().reports), true);
  assert.deepEqual(states.map(state => state.status), ["loading", "ready"]);
});

test("empty queue has a distinct state", async () => {
  const controller = createModerationConsoleController({
    moderationService: { async listQueue() { return []; }, async resolve() {} },
  });
  assert.equal(await controller.load(), true);
  assert.equal(controller.getState().status, "empty");
});

test("concurrent loads are ignored while a queue request is active", async () => {
  const pending = deferred();
  let calls = 0;
  const controller = createModerationConsoleController({
    moderationService: { listQueue() { calls++; return pending.promise; }, async resolve() {} },
  });
  const first = controller.load();
  assert.equal(await controller.load(), false);
  assert.equal(calls, 1);
  pending.resolve([rowA]);
  assert.equal(await first, true);
});

test("a successful decision removes only the resolved report", async () => {
  const decisions = [];
  const controller = createModerationConsoleController({
    moderationService: {
      async listQueue() { return [rowA, rowB]; },
      async resolve(input) { decisions.push(input); },
    },
  });
  await controller.load();
  assert.equal(await controller.resolve({ reportId: "report-a", action: "dismiss" }), true);
  assert.deepEqual(decisions, [{ reportId: "report-a", action: "dismiss" }]);
  assert.deepEqual(controller.getState().reports, [rowB]);
  assert.equal(controller.getState().status, "ready");
});

test("unknown report IDs and concurrent decisions do not reach the service", async () => {
  const pending = deferred();
  let calls = 0;
  const controller = createModerationConsoleController({
    moderationService: {
      async listQueue() { return [rowA]; },
      resolve() { calls++; return pending.promise; },
    },
  });
  await controller.load();
  assert.equal(await controller.resolve({ reportId: "missing", action: "dismiss" }), false);
  const first = controller.resolve({ reportId: "report-a", action: "dismiss" });
  assert.equal(await controller.resolve({ reportId: "report-a", action: "dismiss" }), false);
  assert.equal(calls, 1);
  pending.resolve(true);
  assert.equal(await first, true);
});

test("service failures produce generic UI errors without exposing backend details", async () => {
  const controller = createModerationConsoleController({
    moderationService: {
      async listQueue() { throw new Error("private backend stack trace"); },
      async resolve() { throw new Error("private backend stack trace"); },
    },
  });
  assert.equal(await controller.load(), false);
  assert.equal(controller.getState().status, "error");
  assert.doesNotMatch(controller.getState().message, /private backend/);
});

test("a failed decision preserves the report for retry", async () => {
  const controller = createModerationConsoleController({
    moderationService: {
      async listQueue() { return [rowA]; },
      async resolve() { throw new Error("denied"); },
    },
  });
  await controller.load();
  assert.equal(await controller.resolve({ reportId: "report-a", action: "dismiss" }), false);
  assert.deepEqual(controller.getState().reports, [rowA]);
  assert.equal(controller.getState().status, "error");
});

test("dispose prevents pending requests from publishing stale data", async () => {
  const pending = deferred();
  const states = [];
  const controller = createModerationConsoleController({
    moderationService: { listQueue() { return pending.promise; }, async resolve() {} },
    onState(state) { states.push(state); },
  });
  const first = controller.load();
  controller.dispose();
  pending.resolve([rowA]);
  assert.equal(await first, false);
  assert.equal(states.length, 1);
  assert.equal(controller.getState().reports.length, 0);
});
