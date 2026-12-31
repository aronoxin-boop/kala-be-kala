/**
 * Composition root for the authenticated listing draft workflow.
 *
 * This factory is intentionally dependency-injected. The static page must not
 * call it until Auth, the atomic draft RPC, and private media services have
 * passed deployment and end-to-end acceptance gates.
 */
import { createAuthService } from "../services/auth.js";
import { createListingDraftService } from "../services/listing-drafts.js";
import { createListingSubmissionController } from "./listing-submission-controller.js";
import { createListingFormSubmission } from "./listing-form-submission.js";
import { createListingWorkflowStateHandler } from "./listing-workflow-state-handler.js";

export function createListingFormWorkflow({
  client,
  mediaService,
  onState,
  submitButton,
  statusElement,
  retryButton,
  redirectTo,
  onDraftCreated,
} = {}) {
  if (!client?.auth || typeof client.rpc !== "function") {
    throw new TypeError("A configured Supabase client is required.");
  }
  if (!mediaService || typeof mediaService.uploadForDraft !== "function"
    || typeof mediaService.getDraftMediaProgress !== "function") {
    throw new TypeError("A listing media service is required.");
  }
  const hasUi = Boolean(submitButton && statusElement);
  if (!hasUi && typeof onState !== "function") {
    throw new TypeError("A listing workflow state callback or injected UI nodes are required.");
  }
  if ((submitButton && !statusElement) || (!submitButton && statusElement)) {
    throw new TypeError("Submit button and status element must be provided together.");
  }

  let controller;
  const stateHandler = hasUi
    ? createListingWorkflowStateHandler({
      submitButton,
      statusElement,
      retryButton,
      onRetry: retryButton ? () => controller?.retryMedia() : undefined,
      onState,
    })
    : onState;
  const authService = createAuthService(client, { redirectTo });
  const listingService = createListingDraftService(client);
  controller = createListingSubmissionController({
    listingService,
    mediaService,
    onState: stateHandler,
    onDraftCreated,
  });
  const formSubmission = createListingFormSubmission({ controller });

  return Object.freeze({
    submit(form, options) {
      return formSubmission.submit(form, options);
    },
    recoverDraft(options) {
      return controller.recoverDraft(options);
    },
    retryMedia() {
      return controller.retryMedia();
    },
    getState() {
      return controller.getState();
    },
    getCurrentUser() {
      return authService.getCurrentUser();
    },
  });
}
