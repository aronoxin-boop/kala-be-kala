import test from "node:test";
import assert from "node:assert/strict";
import { mountModerationConsoleView } from "../src/app/moderation-console-view.js";

class FakeElement {
  constructor(tag, ownerDocument) {
    this.tagName = tag;
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.listeners = new Map();
    this.attributes = new Map();
    this.textContent = "";
    this.value = "";
    this.hidden = false;
    this.disabled = false;
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  addEventListener(type, fn) { this.listeners.set(type, fn); }
  removeEventListener(type, fn) { if (this.listeners.get(type) === fn) this.listeners.delete(type); }
  focus() { this.focused = true; }
  dispatch(type, extra = {}) { return this.listeners.get(type)?.({ preventDefault() {}, ...extra }); }
  get innerHTML() { throw new Error("innerHTML must never be read"); }
  set innerHTML(_) { throw new Error("innerHTML must never be written"); }
}
class FakeDocument {
  createElement(tag) { return new FakeElement(tag, this); }
  createDocumentFragment() { return new FakeElement("#fragment", this); }
}
function flatten(node) {
  return [node, ...(node.children ?? []).flatMap(flatten)];
}
function setup({ targetKind = "message" } = {}) {
  const documentRef = new FakeDocument();
  const root = new FakeElement("main", documentRef);
  const report = Object.freeze({
    reportId: "11111111-1111-4111-8111-111111111111",
    targetKind,
    reportedUserId: "22222222-2222-4222-8222-222222222222",
    reasonCode: "unwanted_sexual_message",
    priority: "high",
    status: "pending",
    createdAt: "2026-12-27T12:00:00Z",
    details: "<img src=x onerror=alert(1)>",
    context: Object.freeze({ message_body: "<script>unsafe()</script>" }),
  });
  const listeners = new Set();
  const calls = [];
  let state = { status: "ready", message: "گزارش‌ها بارگذاری شدند.", reports: [report], activeReportId: null };
  const controller = {
    getState: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    async load() { calls.push(["load"]); return true; },
    async resolve(input) { calls.push(["resolve", input]); return true; },
    emit(next) { state = next; for (const fn of listeners) fn(state); },
  };
  return { documentRef, root, report, controller, calls };
}

test("renders report evidence as text and never parses untrusted HTML", () => {
  const { root, controller, report } = setup();
  const view = mountModerationConsoleView({ root, controller });
  const nodes = flatten(root);
  assert.ok(nodes.some(node => node.textContent === report.details));
  assert.ok(nodes.some(node => node.textContent === "<script>unsafe()</script>"));
  assert.equal(nodes.some(node => node.tagName === "script" || node.tagName === "img"), false);
  assert.equal(root.attributes.get("dir"), "rtl");
  view.destroy();
});

test("shows restriction duration only for the restrict-chat decision", () => {
  const { root, controller } = setup();
  const view = mountModerationConsoleView({ root, controller });
  const nodes = flatten(root);
  const action = nodes.find(node => node.tagName === "select");
  const hours = nodes.find(node => node.tagName === "input");
  assert.ok(hours.hidden);
  action.value = "restrict_chat";
  action.dispatch("change");
  assert.equal(hours.hidden, false);
  assert.equal(hours.required, true);
  view.destroy();
});

test("disables decisions that do not match the report target", () => {
  const { root, controller } = setup();
  const view = mountModerationConsoleView({ root, controller });
  const action = flatten(root).find(node => node.tagName === "select");
  const options = action.children;
  assert.equal(options.find(node => node.value === "hide_listing").disabled, true);
  assert.equal(options.find(node => node.value === "hide_message").disabled, false);
  assert.equal(options.find(node => node.value === "restrict_chat").disabled, false);
  view.destroy();
});

test("listing reports cannot trigger chat restrictions", () => {
  const { root, controller } = setup({ targetKind: "listing" });
  const view = mountModerationConsoleView({ root, controller });
  const action = flatten(root).find(node => node.tagName === "select");
  assert.equal(action.children.find(node => node.value === "restrict_chat").disabled, true);
  assert.equal(action.children.find(node => node.value === "hide_listing").disabled, false);
  assert.equal(action.children.find(node => node.value === "hide_message").disabled, true);
  view.destroy();
});

test("submits a validated decision through the controller", () => {
  const { root, controller, calls, report } = setup();
  const view = mountModerationConsoleView({ root, controller });
  const nodes = flatten(root);
  const action = nodes.find(node => node.tagName === "select");
  const note = nodes.find(node => node.tagName === "textarea");
  const form = nodes.find(node => node.tagName === "form");
  action.value = "hide_message";
  note.value = "  بررسی شد  ";
  form.dispatch("submit");
  assert.deepEqual(calls, [["resolve", {
    reportId: report.reportId,
    action: "hide_message",
    note: "بررسی شد",
    restrictionHours: 24,
  }]]);
  view.destroy();
});

test("rejects an invalid restriction duration before calling the controller", () => {
  const { root, controller, calls } = setup();
  const view = mountModerationConsoleView({ root, controller });
  const nodes = flatten(root);
  const action = nodes.find(node => node.tagName === "select");
  const hours = nodes.find(node => node.tagName === "input");
  const form = nodes.find(node => node.tagName === "form");
  action.value = "restrict_chat";
  action.dispatch("change");
  hours.value = "721";
  form.dispatch("submit");
  assert.equal(calls.some(call => call[0] === "resolve"), false);
  assert.equal(hours.attributes.get("aria-invalid"), "true");
  assert.equal(hours.focused, true);
  view.destroy();
});

test("automatically loads an idle controller and unsubscribes on destroy", () => {
  const { root, controller, calls } = setup();
  controller.getState = () => ({ status: "idle", message: "در انتظار", reports: [], activeReportId: null });
  const view = mountModerationConsoleView({ root, controller });
  assert.deepEqual(calls, [["load"]]);
  view.destroy();
  assert.equal(root.children.length, 0);
});
