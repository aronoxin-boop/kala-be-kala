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
