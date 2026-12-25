const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TARGET_KINDS = new Set(["listing", "message"]);
const REASONS = new Set([
  "sexualized_listing",
  "sexual_solicitation",
  "fetish_or_sexualized_exchange",
  "unwanted_sexual_message",
  "explicit_or_nudity",
  "harassment_or_pressure",
  "threat_or_blackmail",
  "minor_safety",
  "spam_or_scam",
  "other",
]);

function assertUuid(value, label) {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new TypeError(`${label} معتبر نیست.`);
  }
}

export function createContentReportsService(client) {
  if (!client || typeof client.rpc !== "function" || typeof client.auth?.getUser !== "function") {
    throw new TypeError("An authenticated Supabase client is required.");
  }

  async function requirePermanentUser() {
    const { data, error } = await client.auth.getUser();
    if (error) throw error;
    const user = data?.user;
    if (!user?.id || user.is_anonymous !== false) {
      const error = new Error("برای ثبت یا پیگیری گزارش باید وارد یک حساب واقعی شوید.");
      error.code = "AUTH_REQUIRED";
      throw error;
    }
    return user;
  }

  return Object.freeze({
    async submit({ targetKind, targetId, reasonCode, details = null }) {
      if (!TARGET_KINDS.has(targetKind)) {
        throw new TypeError("نوع محتوای گزارش‌شده معتبر نیست.");
      }
      assertUuid(targetId, "شناسه محتوای گزارش‌شده");
      if (!REASONS.has(reasonCode)) {
        throw new TypeError("دلیل گزارش معتبر نیست.");
      }
      if (details !== null && (typeof details !== "string" || details.trim().length > 1000)) {
        throw new TypeError("توضیحات گزارش حداکثر ۱۰۰۰ نویسه است.");
      }
      await requirePermanentUser();
      const { data, error } = await client.rpc("submit_content_report", {
        p_target_kind: targetKind,
        p_target_id: targetId,
        p_reason_code: reasonCode,
        p_details: details?.trim() || null,
      });
      if (error) throw error;
      assertUuid(data, "شناسه گزارش");
      return data;
    },

    async listMine() {
      await requirePermanentUser();
      const { data, error } = await client.rpc("list_my_content_reports");
      if (error) throw error;
      if (!Array.isArray(data)) {
        throw new TypeError("فهرست گزارش‌ها معتبر نیست.");
      }
      return data;
    },
  });
}
