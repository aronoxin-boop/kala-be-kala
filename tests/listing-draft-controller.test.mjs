import test from "node:test";
import assert from "node:assert/strict";
import { createListingDraftController } from "../src/app/listing-draft-controller.js";

const draft = {
  title: "معاوضه خودرو با زمین",
  category: "ملک و زمین",
  province: "خوزستان",
  city: "اهواز",
  offeredItem: "خودروی سواری",
  wants: ["زمین کشاورزی", "واحد مسکونی"],
  description: "توضیحات",
  cashDirection: "none",
};

test("valid submission persists only a draft and publishes saved state", async () => {
  const calls = [];
  const states = [];
  const controller = createListingDraftController({
    listingService: { async createDraft(value) { calls.push(value); return { id: "d1", status: "draft" }; } },
    onState: state => states.push(state),
  });

  const result = await controller.submit(draft);
  assert.equal(result.submitted, true);
  assert.equal(calls.length, 1);
  assert.equal(states[0].status, "saving");
  assert.equal(states.at(-1).status, "saved");
  assert.match(states.at(-1).message, /هنوز منتشر نشده/);
  assert.deepEqual(controller.getState(), { pending: false, lastResult: { id: "d1", status: "draft" } });
});

test("invalid input is shown without calling the persistence service", async () => {
  let calls = 0;
  const states = [];
  const controller = createListingDraftController({
    listingService: { async createDraft() { calls++; } },
    onState: state => states.push(state),
  });
  const result = await controller.submit({ ...draft, wants: [] });
  assert.equal(result.reason, "invalid");
  assert.equal(calls, 0);
  assert.equal(states.at(-1).status, "invalid");
  assert.ok(states.at(-1).errors.wants);
});

test("prevents duplicate submissions while a request is pending", async () => {
  let resolve;
  let calls = 0;
  const controller = createListingDraftController({
    listingService: { createDraft() { calls++; return new Promise(r => { resolve = r; }); } },
    onState: () => {},
  });
  const first = controller.submit(draft);
  const second = await controller.submit(draft);
  assert.equal(second.reason, "pending");
  assert.equal(calls, 1);
  resolve({ id: "d1", status: "draft" });
  await first;
});

test("exposes service errors and allows a later retry", async () => {
  const states = [];
  let calls = 0;
  const controller = createListingDraftController({
    listingService: { async createDraft() {
      calls++;
      if (calls === 1) throw new Error("خطای دیتابیس");
      return { id: "d2", status: "draft" };
    } },
    onState: state => states.push(state),
  });
  const failed = await controller.submit(draft);
  assert.equal(failed.reason, "error");
  assert.equal(states.at(-1).status, "error");
  assert.equal(states.at(-1).message, "خطای دیتابیس");
  assert.equal((await controller.submit(draft)).submitted, true);
});

test("reset invalidates an in-flight response so it cannot overwrite a fresh form", async () => {
  let resolve;
  const states = [];
  const controller = createListingDraftController({
    listingService: { createDraft() { return new Promise(r => { resolve = r; }); } },
    onState: state => states.push(state),
  });
  const request = controller.submit(draft);
  controller.reset();
  resolve({ id: "stale", status: "draft" });
  const result = await request;
  assert.equal(result.reason, "superseded");
  assert.equal(states.at(-1).status, "idle");
  assert.equal(controller.getState().lastResult, null);
});

test("requires a service and state callback", () => {
  assert.throws(() => createListingDraftController({}), /Listing service/);
});
