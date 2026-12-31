/**
 * Production composition for authenticated listing media submission.
 *
 * This factory is deliberately not imported by the page's active preview path.
 * It may only be instantiated after the isolated beta backend passes staging
 * acceptance and the caller has verified a permanent authenticated owner.
 */
import { createListingMediaRecoveryStore } from "../services/listing-media-recovery-store.js";
import { createListingMediaService } from "../services/listing-media.js";
import { createListingFormWorkflow } from "./listing-form-workflow.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createListingMediaRuntime({
  client,
  ownerId,
  recoveryStore,
  onState,
  submitButton,
  statusElement,
  retryButton,
  onDraftCreated,
} = {}) {
  if (typeof ownerId !== "string" || !UUID.test(ownerId)) {
    throw new TypeError("A verified permanent account UUID is required.");
  }
  const journal = recoveryStore ?? createListingMediaRecoveryStore({ ownerId });
  if (!journal?.available || typeof journal.ensure !== "function" ||
      typeof journal.update !== "function") {
    throw new TypeError("Durable local media recovery storage is required.");
  }
  const mediaService = createListingMediaService(client, { recoveryStore: journal });
  const workflow = createListingFormWorkflow({
    client,
    mediaService,
    onState,
    submitButton,
    statusElement,
    retryButton,
    onDraftCreated,
  });
  return Object.freeze({
    ownerId: ownerId.toLowerCase(),
    recoveryStore: journal,
    mediaService,
    workflow,
  });
}
