const BUSY_STATUSES = new Set(["redirecting", "redirect-pending"]);

function assertElement(element, name) {
  if (!element || typeof element.addEventListener !== "function") {
    throw new TypeError(name + " must be an event target element.");
  }
}

export function mountAuthEntryView({ button, status, controller }) {
  assertElement(button, "button");
  if (!status || !("textContent" in status)) {
    throw new TypeError("status must be a text element.");
  }
  if (!controller || typeof controller.getState !== "function"
    || typeof controller.signInWithGoogle !== "function") {
    throw new TypeError("A valid auth entry controller is required.");
  }

  let disposed = false;
  const render = state => {
    if (disposed) return;
    status.textContent = state.message;
    button.disabled = state.status === "unconfigured" || BUSY_STATUSES.has(state.status);
    button.setAttribute?.("aria-busy", String(BUSY_STATUSES.has(state.status)));
  };
  const handleClick = () => {
    if (!disposed && !button.disabled) void controller.signInWithGoogle();
  };

  render(controller.getState());
  button.addEventListener("click", handleClick);

  return Object.freeze({
    update: render,
    destroy() {
      if (disposed) return;
      disposed = true;
      button.removeEventListener?.("click", handleClick);
    },
  });
}
