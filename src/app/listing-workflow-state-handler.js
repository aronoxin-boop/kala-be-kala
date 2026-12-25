import { renderListingWorkflowState } from "./listing-workflow-view.js";

/**
 * Creates a state callback that safely connects controller state to injected UI.
 * Rendering uses fixed messages; optional observers cannot break the workflow.
 */
export function createListingWorkflowStateHandler({
  submitButton,
  statusElement,
  retryButton,
  onState,
} = {}) {
  if (!submitButton || !statusElement) {
    throw new TypeError("Submit button and status element are required.");
  }
  if (onState !== undefined && typeof onState !== "function") {
    throw new TypeError("Optional state observer must be a function.");
  }

  return state => {
    const view = renderListingWorkflowState({
      state,
      submitButton,
      statusElement,
      retryButton,
    });
    if (onState) {
      try {
        onState(view);
      } catch {
        // Observability must not interrupt draft creation or media upload.
      }
    }
    return view;
  };
}
