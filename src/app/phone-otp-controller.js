import { normalizeIranianMobile, normalizeIranianOtp } from "../services/iranian-phone.js";

/**
 * Supabase Auth exposes HTTP status and stable error codes on AuthApiError.
 * Do not parse error messages: they may contain provider diagnostics or PII.
 */
function isAuthRateLimitError(error) {
  return error?.status === 429
    || error?.statusCode === 429
    || ["over_request_rate_limit", "over_sms_send_rate_limit"].includes(error?.code);
}

/**
 * Coordinates the phone OTP UI. The configuration gate stays closed until
 * the beta SMS provider, Supabase Phone Auth and abuse controls are approved.
 * The local resend cooldown is UX-only; provider/Auth rate limits remain mandatory.
 */
export function createPhoneOtpController({
  authService,
  isConfigured = false,
  captchaRequired = true,
  onState,
  cooldownMs = 60_000,
  now = () => Date.now(),
} = {}) {
  if (!authService || typeof authService.requestPhoneOtp !== "function"
    || typeof authService.verifyPhoneOtp !== "function"
    || typeof onState !== "function" || typeof isConfigured !== "boolean"
    || typeof captchaRequired !== "boolean"
    || !Number.isFinite(cooldownMs) || cooldownMs < 1 || typeof now !== "function") {
    throw new TypeError("Phone OTP service, configuration, clock and state callback are required.");
  }

  let disposed = false;
  let pending = false;
  let phone = null;
  let nextRequestAt = 0;

  const publish = (status, message, extra = {}) => {
    if (!disposed) onState(Object.freeze({ status, message, ...extra }));
  };

  return Object.freeze({
    getState() {
      return Object.freeze({
        status: isConfigured ? "phone-entry" : "unconfigured",
        message: isConfigured
          ? "شماره موبایل ایران را وارد کن."
          : "ورود پیامکی پس از تأیید سرویس پیامک فعال می‌شود.",
      });
    },

    async requestCode(input, { captchaToken } = {}) {
      if (disposed || pending) return Object.freeze({ started: false, reason: "busy-or-disposed" });
      if (!isConfigured) {
        publish("unconfigured", "ورود پیامکی هنوز پیکربندی و تأیید نشده است.");
        return Object.freeze({ started: false, reason: "not-configured" });
      }
      const normalized = normalizeIranianMobile(input);
      if (!normalized) {
        publish("invalid-phone", "شماره موبایل ایران معتبر نیست؛ نمونه: 09123456789");
        return Object.freeze({ started: false, reason: "invalid-phone" });
      }
      const remaining = nextRequestAt - now();
      if (remaining > 0) {
        publish("cooldown", "برای ارسال دوباره کد کمی صبر کن.", { retryAfterMs: remaining });
        return Object.freeze({ started: false, reason: "cooldown", retryAfterMs: remaining });
      }
      if (captchaRequired && !(typeof captchaToken === "string" && captchaToken.trim())) {
        publish("captcha-required", "برای ادامه، تأیید ضدربات را کامل کن.");
        return Object.freeze({ started: false, reason: "captcha-required" });
      }

      pending = true;
      phone = normalized;
      publish("sending", "در حال درخواست کد تأیید…");
      try {
        const requestOptions = typeof captchaToken === "string" && captchaToken.trim()
          ? { captchaToken: captchaToken.trim() }
          : undefined;
        await authService.requestPhoneOtp(phone, requestOptions);
        nextRequestAt = now() + cooldownMs;
        publish("code-sent", "کد تأیید ارسال شد؛ آن را وارد کن.", {
          phone,
          retryAfterMs: cooldownMs,
        });
        return Object.freeze({ started: true, status: "code-sent" });
      } catch (error) {
        if (isAuthRateLimitError(error)) {
          publish("rate-limited", "درخواست‌های زیادی ثبت شده است؛ کمی صبر کن و دوباره تلاش کن.");
          return Object.freeze({ started: false, reason: "rate-limited" });
        }
        publish("error", "ارسال کد انجام نشد؛ بعداً دوباره تلاش کن.");
        return Object.freeze({ started: false, reason: "request-failed" });
      } finally {
        pending = false;
      }
    },

    async verifyCode(token) {
      if (disposed || pending) return Object.freeze({ verified: false, reason: "busy-or-disposed" });
      if (!isConfigured) return Object.freeze({ verified: false, reason: "not-configured" });
      if (!phone) {
        publish("phone-required", "ابتدا شماره موبایل را ثبت کن.");
        return Object.freeze({ verified: false, reason: "phone-required" });
      }
      const otp = normalizeIranianOtp(token);
      if (!otp) {
        publish("invalid-code", "کد تأیید باید شش رقم باشد.");
        return Object.freeze({ verified: false, reason: "invalid-code" });
      }

      pending = true;
      publish("verifying", "در حال بررسی کد تأیید…", { phone });
      try {
        const result = await authService.verifyPhoneOtp(phone, otp);
        const userId = result?.user?.id ?? result?.session?.user?.id ?? null;
        if (typeof userId !== "string" || !userId.trim()) {
          throw new Error("Verified Auth user is required before reporting success.");
        }
        publish("verified", "ورود تأیید شد.", { userId });
        return Object.freeze({ verified: true, status: "verified", userId });
      } catch (error) {
        if (isAuthRateLimitError(error)) {
          publish("rate-limited", "تلاش‌های زیادی انجام شده است؛ کمی صبر کن و دوباره تلاش کن.");
          return Object.freeze({ verified: false, reason: "rate-limited" });
        }
        publish("error", "کد تأیید معتبر نیست یا منقضی شده است.");
        return Object.freeze({ verified: false, reason: "verification-failed" });
      } finally {
        pending = false;
      }
    },

    reset() {
      if (pending) return false;
      phone = null;
      publish(isConfigured ? "phone-entry" : "unconfigured",
        isConfigured ? "شماره موبایل ایران را وارد کن." : "ورود پیامکی هنوز فعال نیست.");
      return true;
    },

    dispose() {
      disposed = true;
      pending = false;
      phone = null;
    },
  });
}
