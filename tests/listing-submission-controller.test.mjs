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
  files: [new File(["image-a"], "image-a.jpg", { type: "image/jpeg" }), new File(["image-b"], "image-b.jpg", { type: "image/jpeg" })],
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
    mediaService: { async getDraftMediaProgress() { return { listingId: draftId, uploadedMediaIds: [], nextSortOrder: 0, remainingSlots: 8 }; }, async uploadForDraft(value) {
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
    mediaService: { async getDraftMediaProgress() { return { listingId: draftId, uploadedMediaIds: [], nextSortOrder: 0, remainingSlots: 8 }; }, async uploadForDraft(value) {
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
  assert.doesNotMatch(JSON.stringify(states), /second upload failed/);
});


test("recovers a draft after refresh and uploads only newly selected files at the next sort order", async () => {
  const priorMedia = [mediaIds[0]];
  const mediaCalls = [];
  const states = [];
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { throw new Error("must not create a new draft"); } },
    mediaService: {
      async getDraftMediaProgress({ listingId }) {
        assert.equal(listingId, draftId);
        return { listingId, uploadedMediaIds: priorMedia, nextSortOrder: 1, remainingSlots: 7 };
      },
      async uploadForDraft(value) { mediaCalls.push(value); return [mediaIds[1]]; },
    },
    onState: state => states.push(state),
  });

  const recovered = await controller.recoverDraft({ draftId });
  assert.equal(recovered.submitted, true);
  assert.deepEqual(recovered.mediaIds, priorMedia);
  assert.equal(recovered.remainingSlots, 7);
  assert.equal(states.at(-1).status, "draft-recovered");

  const uploaded = await controller.uploadRecoveredFiles([input.files[0]]);
  assert.equal(uploaded.submitted, true);
  assert.deepEqual(uploaded.mediaIds, mediaIds);
  assert.equal(mediaCalls.length, 1);
  assert.equal(mediaCalls[0].startOrder, 1);
  assert.equal(mediaCalls[0].files.length, 1);
});

test("rejects recovery when the chosen files exceed remaining media slots", async () => {
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { throw new Error("must not create"); } },
    mediaService: {
      async getDraftMediaProgress() {
        return { listingId: draftId, uploadedMediaIds: mediaIds, nextSortOrder: 2, remainingSlots: 6 };
      },
      async uploadForDraft() { throw new Error("must not upload"); },
    },
    onState: () => {},
  });
  const result = await controller.recoverDraft({ draftId, files: Array(7).fill(input.files[0]) });
  assert.equal(result.reason, "recovery-error");
  assert.match(result.error.message, /ظرفیت باقی‌مانده/);
});

test("does not create another draft if submit is called after media failure", async () => {
  let draftCalls = 0;
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { draftCalls += 1; return draftId; } },
    mediaService: { async getDraftMediaProgress() { return { listingId: draftId, uploadedMediaIds: [], nextSortOrder: 0, remainingSlots: 8 }; }, async uploadForDraft() {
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
    mediaService: { async getDraftMediaProgress() { return { listingId: draftId, uploadedMediaIds: [], nextSortOrder: 0, remainingSlots: 8 }; }, async uploadForDraft() { uploads += 1; } },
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
    mediaService: { async getDraftMediaProgress() { return { listingId: draftId, uploadedMediaIds: [], nextSortOrder: 0, remainingSlots: 8 }; }, async uploadForDraft() { uploads += 1; } },
    onState: () => {},
  });
  const result = await controller.submit(input);
  assert.equal(result.reason, "error");
  assert.equal(uploads, 0);
});

test("requires both services and state callback", () => {
  assert.throws(() => createListingSubmissionController({}), /Listing service/);
});


test("rejects malformed recovery IDs before contacting the media service", async () => {
  let lookups = 0;
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { throw new Error("must not create"); } },
    mediaService: {
      async getDraftMediaProgress() { lookups += 1; },
      async uploadForDraft() { throw new Error("must not upload"); },
    },
    onState: () => {},
  });
  const result = await controller.recoverDraft({ draftId: "not-a-uuid" });
  assert.equal(result.reason, "invalid-draft-id");
  assert.equal(lookups, 0);
});

test("prevents concurrent and duplicate draft recovery", async () => {
  let release;
  let lookups = 0;
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { throw new Error("must not create"); } },
    mediaService: {
      async getDraftMediaProgress({ listingId }) {
        lookups += 1;
        await new Promise(resolve => { release = resolve; });
        return { listingId, uploadedMediaIds: [], nextSortOrder: 0, remainingSlots: 8 };
      },
      async uploadForDraft() { throw new Error("must not upload"); },
    },
    onState: () => {},
  });

  const firstPromise = controller.recoverDraft({ draftId });
  const concurrent = await controller.recoverDraft({ draftId });
  assert.equal(concurrent.reason, "pending");
  assert.equal(lookups, 1);
  release();
  const first = await firstPromise;
  assert.equal(first.submitted, true);

  const duplicate = await controller.recoverDraft({ draftId });
  assert.equal(duplicate.reason, "draft-already-loaded");
  assert.equal(lookups, 1);
});

test("reset invalidates an in-flight recovery response", async () => {
  let release;
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { throw new Error("must not create"); } },
    mediaService: {
      async getDraftMediaProgress({ listingId }) {
        await new Promise(resolve => { release = resolve; });
        return { listingId, uploadedMediaIds: [], nextSortOrder: 0, remainingSlots: 8 };
      },
      async uploadForDraft() { throw new Error("must not upload"); },
    },
    onState: () => {},
  });

  const recoveryPromise = controller.recoverDraft({ draftId });
  controller.reset();
  release();
  const result = await recoveryPromise;
  assert.equal(result.reason, "superseded");
  assert.equal(controller.getState().savedDraftId, null);
  assert.equal(controller.getState().recoveredDraft, false);
});


test("rejects unsupported recovery files before querying the draft", async () => {
  let lookups = 0;
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { throw new Error("must not create"); } },
    mediaService: {
      async getDraftMediaProgress() { lookups += 1; },
      async uploadForDraft() { throw new Error("must not upload"); },
    },
    onState: () => {},
  });
  const result = await controller.recoverDraft({
    draftId,
    files: [new Blob(["bad"], { type: "application/x-msdownload" })],
  });
  assert.equal(result.reason, "invalid-files");
  assert.equal(lookups, 0);
});

test("accepts canonical lowercase server ID when recovery input uses uppercase UUID", async () => {
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { throw new Error("must not create"); } },
    mediaService: {
      async getDraftMediaProgress() {
        return { listingId: draftId, uploadedMediaIds: [], nextSortOrder: 0, remainingSlots: 8 };
      },
      async uploadForDraft() { throw new Error("no files supplied"); },
    },
    onState: () => {},
  });
  const result = await controller.recoverDraft({ draftId: draftId.toUpperCase() });
  assert.equal(result.submitted, true);
  assert.equal(result.draftId, draftId);
});

test("rejects unsupported files when adding media to a recovered draft", async () => {
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { throw new Error("must not create"); } },
    mediaService: {
      async getDraftMediaProgress() {
        return { listingId: draftId, uploadedMediaIds: [], nextSortOrder: 0, remainingSlots: 8 };
      },
      async uploadForDraft() { throw new Error("must not upload"); },
    },
    onState: () => {},
  });
  await controller.recoverDraft({ draftId });
  const result = await controller.uploadRecoveredFiles([
    new Blob(["bad"], { type: "application/x-msdownload" }),
  ]);
  assert.equal(result.reason, "invalid-files");
  assert.equal(controller.getState().remainingCount, 0);
});


test("retries only the failed tail of recovered media at its original sort order", async () => {
  const calls = [];
  let attempt = 0;
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { throw new Error("must not create"); } },
    mediaService: {
      async getDraftMediaProgress() {
        return { listingId: draftId, uploadedMediaIds: [mediaIds[0]], nextSortOrder: 1, remainingSlots: 7 };
      },
      async uploadForDraft(value) {
        calls.push(value);
        attempt += 1;
        if (attempt === 1) {
          const error = new Error("last file failed");
          error.completedMediaIds = [mediaIds[1]];
          error.failedIndex = 2;
          throw error;
        }
        return [ "55555555-5555-4555-8555-555555555555" ];
      },
    },
    onState: () => {},
  });

  await controller.recoverDraft({ draftId });
  const first = await controller.uploadRecoveredFiles(input.files);
  assert.equal(first.reason, "media-pending");
  assert.equal(controller.getState().uploadedCount, 2);
  assert.equal(controller.getState().remainingCount, 1);

  const retry = await controller.retryMedia();
  assert.equal(retry.submitted, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].startOrder, 1);
  assert.equal(calls[0].files.length, 2);
  assert.equal(calls[1].startOrder, 2);
  assert.equal(calls[1].files.length, 1);
  assert.equal(calls[1].files[0], input.files[1]);
});


test("rejects malformed media metadata before creating a draft", async () => {
  let draftCalls = 0;
  let uploadCalls = 0;
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { draftCalls += 1; return draftId; } },
    mediaService: {
      async getDraftMediaProgress() { throw new Error("must not query"); },
      async uploadForDraft() { uploadCalls += 1; },
    },
    onState: () => {},
  });
  const result = await controller.submit({
    ...input,
    files: [{ type: "image/jpeg", size: 1.5 }],
  });
  assert.equal(result.reason, "invalid");
  assert.ok(result.errors.media);
  assert.equal(draftCalls, 0);
  assert.equal(uploadCalls, 0);
});


test("does not expose raw backend errors through user-facing workflow states", async () => {
  const states = [];
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { throw new Error("database unavailable: secret detail"); } },
    mediaService: { async getDraftMediaProgress() { return null; }, async uploadForDraft() { return []; } },
    onState: state => states.push(state),
  });
  const result = await controller.submit({ ...input, files: [] });
  assert.equal(result.reason, "error");
  assert.doesNotMatch(JSON.stringify(states), /database unavailable|secret detail/);
  assert.match(states.at(-1).message, /ذخیره پیش‌نویس انجام نشد/);
});


test("does not reset while the server may still be creating a draft", async () => {
  let releaseDraft;
  const draftGate = new Promise(resolve => { releaseDraft = resolve; });
  const states = [];
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { await draftGate; return draftId; } },
    mediaService: { async getDraftMediaProgress() { return null; }, async uploadForDraft() { return []; } },
    onState: state => states.push(state),
  });
  const submission = controller.submit({ ...input, files: [] });
  assert.equal(controller.reset(), false);
  assert.equal(controller.getState().pending, true);
  releaseDraft();
  const result = await submission;
  assert.equal(result.submitted, true);
  assert.equal(controller.getState().savedDraftId, draftId);
  assert.equal(states.at(-1).status, "saved");
});


test("does not reset while media upload is in flight", async () => {
  let releaseUpload;
  const uploadGate = new Promise(resolve => { releaseUpload = resolve; });
  const states = [];
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { return draftId; } },
    mediaService: {
      async getDraftMediaProgress() { return { listingId: draftId, uploadedMediaIds: [], nextSortOrder: 0, remainingSlots: 8 }; },
      async uploadForDraft() { await uploadGate; return mediaIds; },
    },
    onState: state => states.push(state),
  });

  const submission = controller.submit(input);
  for (let attempts = 0;
    controller.getState().savedDraftId !== draftId && attempts < 100;
    attempts += 1) {
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.equal(controller.getState().savedDraftId, draftId,
    "submission must reach the media-upload phase before this test continues");
  assert.equal(controller.getState().pending, true);
  assert.equal(controller.reset(), false);
  assert.equal(controller.getState().savedDraftId, draftId);
  releaseUpload();
  const result = await submission;
  assert.equal(result.submitted, true);
  assert.equal(controller.getState().savedDraftId, draftId);
  assert.equal(states.at(-1).status, "saved");
});


test("persists server draft identity before upload and forwards stable local media IDs", async () => {
  const order = [];
  const localMediaIds = [41, 52];
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { order.push("create"); return draftId; } },
    mediaService: {
      async getDraftMediaProgress() { throw new Error("not used"); },
      async uploadForDraft(options) {
        order.push("upload");
        assert.deepEqual(options.localMediaIds, localMediaIds);
        return mediaIds;
      },
    },
    async onDraftCreated(id) { order.push("persist"); assert.equal(id, draftId); },
    onState: () => {},
  });
  const result = await controller.submit({ ...input, localMediaIds });
  assert.equal(result.submitted, true);
  assert.deepEqual(order, ["create", "persist", "upload"]);
});

test("recovery uses the persisted full queue and skips server-confirmed media", async () => {
  const mediaCalls = [];
  const localMediaIds = [41, 52, 63];
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { throw new Error("must not create"); } },
    mediaService: {
      async getDraftMediaProgress() {
        return { listingId: draftId, uploadedMediaIds: [mediaIds[0]], nextSortOrder: 1, remainingSlots: 7 };
      },
      async uploadForDraft(options) { mediaCalls.push(options); return [mediaIds[1], mediaIds[0]]; },
    },
    onState: () => {},
  });
  const recovered = await controller.recoverDraft({
    draftId, files: input.files, localMediaIds: localMediaIds.slice(0, 2),
  });
  assert.equal(recovered.submitted, true);
  assert.equal(recovered.remainingFiles, 1);
  const uploaded = await controller.retryMedia();
  assert.equal(uploaded.submitted, true);
  assert.deepEqual(mediaCalls[0].localMediaIds, [52]);
  assert.equal(mediaCalls[0].startOrder, 1);
});


test("marks a restored draft complete when the full local queue is already committed", async () => {
  const states = [];
  const controller = createListingSubmissionController({
    listingService: { async createDraft() { throw new Error("must not create"); } },
    mediaService: {
      async getDraftMediaProgress() {
        return { listingId: draftId, uploadedMediaIds: mediaIds, nextSortOrder: 2, remainingSlots: 6 };
      },
      async uploadForDraft() { throw new Error("nothing remains to upload"); },
    },
    onState: state => states.push(state),
  });
  const recovered = await controller.recoverDraft({
    draftId, files: input.files, localMediaIds: [41, 52],
  });
  assert.equal(recovered.submitted, true);
  assert.equal(recovered.remainingFiles, 0);
  assert.equal(states.at(-1).status, "saved");
});
