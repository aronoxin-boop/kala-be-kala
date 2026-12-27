const BUSY = new Set(["sending", "verifying"]);
const CODE_READY = new Set(["code-sent", "invalid-code", "verification-pending"]);

function assertTarget(value, name) {
  if (!value || typeof value.addEventListener !== "function") {
    throw new TypeError(name + " must be an event target element.");
  }
}

export function mountPhoneOtpView({
  phoneInput, otpInput, requestButton, verifyButton, status, controller,
}) {
  for (const [value, name] of [
    [phoneInput, "phoneInput"], [otpInput, "otpInput"],
    [requestButton, "requestButton"], [verifyButton, "verifyButton"],
  ]) assertTarget(value, name);
  if (!status || !("textContent" in status)) throw new TypeError("status must be a text element.");
  if (!controller || typeof controller.getState !== "function"
    || typeof controller.requestCode !== "function" || typeof controller.verifyCode !== "function") {
    throw new TypeError("A valid phone OTP controller is required.");
  }

  let disposed = false;
  const render = state => {
    if (disposed) return;
    status.textContent = state.message;
    const unavailable = state.status === "unconfigured";
    const busy = BUSY.has(state.status);
    const codeReady = CODE_READY.has(state.status);
    phoneInput.disabled = unavailable || busy || codeReady || state.status === "verified";
    otpInput.disabled = unavailable || busy || !codeReady;
    requestButton.disabled = unavailable || busy || codeReady || state.status === "verified"
      || state.status === "cooldown";
    verifyButton.disabled = unavailable || busy || !codeReady;
    requestButton.setAttribute?.("aria-busy", String(state.status === "sending"));
    verifyButton.setAttribute?.("aria-busy", String(state.status === "verifying"));
  };
  const handleRequest = () => {
    if (!disposed && !requestButton.disabled) void controller.requestCode(phoneInput.value);
  };
  const handleVerify = () => {
    if (!disposed && !verifyButton.disabled) void controller.verifyCode(otpInput.value);
  };

  render(controller.getState());
  requestButton.addEventListener("click", handleRequest);
  verifyButton.addEventListener("click", handleVerify);

  return Object.freeze({
    update: render,
    destroy() {
      if (disposed) return;
      disposed = true;
      requestButton.removeEventListener?.("click", handleRequest);
      verifyButton.removeEventListener?.("click", handleVerify);
    },
  });
}
