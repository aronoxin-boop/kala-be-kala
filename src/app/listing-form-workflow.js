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

export function createListingFormWorkflow({ client, mediaService, onState, redirectTo } = {}) {
  if (!client?.auth || typeof client.rpc !== "function") {
    throw new TypeError("A configured Supabase client is required.");
  }
  if (!mediaService || typeof mediaService.uploadForDraft !== "function"
    || typeof mediaService.getDraftMediaProgress !== "function") {
    throw new TypeError("A listing media service is required.");
  }
  if (typeof onState !== "function") {
    throw new TypeError("A listing workflow state callback is required.");
  }

  const authService = createAuthService(client, { redirectTo });
  const listingService = createListingDraftService(client);
  const controller = createListingSubmissionController({
    listingService,
    mediaService,
    onState,
  });
  const formSubmission = createListingFormSubmission({ controller });

  return Object.freeze({
    submit(form) {
      return formSubmission.submit(form);
    },
    getCurrentUser() {
      return authService.getCurrentUser();
    },
  });
}
