import test from "node:test";
import assert from "node:assert/strict";
import { createListingLocalDraftRecovery } from "../src/app/listing-local-draft-recovery.js";

const draftId = "11111111-1111-4111-8111-111111111111";
const fileA = { name: "a.jpg", type: "image/jpeg", size: 12, slice() {} };
const fileB = { name: "b.webp", type: "image/webp", size: 24, slice() {} };

function makeHarness({ media = [], remoteDraftId = draftId, workflowOverrides = {} } = {}) {
  const calls = [];
  let savedRemoteId = remoteDraftId;
  const draft = { remoteDraftId, fields: { title: "آگهی آزمایشی" }, media };
  const localDraftStore = {
    available: true,
    async load() { calls.push("load"); return draft; },
    async setRemoteDraftId(id) { calls.push(["setRemoteDraftId", id]); savedRemoteId = id; return true; },
  };
  const workflow = {
    async recoverDraft(args) {
      calls.push(["recoverDraft", args]);
      return { submitted: true, mediaIds: [], remainingFiles: args.files.length, ...workflowOverrides.recovery };
    },
    async uploadRecoveredFiles(files, ids) {
      calls.push(["uploadRecoveredFiles", files, ids]);
      return { submitted: true };
    },
    async retryMedia() { calls.push("retryMedia"); return { submitted: true }; },
    ...workflowOverrides,
  };
  return { recovery: createListingLocalDraftRecovery({ localDraftStore, workflow }), calls, getSavedRemoteId: () => savedRemoteId };
}

test("persists the server draft UUID in the local draft record", async () => {
  const h = makeHarness({ remoteDraftId: null });
  assert.equal(await h.recovery.onDraftCreated(draftId), true);
  assert.equal(h.getSavedRemoteId(), draftId);
  assert.deepEqual(h.calls.at(-1), ["setRemoteDraftId", draftId]);
});

test("recovers using real local queue IDs and resumes only the server-confirmed remainder", async () => {
  const h = makeHarness({ media: [
    { id: 41, source: fileA, preparedFile: fileA, status: "ready" },
    { id: 73, source: fileB, preparedFile: fileB, status: "ready" },
  ], workflowOverrides: {
    recovery: { mediaIds: ["22222222-2222-4222-8222-222222222222"], remainingFiles: 1 },
  } });
  const recovered = await h.recovery.recover();
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.remainingMediaCount, 1);
  const args = h.calls.find(item => Array.isArray(item) && item[0] === "recoverDraft")[1];
  assert.deepEqual(args.localMediaIds, [41, 73]);
  assert.deepEqual(args.files, [fileA, fileB]);
  const resumed = await h.recovery.resumeRemaining();
  assert.equal(resumed.submitted, true);
  const upload = h.calls.find(item => Array.isArray(item) && item[0] === "uploadRecoveredFiles");
  assert.deepEqual(upload[1], [fileB]);
  assert.deepEqual(upload[2], [73]);
  assert.deepEqual(await h.recovery.resumeRemaining(), { submitted: false, reason: "nothing-to-resume" });
});

test("does not create a server draft when the saved draft is local-only", async () => {
  const h = makeHarness({ remoteDraftId: null });
  const result = await h.recovery.recover();
  assert.equal(result.recovered, false);
  assert.equal(result.reason, "local-only-draft");
  assert.equal(h.calls.some(item => Array.isArray(item) && item[0] === "recoverDraft"), false);
});

test("fails closed when local media needs conversion or contains a video", async () => {
  const h = makeHarness({ media: [
    { id: 99, source: { name: "clip.mp4", type: "video/mp4", size: 100, slice() {} }, status: "video_ready" },
  ] });
  const result = await h.recovery.recover();
  assert.equal(result.recovered, false);
  assert.equal(result.reason, "local-media-needs-reselection-or-preparation");
  assert.equal(result.localMediaId, 99);
  assert.equal(h.calls.some(item => Array.isArray(item) && item[0] === "recoverDraft"), false);
});

test("rejects incomplete dependencies and invalid draft UUIDs", async () => {
  assert.throws(() => createListingLocalDraftRecovery({}), /local draft store/);
  const h = makeHarness();
  await assert.rejects(h.recovery.onDraftCreated("not-a-uuid"), /valid server draft UUID/);
});

test("clears the local retry suffix after a controller retry succeeds", async () => {
  let attempts = 0;
  const h = makeHarness({ media: [
    { id: 8, source: fileA, preparedFile: fileA, status: "ready" },
  ], workflowOverrides: {
    async uploadRecoveredFiles() {
      return { submitted: false, reason: "media-pending" };
    },
    async retryMedia() {
      attempts += 1;
      return { submitted: true };
    },
  } });
  await h.recovery.recover();
  assert.equal((await h.recovery.resumeRemaining()).reason, "media-pending");
  assert.equal((await h.recovery.retryMedia()).submitted, true);
  assert.equal(attempts, 1);
  assert.deepEqual(await h.recovery.resumeRemaining(), { submitted: false, reason: "nothing-to-resume" });
});

test("fails closed when the server recovery response does not match the local draft queue", async () => {
  const h = makeHarness({ media: [
    { id: 12, source: fileA, preparedFile: fileA, status: "ready" },
  ], workflowOverrides: {
    recovery: { draftId: "99999999-9999-4999-8999-999999999999", mediaIds: [], remainingFiles: 1 },
  } });
  const result = await h.recovery.recover();
  assert.equal(result.recovered, false);
  assert.equal(result.reason, "server-recovery-state-mismatch");
  assert.deepEqual(await h.recovery.resumeRemaining(), { submitted: false, reason: "nothing-to-resume" });
});
