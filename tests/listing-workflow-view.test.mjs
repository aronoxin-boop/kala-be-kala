import test from "node:test";
import assert from "node:assert/strict";
import {
  getListingWorkflowPresentation,
  renderListingWorkflowState,
} from "../src/app/listing-workflow-view.js";

function element() {
  const attributes = {};
  return {
    disabled: false,
    hidden: false,
    textContent: "",
    attributes,
    setAttribute(name, value) { attributes[name] = value; },
  };
}

test("maps known states to safe messages without exposing backend details", () => {
  const view = getListingWorkflowPresentation({
    status: "error",
    message: "private database detail",
    error: new Error("secret"),
    draftId: "draft-id",
  });
  assert.equal(view.status, "error");
  assert.match(view.message, /ذخیره پیش‌نویس انجام نشد/);
  assert.doesNotMatch(JSON.stringify(view), /private database detail|secret/);
  assert.equal(view.draftId, "draft-id");
});

test("marks only active network phases as busy", () => {
  for (const status of ["saving-draft", "uploading-media", "recovering-draft"]) {
    assert.equal(getListingWorkflowPresentation({ status }).busy, true);
  }
  assert.equal(getListingWorkflowPresentation({ status: "saved" }).busy, false);
  assert.equal(getListingWorkflowPresentation({ status: "media-pending" }).busy, false);
});

test("only media-pending is retryable and saved states remain explicitly unpublished", () => {
  const pending = getListingWorkflowPresentation({
    status: "media-pending",
    uploadedCount: 3,
    remainingCount: 2,
  });
  assert.equal(pending.retryable, true);
  assert.equal(pending.unpublished, true);
  assert.deepEqual(pending.counts, { uploadedCount: 3, remainingCount: 2 });

  const saved = getListingWorkflowPresentation({ status: "saved" });
  assert.equal(saved.retryable, false);
  assert.equal(saved.unpublished, true);
});

test("rejects malformed counters and unknown status fields", () => {
  const view = getListingWorkflowPresentation({
    status: "media-pending",
    uploadedCount: 99,
    remainingCount: -1,
    remainingSlots: 4,
    unexpected: "private",
  });
  assert.deepEqual(view.counts, { remainingSlots: 4 });
  assert.equal(Object.hasOwn(view, "unexpected"), false);
});

test("renders busy state accessibly and never injects markup", () => {
  const submitButton = element();
  const statusElement = element();
  const retryButton = element();

  const view = renderListingWorkflowState({
    state: { status: "uploading-media", message: "<img src=x onerror=alert(1)>" },
    submitButton,
    statusElement,
    retryButton,
  });

  assert.equal(view.busy, true);
  assert.equal(submitButton.disabled, true);
  assert.equal(submitButton.attributes["aria-busy"], "true");
  assert.equal(statusElement.textContent, "در حال بارگذاری رسانه‌ها…");
  assert.equal(statusElement.attributes.role, "status");
  assert.equal(retryButton.hidden, true);
});

test("shows retry only after partial media failure and prevents duplicate submission", () => {
  const submitButton = element();
  const statusElement = element();
  const retryButton = element();

  renderListingWorkflowState({
    state: { status: "media-pending", uploadedCount: 1, remainingCount: 2 },
    submitButton,
    statusElement,
    retryButton,
  });

  assert.equal(submitButton.disabled, true);
  assert.equal(retryButton.hidden, false);
  assert.equal(retryButton.disabled, false);
  assert.match(statusElement.textContent, /دوباره تلاش/);
});

test("re-enables submission after an explicit idle reset", () => {
  const submitButton = element();
  const statusElement = element();

  renderListingWorkflowState({
    state: { status: "idle" },
    submitButton,
    statusElement,
  });

  assert.equal(submitButton.disabled, false);
  assert.equal(submitButton.attributes["aria-busy"], "false");
});

test("requires injected UI nodes", () => {
  assert.throws(() => renderListingWorkflowState({ state: { status: "idle" } }), /required/);
});
