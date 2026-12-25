/**
 * Draft-only write adapter. The database RPC must be installed and RLS-tested
 * before this service is wired to the live form.
 *
 * Intentionally calls one atomic RPC; it never inserts parent/child rows
 * separately and never accepts owner_id or a publication status from callers.
 */
import { validateListingDraft } from "../features/listings/validation.js";
import { getCategorySlug } from "../features/listings/category-attributes.js";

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

      // Never silently discard selected media: uploads are not yet wired to this
      // draft transaction, so fail closed until the reservation/finalization flow exists.
      if (Object.keys(validation.value.categoryAttributes ?? {}).length > 0) {
        throw new Error("ذخیره مشخصات اختصاصی دسته‌بندی هنوز در مسیر امن پایگاه داده فعال نشده است؛ فعلاً این فیلدها را خالی بگذار.");
      }

      if (validation.value.files.length > 0) {
        throw new Error("آپلود عکس و ویدئو هنوز فعال نشده است؛ فایل‌ها را حذف کن و بعداً دوباره تلاش کن.");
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
        p_category_slug: getCategorySlug(value.category),
        p_province: value.province,
        p_city: value.city,
        p_offered_item: value.offeredItem,
        p_description: value.description,
        p_wants: value.wants,
        p_cash_direction: direction,
        p_cash_amount_minor: value.cashAmount === null ? null : value.cashAmount * 10,
      });
      if (error) throw error;
      return data;
    },
  });
}
