import test from "node:test";
import assert from "node:assert/strict";
import { createListingDraftService } from "../src/services/listing-drafts.js";
import { createListingMediaService } from "../src/services/listing-media.js";
import { createListingSubmissionController } from "../src/app/listing-submission-controller.js";

const userId = "11111111-1111-4111-8111-111111111111";
const listingId = "22222222-2222-4222-8222-222222222222";
const reservationId = "33333333-3333-4333-8333-333333333333";
const fileId = "44444444-4444-4444-8444-444444444444";
const mediaId = "55555555-5555-4555-8555-555555555555";

function makeClient({ failUpload = false } = {}) {
  const events = [];
  const client = {
    auth: {
      async getUser() {
        events.push("auth");
        return { data: { user: { id: userId, is_anonymous: false } }, error: null };
      },
    },
    async rpc(name, args) {
      events.push(name);
      if (name === "create_listing_draft") {
        assert.equal(args.p_title, "معاوضه خودرو با زمین");
        assert.equal("owner_id" in args, false);
        return { data: listingId, error: null };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    },
    functions: {
      async invoke(name, options) {
        events.push(name);
        if (name === "reserve-listing-media-upload") {
          assert.equal(options.body.listingId, listingId);
          assert.equal(options.body.mimeType, "image/jpeg");
          assert.equal(options.body.byteSize, 10);
          assert.match(options.body.clientRequestId, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
          return { data: {
            status: "reserved", reservationId,
            storagePath: `${userId}/${listingId}/${fileId}.jpg`,
          }, error: null };
        }
        if (name === "finalize-listing-media") {
          assert.deepEqual(options.body, {
            listingId, storagePath: `${userId}/${listingId}/${fileId}.jpg`,
            sourceByteSize: 10, sortOrder: 0,
          });
          return { data: { status: "finalized", mediaId }, error: null };
        }
        throw new Error(`Unexpected Edge Function: ${name}`);
      },
    },
    storage: {
      from(bucket) {
        return {
          async upload(path, file, options) {
            events.push("storage.upload");
            assert.equal(bucket, "listing-media");
            assert.equal(path, `${userId}/${listingId}/${fileId}.jpg`);
            assert.equal(file.type, "image/jpeg");
            assert.equal(options.upsert, false);
            return failUpload ? { error: new Error("storage offline") } : { error: null };
          },
        };
      },
    },
  };
  return { client, events };
}

const input = {
  title: "معاوضه خودرو با زمین",
  category: "ملک و زمین",
  province: "خوزستان",
  city: "اهواز",
  offeredItem: "خودروی سواری",
  wants: ["زمین کشاورزی"],
  description: "توضیحات تکمیلی",
  cashDirection: "none",
  cashAmount: null,
  files: [new File(["1234567890"], "photo.jpg", { type: "image/jpeg" })],
};

test("real listing and media services orchestrate draft -> reserve -> private upload -> finalize", async () => {
  const { client, events } = makeClient();
  const states = [];
  const controller = createListingSubmissionController({
    listingService: createListingDraftService(client),
    mediaService: createListingMediaService(client),
    onState: state => states.push(state),
  });

  const result = await controller.submit(input);
  assert.equal(result.submitted, true);
  assert.equal(result.draftId, listingId);
  assert.deepEqual(result.mediaIds, [mediaId]);
  assert.deepEqual(events, [
    "auth",
    "create_listing_draft",
    "auth",
    "reserve-listing-media-upload",
    "storage.upload",
    "finalize-listing-media",
  ]);
  assert.equal(states.at(-1).status, "saved");
  const progressStates = states.filter(state => state.status === "uploading-media");
  assert.ok(progressStates.length >= 2);
  assert.deepEqual(
    progressStates.map(state => [state.uploadedCount, state.remainingCount]),
    [[0, 1], [1, 0]],
  );
});

test("if private upload fails, the draft remains unpublished and media can be retried", async () => {
  let uploadAttempts = 0;
  const { client, events } = makeClient({ failUpload: true });
  const originalUpload = client.storage.from;
  client.storage.from = bucket => {
    const storage = originalUpload(bucket);
    return {
      async upload(...args) {
        uploadAttempts += 1;
        if (uploadAttempts === 1) return storage.upload(...args);
        return { error: null };
      },
    };
  };
  const states = [];
  const controller = createListingSubmissionController({
    listingService: createListingDraftService(client),
    mediaService: createListingMediaService(client),
    onState: state => states.push(state),
  });

  const failed = await controller.submit(input);
  assert.equal(failed.reason, "media-pending");
  assert.equal(failed.draftId, listingId);
  assert.equal(states.at(-1).status, "media-pending");
  assert.equal(events.filter(event => event === "create_listing_draft").length, 1);

  const resumed = await controller.retryMedia();
  assert.equal(resumed.submitted, true);
  assert.deepEqual(resumed.mediaIds, [mediaId]);
  assert.equal(events.filter(event => event === "create_listing_draft").length, 1);
  assert.equal(events.filter(event => event === "reserve-listing-media-upload").length, 2);
});

test("concurrent double submission is rejected while the first draft request is in flight", async () => {
  const events = [];
  let releaseDraft;
  const draftGate = new Promise(resolve => { releaseDraft = resolve; });
  const listingService = {
    async createDraft() {
      events.push("createDraft");
      await draftGate;
      return listingId;
    },
  };
  const mediaService = {
    async uploadForDraft() { return []; },
    async getDraftMediaProgress() { return null; },
  };
  const states = [];
  const controller = createListingSubmissionController({
    listingService,
    mediaService,
    onState: state => states.push(state),
  });

  const first = controller.submit({ ...input, files: [] });
  const second = await controller.submit({ ...input, files: [] });
  assert.deepEqual(second, { submitted: false, reason: "pending" });
  assert.deepEqual(events, ["createDraft"]);

  releaseDraft();
  const firstResult = await first;
  assert.equal(firstResult.submitted, true);
  assert.equal(firstResult.draftId, listingId);
  assert.deepEqual(events, ["createDraft"]);
  assert.equal(states.at(-1).status, "saved");
});

