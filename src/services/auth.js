import { normalizeIranianMobile, normalizeIranianOtp } from "./iranian-phone.js";

const isAllowedRedirect = (value) => {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname));
  } catch {
    return false;
  }
};

/**
 * Browser-auth adapter. Phone OTP calls are provider-agnostic, but will fail
 * until Phone Auth and a verified SMS delivery path are explicitly configured.
 */
export function createAuthService(client, { redirectTo } = {}) {
  const auth = client?.auth;
  if (!auth || typeof auth.getUser !== "function"
    || typeof auth.signInWithOAuth !== "function"
    || typeof auth.signInWithOtp !== "function"
    || typeof auth.verifyOtp !== "function"
    || typeof auth.signOut !== "function"
    || typeof auth.onAuthStateChange !== "function") {
    throw new TypeError("A configured Supabase Auth client is required.");
  }

  return Object.freeze({
    async getCurrentUser() {
      const { data, error } = await auth.getUser();
      if (error) throw error;
      return data?.user ?? null;
    },

    async requestPhoneOtp(input, { captchaToken } = {}) {
      const phone = normalizeIranianMobile(input);
      if (!phone) throw new TypeError("شماره موبایل ایران معتبر نیست.");
      const options = { channel: "sms", shouldCreateUser: true };
      if (typeof captchaToken === "string" && captchaToken.trim()) {
        options.captchaToken = captchaToken.trim();
      }
      const { data, error } = await auth.signInWithOtp({ phone, options });
      if (error) throw error;
      return data ?? null;
    },

    async verifyPhoneOtp(input, token) {
      const phone = normalizeIranianMobile(input);
      if (!phone) throw new TypeError("شماره موبایل ایران معتبر نیست.");
      const otp = normalizeIranianOtp(token);
      if (!otp) throw new TypeError("کد تأیید باید شش رقم باشد.");
      const { data, error } = await auth.verifyOtp({ phone, token: otp, type: "sms" });
      if (error) throw error;
      const { data: verified, error: verificationError } = await auth.getUser();
      if (verificationError) throw verificationError;
      if (!verified?.user?.id) throw new Error("Auth user verification failed.");
      return { ...(data ?? {}), user: verified.user };
    },

    async signInWithGoogle() {
      if (!isAllowedRedirect(redirectTo)) {
        throw new Error("An exact HTTPS redirect URL must be configured before OAuth sign-in.");
      }
      const { data, error } = await auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo },
      });
      if (error) throw error;
      return data ?? null;
    },

    async signOut() {
      const { error } = await auth.signOut({ scope: "local" });
      if (error) throw error;
    },

    onAuthStateChange(callback) {
      if (typeof callback !== "function") {
        throw new TypeError("An auth state callback is required.");
      }
      const { data } = auth.onAuthStateChange((event, session) => {
        callback(event, session);
      });
      return () => data?.subscription?.unsubscribe?.();
    },
  });
}
