/**
 * Coordinates first-login profile creation without trusting a client-supplied
 * profile identity. The profile service re-reads Auth identity on every write.
 */
export function createProfileBootstrapController({ profileService, onState }) {
  if (!profileService || typeof profileService.ensureCurrentUserProfile !== "function"
    || typeof onState !== "function") {
    throw new TypeError("Profile service and state callback are required.");
  }

  let activeUserId = null;
  let pending = false;
  let complete = false;

  const publish = (status, message, extra = {}) => {
    onState(Object.freeze({ status, message, ...extra }));
  };

  async function ensure(expectedUserId, displayName) {
    try {
      const result = await profileService.ensureCurrentUserProfile({
        expectedUserId,
        ...(displayName ? { displayName } : {}),
      });
      if (activeUserId !== expectedUserId) return;
      pending = false;
      complete = true;
      publish("ready", result.created ? "پروفایل ساخته شد." : "پروفایل کاربری آماده است.", result);
    } catch (error) {
      if (activeUserId !== expectedUserId) return;
      pending = false;
      if (/نام نمایشی/.test(error?.message ?? "")) {
        publish("needs-name", "برای تکمیل پروفایل، یک نام نمایشی انتخاب کن.");
      } else {
        publish("error", "ساخت پروفایل انجام نشد؛ پس از بررسی اتصال دوباره تلاش کن.");
      }
    }
  }

  return Object.freeze({
    start(user) {
      if (!user?.id) {
        activeUserId = null;
        pending = false;
        complete = false;
        publish("signed-out", "برای ساخت پروفایل ابتدا وارد حساب شو.");
        return;
      }
      if (activeUserId === user.id && (pending || complete)) return;
      activeUserId = user.id;
      pending = true;
      complete = false;
      publish("checking", "در حال بررسی پروفایل…");
      // Defer DB work until the synchronous Supabase auth callback has returned.
      Promise.resolve().then(() => ensure(user.id));
    },

    async submitDisplayName(displayName) {
      if (!activeUserId || pending || complete) return;
      const expectedUserId = activeUserId;
      pending = true;
      publish("checking", "در حال تکمیل پروفایل…");
      await ensure(expectedUserId, displayName);
    },

    retry() {
      if (!activeUserId || pending || complete) return;
      pending = true;
      const expectedUserId = activeUserId;
      publish("checking", "در حال تلاش دوباره…");
      Promise.resolve().then(() => ensure(expectedUserId));
    },

    reset() {
      activeUserId = null;
      pending = false;
      complete = false;
      publish("signed-out", "برای ساخت پروفایل ابتدا وارد حساب شو.");
    },
  });
}
