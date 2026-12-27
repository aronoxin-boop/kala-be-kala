import test from "node:test";
import assert from "node:assert/strict";
import { createContentReportController } from "../src/app/content-report-controller.js";

const targetId = "b2000000-0000-4000-8000-000000000001";
function setup({ error = null } = {}) {
  const calls = [];
  const reportService = { async submit(input) { calls.push(input); if (error) throw error; return "e2000000-0000-4000-8000-000000000001"; } };
  const states = [];
  const controller = createContentReportController({ reportService, onState: state => states.push(state.status) });
  return { controller, calls, states };
}
test("opens only supported UUID report targets", () => {
  const { controller } = setup();
  assert.equal(controller.open({ targetKind: "listing", targetId }), true);
  assert.equal(controller.getState().target.targetKind, "listing");
  assert.equal(controller.open({ targetKind: "profile", targetId }), false);
  assert.equal(controller.open({ targetKind: "message", targetId: "bad" }), false);
});
test("submits a trimmed, bounded report and publishes success", async () => {
  const { controller, calls, states } = setup();
  controller.open({ targetKind: "message", targetId });
  assert.equal(await controller.submit({ reasonCode: "unwanted_sexual_message", details: "  بررسی شود  " }), true);
  assert.deepEqual(calls, [{ targetKind: "message", targetId, reasonCode: "unwanted_sexual_message", details: "بررسی شود" }]);
  assert.deepEqual(states, ["open", "submitting", "success"]);
});
test("requires a reason and bounds detail length before service call", async () => {
  const { controller, calls } = setup();
  controller.open({ targetKind: "listing", targetId });
  assert.equal(await controller.submit({ reasonCode: "made_up" }), false);
  assert.equal(await controller.submit({ reasonCode: "other", details: "x".repeat(1001) }), false);
  assert.equal(calls.length, 0);
});
test("shows a sign-in message for permanent-account requirement", async () => {
  const { controller } = setup({ error: Object.assign(new Error("auth"), { code: "AUTH_REQUIRED" }) });
  controller.open({ targetKind: "listing", targetId });
  assert.equal(await controller.submit({ reasonCode: "other" }), false);
  assert.equal(controller.getState().status, "auth");
  assert.match(controller.getState().message, /وارد یک حساب کاربری واقعی/);
});
test("does not expose raw backend errors", async () => {
  const { controller } = setup({ error: new Error("private SQL details") });
  controller.open({ targetKind: "listing", targetId });
  await controller.submit({ reasonCode: "other" });
  assert.equal(controller.getState().message.includes("private SQL"), false);
});
test("prevents closing while submitting and ignores work after disposal", async () => {
  let finish;
  const reportService = { submit: () => new Promise(resolve => { finish = resolve; }) };
  const controller = createContentReportController({ reportService });
  controller.open({ targetKind: "listing", targetId });
  const pending = controller.submit({ reasonCode: "other" });
  assert.equal(controller.close(), false);
  controller.dispose();
  finish("ok");
  assert.equal(await pending, false);
});
