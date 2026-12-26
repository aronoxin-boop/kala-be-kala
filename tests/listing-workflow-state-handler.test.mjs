import test from "node:test";
import assert from "node:assert/strict";
import { createListingWorkflowStateHandler } from "../src/app/listing-workflow-state-handler.js";

function element() {
  const attributes = {};
  return {
    disabled: false,
    hidden: false,
    textContent: "",
    attributes,
    setAttribute(name, value) { attributes[name] = value; },
    addEventListener(name, callback) { this[`on${name}`] = callback; },
  };
}

test("renders each controller state and forwards only the safe view model", () => {
  const submitButton = element();
  const statusElement = element();
  const retryButton = element();
  const observed = [];
  const handle = createListingWorkflowStateHandler({
    submitButton, statusElement, retryButton,
    onRetry() {},
    onState: view => observed.push(view),
  });

  const view = handle({
    status: "uploading-media",
    uploadedCount: 2,
    remainingCount: 1,
    message: "must not be displayed",
  });

  assert.equal(submitButton.disabled, true);
  assert.equal(statusElement.textContent, "در حال بارگذاری رسانه‌ها…");
  assert.deepEqual(view.counts, { uploadedCount: 2, remainingCount: 1 });
  assert.equal(observed.length, 1);
  assert.equal(observed[0], view);
  assert.equal(Object.hasOwn(view, "message"), true);
  assert.doesNotMatch(JSON.stringify(view), /must not be displayed/);
});

test("observer exceptions do not escape into the submission controller", () => {
  const handle = createListingWorkflowStateHandler({
    submitButton: element(),
    statusElement: element(),
    onState() { throw new Error("observer failure"); },
  });

  assert.doesNotThrow(() => handle({ status: "saved" }));
});

test("retry control is exposed only for partial media failure", () => {
  const retryButton = element();
  const handle = createListingWorkflowStateHandler({
    submitButton: element(),
    statusElement: element(),
    retryButton,
    onRetry() {},
  });

  handle({ status: "media-pending", uploadedCount: 1, remainingCount: 2 });
  assert.equal(retryButton.hidden, false);
  assert.equal(retryButton.disabled, false);

  handle({ status: "saved" });
  assert.equal(retryButton.hidden, true);
  assert.equal(retryButton.disabled, true);
});

test("requires injected UI nodes and validates observer", () => {
  assert.throws(() => createListingWorkflowStateHandler(), /required/);
  assert.throws(() => createListingWorkflowStateHandler({
    submitButton: element(), statusElement: element(), onState: true,
  }), /function/);
});


test("retry button invokes the injected retry action", async () => {
  let retries = 0;
  const retryButton = element();
  createListingWorkflowStateHandler({
    submitButton: element(),
    statusElement: element(),
    retryButton,
    onRetry() { retries += 1; },
  });
  retryButton.onclick();
  await Promise.resolve();
  assert.equal(retries, 1);
});

test("does not expose a retry button without a retry action", () => {
  assert.throws(() => createListingWorkflowStateHandler({
    submitButton: element(),
    statusElement: element(),
    retryButton: element(),
  }), /retry callback/);
});
