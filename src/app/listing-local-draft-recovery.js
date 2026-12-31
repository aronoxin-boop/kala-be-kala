/**
 * Bridges the account-scoped IndexedDB draft and the authenticated server
 * workflow after a page reload. It never creates a new draft during recovery.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function isUploadableLocalImage(file) {
  return file && typeof file.slice === "function" &&
    Number.isSafeInteger(file.size) && file.size > 0 &&
    IMAGE_TYPES.has(String(file.type ?? "").toLowerCase());
}

export function createListingLocalDraftRecovery({ localDraftStore, workflow } = {}) {
  if (!localDraftStore || localDraftStore.available !== true ||
      typeof localDraftStore.load !== "function" ||
      typeof localDraftStore.setRemoteDraftId !== "function") {
    throw new TypeError("An available local draft store is required.");
  }
  if (!workflow || typeof workflow.recoverDraft !== "function" ||
      typeof workflow.uploadRecoveredFiles !== "function" ||
      typeof workflow.retryMedia !== "function") {
    throw new TypeError("A complete listing workflow is required.");
  }

  let recoveredFiles = [];
  let recoveredLocalMediaIds = [];

  return Object.freeze({
    async onDraftCreated(draftId) {
      if (typeof draftId !== "string" || !UUID.test(draftId)) {
        throw new TypeError("A valid server draft UUID is required.");
      }
      const saved = await localDraftStore.setRemoteDraftId(draftId);
      if (saved !== true) throw new Error("local_draft_remote_identity_not_saved");
      return true;
    },

    async recover() {
      recoveredFiles = [];
      recoveredLocalMediaIds = [];
      const draft = await localDraftStore.load();
      if (!draft) return Object.freeze({ recovered: false, reason: "no-local-draft" });
      if (!draft.remoteDraftId) {
        return Object.freeze({ recovered: false, reason: "local-only-draft", draft });
      }
      if (!UUID.test(draft.remoteDraftId) || !Array.isArray(draft.media) ||
          draft.media.length > 8) {
        return Object.freeze({ recovered: false, reason: "invalid-local-draft" });
      }

      const ids = new Set();
      const files = [];
      const localMediaIds = [];
      for (const entry of draft.media) {
        if (!entry || !Number.isSafeInteger(entry.id) || entry.id < 1 || ids.has(entry.id)) {
          return Object.freeze({ recovered: false, reason: "invalid-local-media-identity" });
        }
        ids.add(entry.id);
        const candidate = entry.preparedFile ?? entry.source;
        if (!isUploadableLocalImage(candidate)) {
          return Object.freeze({
            recovered: false,
            reason: "local-media-needs-reselection-or-preparation",
            localMediaId: entry.id,
          });
        }
        files.push(candidate);
        localMediaIds.push(entry.id);
      }

      const result = await workflow.recoverDraft({
        draftId: draft.remoteDraftId,
        files,
        ...(files.length ? { localMediaIds } : {}),
      });
      if (!result?.submitted) {
        return Object.freeze({ recovered: false, reason: result?.reason ?? "recovery-failed" });
      }

      const completedCount = Array.isArray(result.mediaIds) ? result.mediaIds.length : -1;
      if (result.draftId?.toLowerCase() !== draft.remoteDraftId.toLowerCase() ||
          completedCount < 0 || completedCount > files.length ||
          result.remainingFiles !== files.length - completedCount) {
        return Object.freeze({ recovered: false, reason: "server-recovery-state-mismatch" });
      }
      recoveredFiles = files.slice(completedCount);
      recoveredLocalMediaIds = localMediaIds.slice(completedCount);
      return Object.freeze({
        recovered: true,
        result,
        fields: draft.fields,
        remainingMediaCount: recoveredFiles.length,
      });
    },

    async resumeRemaining() {
      if (recoveredFiles.length === 0) {
        return Object.freeze({ submitted: false, reason: "nothing-to-resume" });
      }
      const files = recoveredFiles;
      const ids = recoveredLocalMediaIds;
      const result = await workflow.uploadRecoveredFiles(files, ids);
      if (result?.submitted) {
        recoveredFiles = [];
        recoveredLocalMediaIds = [];
      }
      return result;
    },

    async retryMedia() {
      const result = await workflow.retryMedia();
      if (result?.submitted) {
        recoveredFiles = [];
        recoveredLocalMediaIds = [];
      }
      return result;
    },
  });
}
