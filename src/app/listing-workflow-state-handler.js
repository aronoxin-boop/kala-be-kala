import { renderListingWorkflowState } from "./listing-workflow-view.js";

/**
 * Creates a state callback that safely connects controller state to injected UI.
 * Rendering uses fixed messages; optional observers cannot break the workflow.
 */
export function createListingWorkflowStateHandler({
  submitButton,
  statusElement,
  retryButton,
  onRetry,
  onState,
} = {}) {
  if (!submitButton || !statusElement) {
    throw new TypeError("Submit button and status element are required.");
  }
  if (retryButton && typeof onRetry !== "function") {
    throw new TypeError("A retry callback is required when a retry button is injected.");
  }
  if (onState !== undefined && typeof onState !== "function") {
    throw new TypeError("Optional state observer must be a function.");
  }

  if (retryButton) {
    if (typeof retryButton.addEventListener !== "function") {
      throw new TypeError("Retry button must support click event listeners.");
    }
    retryButton.addEventListener("click", () => {
      try {
        return Promise.resolve(onRetry()).catch(() => {});
      } catch {
        // Retry failures are reported through the workflow state callback.
      }
    });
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
