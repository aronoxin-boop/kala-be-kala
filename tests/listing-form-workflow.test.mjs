import test from "node:test";
import assert from "node:assert/strict";
import { createListingFormWorkflow } from "../src/app/listing-form-workflow.js";

const draftId = "22222222-2222-4222-8222-222222222222";

function makeForm(files = []) {
  const values = {
    "#adTitle": "معاوضه خودرو با زمین",
    "#adCategory": "ملک و زمین",
    "#adProvince": "خوزستان",
    "#adCity": "اهواز",
    "#adOffered": "خودروی سواری",
    "#adDescription": "توضیحات",
    "#cashDirection": "none",
    "#cashAmount": "",
  };
  return {
    querySelector(selector) {
      if (selector === "#mediaFiles") return { files };
      return Object.hasOwn(values, selector) ? { value: values[selector] } : null;
    },
    querySelectorAll(selector) {
      return selector === ".wanted-input" ? [{ value: "زمین کشاورزی" }] : [];
    },
  };
}

function makeDependencies({ user = { id: "11111111-1111-4111-8111-111111111111", is_anonymous: false }, ui, mediaService: suppliedMediaService } = {}) {
  const calls = [];
  const states = [];
  const client = {
    auth: {
      async getUser() {
        calls.push("getUser");
        return { data: { user }, error: null };
      },
      async signInWithOAuth() { return { data: null, error: null }; },
      async signInWithOtp() { return { data: null, error: null }; },
      async verifyOtp() { return { data: null, error: null }; },
      async signOut() { return { error: null }; },
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
    },
    async rpc(name, args) {
      calls.push({ name, args });
      return { data: draftId, error: null };
    },
  };
  const mediaService = suppliedMediaService ?? {
    async uploadForDraft() { throw new Error("No media expected in this test"); },
    async getDraftMediaProgress() { return null; },
  };
  const workflow = createListingFormWorkflow({
    client,
    mediaService,
    onState: state => states.push(state),
    ...ui,
  });
  return { workflow, calls, states };
}

test("composes form adapter, verified Auth, atomic draft RPC and controller", async () => {
  const { workflow, calls, states } = makeDependencies();
  const result = await workflow.submit(makeForm());
  assert.equal(result.submitted, true);
  assert.equal(result.draftId, draftId);
  assert.deepEqual(calls, [
    "getUser",
    {
      name: "create_listing_draft",
      args: {
        p_title: "معاوضه خودرو با زمین",
        p_category_slug: "real-estate",
        p_province: "خوزستان",
        p_city: "اهواز",
        p_offered_item: "خودروی سواری",
        p_description: "توضیحات",
        p_wants: ["زمین کشاورزی"],
        p_cash_direction: "none",
        p_cash_amount_minor: null,
        p_category_attributes: {},
        p_category_attributes_version: 1,
      },
    },
  ]);
  assert.equal(states.at(-1).status, "saved");
  assert.match(states.at(-1).message, /هنوز منتشر نشده/);
});

test("does not call the draft RPC for an unauthenticated user", async () => {
  const { workflow, calls, states } = makeDependencies({ user: null });
  const result = await workflow.submit(makeForm());
  assert.equal(result.submitted, false);
  assert.equal(result.reason, "error");
  assert.deepEqual(calls, ["getUser"]);
  assert.equal(states.at(-1).status, "error");
});

test("does not invoke RPC for an invalid form", async () => {
  const { workflow, calls } = makeDependencies();
  const form = makeForm();
  const original = form.querySelector;
  form.querySelector = selector => selector === "#adTitle"
    ? { value: "bad" }
    : original(selector);
  const result = await workflow.submit(form);
  assert.equal(result.submitted, false);
  assert.equal(result.reason, "invalid");
  assert.deepEqual(calls, []);
});

test("requires media service methods before creating a workflow", () => {
  assert.throws(() => createListingFormWorkflow({
    client: { auth: {}, rpc() {} },
    mediaService: {},
    onState() {},
  }), /media service/);
});

test("renders workflow states through injected UI nodes", async () => {
  const submitButton = {
    disabled: false,
    setAttribute(name, value) { this[name] = value; },
  };
  const statusElement = {
    textContent: "",
    setAttribute(name, value) { this[name] = value; },
  };
  const retryButton = {
    hidden: true,
    disabled: true,
    addEventListener(name, callback) { this[`on${name}`] = callback; },
  };
  const { workflow, states } = makeDependencies({
    ui: { submitButton, statusElement, retryButton },
  });

  const result = await workflow.submit(makeForm());

  assert.equal(result.submitted, true);
  assert.equal(submitButton.disabled, true);
  assert.equal(statusElement.textContent, "پیش‌نویس و رسانه‌ها ذخیره شدند؛ آگهی هنوز منتشر نشده است.");
  assert.equal(statusElement.role, "status");
  assert.equal(retryButton.hidden, true);
  assert.equal(states.at(-1).status, "saved");
});

test("requires a state callback when no UI nodes are injected", () => {
  const client = {
    auth: {},
    rpc() {},
  };
  const mediaService = {
    uploadForDraft() {},
    getDraftMediaProgress() {},
  };
  assert.throws(() => createListingFormWorkflow({ client, mediaService }), /callback or injected UI/);
});

test("retry button resumes a partially failed media upload through the controller", async () => {
  let uploadAttempts = 0;
  const mediaId = "33333333-3333-4333-8333-333333333333";
  const mediaService = {
    async uploadForDraft() {
      uploadAttempts += 1;
      if (uploadAttempts === 1) {
        const error = new Error("simulated transient upload failure");
        error.failedIndex = 0;
        throw error;
      }
      return [mediaId];
    },
    async getDraftMediaProgress() { return null; },
  };
  const submitButton = {
    disabled: false,
    setAttribute(name, value) { this[name] = value; },
  };
  const statusElement = {
    textContent: "",
    setAttribute(name, value) { this[name] = value; },
  };
  const retryButton = {
    hidden: true,
    disabled: true,
    addEventListener(name, callback) { this[`on${name}`] = callback; },
  };
  const { workflow } = makeDependencies({
    mediaService,
    ui: { submitButton, statusElement, retryButton },
  });
  const imageFile = { name: "photo.jpg", type: "image/jpeg", size: 1024 };

  const first = await workflow.submit(makeForm([imageFile]));
  assert.equal(first.reason, "media-pending");
  assert.equal(retryButton.hidden, false);
  assert.equal(retryButton.disabled, false);
  assert.match(statusElement.textContent, /بارگذاری همه رسانه‌ها کامل نشد/);

  await retryButton.onclick();

  assert.equal(uploadAttempts, 2);
  assert.equal(retryButton.hidden, true);
  assert.equal(retryButton.disabled, true);
  assert.match(statusElement.textContent, /آگهی هنوز منتشر نشده/);
});


test("exposes remote draft recovery and retry through the composition root", async () => {
  const mediaService = {
    async uploadForDraft() { return []; },
    async getDraftMediaProgress({ listingId }) {
      return { listingId, uploadedMediaIds: [], nextSortOrder: 0, remainingSlots: 8 };
    },
  };
  const { workflow } = makeDependencies({ mediaService });
  const recovered = await workflow.recoverDraft({ draftId, files: [] });
  assert.equal(recovered.submitted, true);
  assert.equal(recovered.draftId, draftId);
  assert.equal(typeof workflow.retryMedia, "function");
  assert.equal(workflow.getState().recoveredDraft, true);
});
