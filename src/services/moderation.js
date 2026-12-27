const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ACTIONS = new Set(["dismiss", "hide_listing", "hide_message", "restrict_chat"]);
const OPEN_STATUSES = new Set(["pending", "under_review"]);
const PRIORITIES = new Set(["urgent", "high", "normal"]);

function isUuid(value) {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function normalizeQueueRow(row) {
  if (!row || typeof row !== "object" ||
      !isUuid(row.report_id) || !isUuid(row.reporter_id) ||
      !["listing", "message"].includes(row.target_kind) ||
      !isUuid(row.target_id) ||
      (row.reported_user_id !== null && !isUuid(row.reported_user_id)) ||
      typeof row.reason_code !== "string" ||
      !PRIORITIES.has(row.priority) || !OPEN_STATUSES.has(row.status) ||
      typeof row.created_at !== "string" || !Number.isFinite(Date.parse(row.created_at)) ||
      (row.details !== null && typeof row.details !== "string") ||
      !row.context_snapshot || typeof row.context_snapshot !== "object" ||
      Array.isArray(row.context_snapshot)) {
    throw new TypeError("داده دریافتی صف بازبینی معتبر نیست.");
  }

  return Object.freeze({
    reportId: row.report_id,
    reporterId: row.reporter_id,
    targetKind: row.target_kind,
    targetId: row.target_id,
    reportedUserId: row.reported_user_id,
    reasonCode: row.reason_code,
    details: row.details,
    context: Object.freeze({ ...row.context_snapshot }),
    priority: row.priority,
    status: row.status,
    createdAt: row.created_at,
  });
}

export function createModerationService(client) {
  if (!client || typeof client.rpc !== "function" || typeof client.auth?.getUser !== "function") {
    throw new TypeError("An authenticated Supabase client is required.");
  }

  async function requirePermanentUser() {
    const { data, error } = await client.auth.getUser();
    if (error) throw error;
    const user = data?.user;
    if (!user?.id || user.is_anonymous !== false) {
      const error = new Error("برای دسترسی به ابزار بازبینی باید وارد حساب واقعی شوید.");
      error.code = "AUTH_REQUIRED";
      throw error;
    }
    return user;
  }

  return Object.freeze({
    async listQueue({ limit = 50 } = {}) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new TypeError("تعداد گزارش‌های درخواستی باید بین ۱ تا ۱۰۰ باشد.");
      }
      await requirePermanentUser();
      const { data, error } = await client.rpc("get_moderation_report_queue", {
        p_limit: limit,
      });
      if (error) throw error;
      if (!Array.isArray(data)) {
        throw new TypeError("پاسخ صف بازبینی معتبر نیست.");
      }
      return Object.freeze(data.map(normalizeQueueRow));
    },

    async resolve({ reportId, action, note = null, restrictionHours = 24 }) {
      if (!isUuid(reportId)) throw new TypeError("شناسه گزارش معتبر نیست.");
      if (!ACTIONS.has(action)) throw new TypeError("اقدام بازبینی معتبر نیست.");
      if (note !== null && (typeof note !== "string" || note.trim().length > 1000)) {
        throw new TypeError("یادداشت بازبینی حداکثر ۱۰۰۰ نویسه است.");
      }
      if (action === "restrict_chat" &&
          (!Number.isInteger(restrictionHours) || restrictionHours < 1 || restrictionHours > 720)) {
        throw new TypeError("مدت محدودیت چت باید بین ۱ تا ۷۲۰ ساعت باشد.");
      }
      await requirePermanentUser();
      const { data, error } = await client.rpc("resolve_content_report", {
        p_report_id: reportId,
        p_action: action,
        p_note: note?.trim() || null,
        p_restriction_hours: action === "restrict_chat" ? restrictionHours : 24,
      });
      if (error) throw error;
      if (data !== true) {
        throw new TypeError("نتیجه عملیات بازبینی از سرور تأیید نشد.");
      }
      return true;
    },
  });
}
