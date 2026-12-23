import test from "node:test";
import assert from "node:assert/strict";
import { createListingSubmissionController } from "../src/app/listing-submission-controller.js";

const draftId = "22222222-2222-4222-8222-222222222222";
const mediaIds = [
  "33333333-3333-4333-8333-333333333333",
  "44444444-4444-4444-8444-444444444444",
];
const input = {
  title: "معاوضه خودرو با زمین",
  category: "ملک و زمین",
  province: "خوزستان",
  city: "اهواز",
  offeredItem: "خودروی سواری",
  wants: ["زمین کشاورزی"],
  description: "توضیحات",
  cashDirection: "none",
  cashAmount: null,
  files: [new Blob(["image-a"], { type: "image/jpeg" }), new Blob(["image-b"], { type: "image/jpeg" })],
};

test("creates one UUID draft then uploads media in sequence", async () => {
  const calls = [];
  const states = [];
  const controller = createListingSubmissionController({
    listingService: { async createDraft(value) {
      calls.push(["draft", value]);
      assert.deepEqual(value.files, []);
      return draftId;
    } },
    mediaService: { async uploadForDraft(value) {
      calls.push(["media", value]);
      return mediaIds;
    } },
    onState: state => states.push(state),
  });

  const result = await controller.submit(input);
  assert.equal(result.submitted, true);
  assert.equal(result.draftId, draftId);
  assert.deepEqual(result.mediaIds, mediaIds);
  assert.deepEqual(calls.map(x => x[0]), ["draft", "media"]);
  assert.equal(calls[1][1].listingId, draftId);
  assert.equal(calls[1][1].files.length, 2);
  assert.equal(states.at(-1).status, "saved");
});

test("resumes remaining files without creating a duplicate draft", async () => {
  const draftCalls = [];
  const mediaCalls = [];
  const states = [];
  let attempts = 0;
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { draftCalls.push(1); return draftId; } },
    mediaService: { async uploadForDraft(value) {
      mediaCalls.push(value);
      attempts += 1;
      if (attempts === 1) {
        const error = new Error("second upload failed");
        error.completedMediaIds = [mediaIds[0]];
        error.failedIndex = 1;
        throw error;
      }
      return [mediaIds[1]];
    } },
    onState: state => states.push(state),
  });

  const first = await controller.submit(input);
  assert.equal(first.reason, "media-pending");
  assert.equal(first.draftId, draftId);
  assert.equal(controller.getState().uploadedCount, 1);
  assert.equal(controller.getState().remainingCount, 1);

  const retry = await controller.retryMedia();
  assert.equal(retry.submitted, true);
  assert.deepEqual(retry.mediaIds, mediaIds);
  assert.equal(draftCalls.length, 1);
  assert.equal(mediaCalls.length, 2);
  assert.equal(mediaCalls[1].listingId, draftId);
  assert.equal(mediaCalls[1].startOrder, 1);
  assert.equal(mediaCalls[1].files.length, 1);
  assert.equal(states.at(-1).status, "saved");
});

test("does not create another draft if submit is called after media failure", async () => {
  let draftCalls = 0;
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { draftCalls += 1; return draftId; } },
    mediaService: { async uploadForDraft() {
      const error = new Error("upload failed");
      error.completedMediaIds = [];
      error.failedIndex = 0;
      throw error;
    } },
    onState: () => {},
  });
  const first = await controller.submit(input);
  assert.equal(first.reason, "media-pending");
  const second = await controller.submit(input);
  assert.equal(second.reason, "draft-already-created");
  assert.equal(draftCalls, 1);
});

test("does not upload media when draft creation fails", async () => {
  let uploads = 0;
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { throw new Error("database unavailable"); } },
    mediaService: { async uploadForDraft() { uploads += 1; } },
    onState: () => {},
  });
  const result = await controller.submit(input);
  assert.equal(result.reason, "error");
  assert.equal(uploads, 0);
});

test("rejects malformed draft IDs before media upload", async () => {
  let uploads = 0;
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { return "123"; } },
    mediaService: { async uploadForDraft() { uploads += 1; } },
    onState: () => {},
  });
  const result = await controller.submit(input);
  assert.equal(result.reason, "error");
  assert.equal(uploads, 0);
});

test("requires both services and state callback", () => {
  assert.throws(() => createListingSubmissionController({}), /Listing service/);
});
