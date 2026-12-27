const BUSY = new Set(["sending", "verifying"]);
const CODE_READY = new Set(["code-sent", "invalid-code"]);

function assertTarget(value, name) {
  if (!value || typeof value.addEventListener !== "function") {
    throw new TypeError(name + " must be an event target element.");
  }
}

export function mountPhoneOtpView({
  phoneInput, otpInput, requestButton, verifyButton, status, controller,
  getCaptchaToken,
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
  if (getCaptchaToken !== undefined && typeof getCaptchaToken !== "function") {
    throw new TypeError("getCaptchaToken must be a function when provided.");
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
  const handleRequest = async () => {
    if (disposed || requestButton.disabled) return;
    requestButton.disabled = true;
    try {
      const captchaToken = getCaptchaToken ? await getCaptchaToken() : null;
      if (disposed) return;
      const requestOptions = typeof captchaToken === "string" && captchaToken.trim()
        ? { captchaToken: captchaToken.trim() }
        : undefined;
      await controller.requestCode(phoneInput.value, requestOptions);
    } catch {
      if (!disposed) {
        status.textContent = "تأیید ضدربات انجام نشد؛ دوباره تلاش کن.";
        requestButton.disabled = false;
      }
    }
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
