/**
 * Draft-only write adapter. The database RPC must be installed and RLS-tested
 * before this service is wired to the live form.
 *
 * Intentionally calls one atomic RPC; it never inserts parent/child rows
 * separately and never accepts owner_id or a publication status from callers.
 */
import { validateListingDraft } from "../features/listings/validation.js";

export function createListingDraftService(client) {
  if (!client || typeof client.rpc !== "function" || typeof client.auth?.getUser !== "function") {
    throw new TypeError("An authenticated Supabase client is required.");
  }

  return Object.freeze({
    async createDraft(input) {
      const validation = validateListingDraft(input);
      if (!validation.valid) {
        const error = new Error("اطلاعات آگهی کامل یا معتبر نیست.");
        error.validation = validation.errors;
        throw error;
      }

      const { data: userData, error: userError } = await client.auth.getUser();
      if (userError) throw userError;
      if (!userData?.user?.id) throw new Error("برای ثبت پیش‌نویس ابتدا وارد حساب شو.");

      const value = validation.value;
      const direction = value.cashDirection === "pay"
        ? "owner_pays"
        : value.cashDirection === "receive" ? "owner_receives" : "none";

      const { data, error } = await client.rpc("create_listing_draft", {
        p_title: value.title,
        p_category_slug: value.category,
        p_province: value.province,
        p_city: value.city,
        p_offered_item: input.offeredItem ?? input.offered_item,
        p_description: value.description,
        p_wants: value.wants,
        p_cash_direction: direction,
        p_cash_amount: value.cashAmount,
      });
      if (error) throw error;
      return data;
    },
  });
}
