import test from "node:test";
import assert from "node:assert/strict";
import { createListingFormSubmission } from "../src/app/listing-form-submission.js";

function makeForm() {
  const values = {
    "#adTitle": "معاوضه خودرو",
    "#adCategory": "خودرو",
    "#adProvince": "خوزستان",
    "#adCity": "اهواز",
    "#adOffered": "خودرو",
    "#adDescription": "",
    "#cashDirection": "none",
    "#cashAmount": "",
  };
  return {
    querySelector(selector) {
      if (selector === "#mediaFiles") return { files: [] };
      return Object.hasOwn(values, selector) ? { value: values[selector] } : null;
    },
    querySelectorAll(selector) {
      return selector === ".wanted-input" ? [{ value: "زمین" }] : [];
    },
  };
}

test("passes normalized form data to the submission controller exactly once", async () => {
  const calls = [];
  const expected = { submitted: true, draftId: "draft-1" };
  const bridge = createListingFormSubmission({
    controller: { async submit(input) { calls.push(input); return expected; } },
  });
  const result = await bridge.submit(makeForm());
  assert.equal(result, expected);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].title, "معاوضه خودرو");
  assert.deepEqual(calls[0].wants, ["زمین"]);
  assert.deepEqual(calls[0].files, []);
});

test("fails closed for an incomplete form without calling the submission controller", async () => {
  let calls = 0;
  const states = [];
  const bridge = createListingFormSubmission({
    controller: { async submit() { calls += 1; } },
    onState: state => states.push(state),
  });
  const result = await bridge.submit(null);
  assert.equal(result.submitted, false);
  assert.equal(result.reason, "invalid-form");
  assert.equal(calls, 0);
  assert.equal(states[0].status, "invalid");
});

test("propagates controller result and does not claim publication", async () => {
  const expected = { submitted: false, reason: "media-pending", draftId: "draft-2" };
  const bridge = createListingFormSubmission({
    controller: { async submit() { return expected; } },
  });
  assert.equal(await bridge.submit(makeForm()), expected);
});

test("requires a real submission controller", () => {
  assert.throws(() => createListingFormSubmission({}), /submission controller/);
});

test("preserves selected media File objects for strict preflight in the submission controller", async () => {
  const file = new Blob(["image"], { type: "image/jpeg" });
  Object.defineProperty(file, "name", { value: "photo.jpg" });
  const form = makeForm();
  const original = form.querySelector;
  form.querySelector = selector => selector === "#mediaFiles"
    ? { files: [file] }
    : original(selector);
  let received;
  const bridge = createListingFormSubmission({
    controller: { async submit(input) { received = input; return { submitted: false, reason: "invalid" }; } },
  });
  const result = await bridge.submit(form);
  assert.equal(received.files.length, 1);
  assert.equal(received.files[0], file);
  assert.equal(result.reason, "invalid");
});

test("does not convert submission controller failures into successful results", async () => {
  const failure = new Error("backend unavailable");
  const bridge = createListingFormSubmission({
    controller: { async submit() { throw failure; } },
  });
  await assert.rejects(bridge.submit(makeForm()), error => error === failure);
});

test("does not expose raw form serialization errors through user-facing state", async () => {
  const states = [];
  const failure = new Error("sensitive parser detail");
  const bridge = createListingFormSubmission({
    controller: { async submit() { throw new Error("must not submit"); } },
    onState: state => states.push(state),
  });
  const result = await bridge.submit({
    querySelector() { throw failure; },
    querySelectorAll() { return []; },
  });
  assert.equal(result.error, failure);
  assert.equal(states[0].status, "invalid");
  assert.doesNotMatch(JSON.stringify(states), /sensitive parser detail/);
  assert.equal(Object.hasOwn(states[0], "error"), false);
});


test("passes explicit prepared files and stable local media IDs through the form bridge", async () => {
  const file = new Blob(["image"], { type: "image/jpeg" });
  const ids = [12];
  let received;
  const bridge = createListingFormSubmission({
    controller: { async submit(input) { received = input; return { submitted: true }; } },
  });
  await bridge.submit(makeForm(), { files: [file], localMediaIds: ids });
  assert.equal(received.files[0], file);
  assert.deepEqual(received.localMediaIds, ids);
});
