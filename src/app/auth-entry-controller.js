/**
 * Coordinates the OAuth entry action without claiming authentication before
 * the verified PKCE callback completes. Provider configuration stays external.
 */
export function createAuthEntryController({ authService, isConfigured = false, onState }) {
  if (!authService || typeof authService.signInWithGoogle !== "function"
    || typeof onState !== "function" || typeof isConfigured !== "boolean") {
    throw new TypeError("Auth service, configuration flag, and state callback are required.");
  }

  let pending = false;
  let disposed = false;

  const publish = (status, message) => {
    if (!disposed) onState(Object.freeze({ status, message }));
  };

  return Object.freeze({
    getState() {
      if (!isConfigured) {
        return Object.freeze({
          status: "unconfigured",
          message: "ورود تا تعیین نشانی بازگشت و فعال‌سازی امن ارائه‌دهنده غیرفعال است.",
        });
      }
      return Object.freeze({ status: "idle", message: "برای ورود، حساب Google را انتخاب کن." });
    },

    async signInWithGoogle() {
      if (disposed || pending) return Object.freeze({ started: false, reason: "busy-or-disposed" });
      if (!isConfigured) {
        publish("unconfigured", "ورود هنوز پیکربندی نشده و در دسترس نیست.");
        return Object.freeze({ started: false, reason: "not-configured" });
      }

      pending = true;
      publish("redirecting", "در حال آماده‌سازی انتقال امن به Google…");
      try {
        await authService.signInWithGoogle();
        // OAuth SDK normally navigates away. If it returns, do not claim login:
        // only auth-return + auth.getUser verification can establish identity.
        publish("redirect-pending", "درخواست ورود ارسال شد؛ تأیید نهایی پس از بازگشت امن انجام می‌شود.");
        return Object.freeze({ started: true, status: "redirect-pending" });
      } catch {
        publish("error", "ورود آغاز نشد؛ تنظیمات اتصال را بررسی کن و دوباره تلاش کن.");
        return Object.freeze({ started: false, reason: "provider-error" });
      } finally {
        pending = false;
      }
    },

    dispose() {
      disposed = true;
      pending = false;
    },
  });
}
