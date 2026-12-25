const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const E164_PATTERN = /^\\+[1-9][0-9]{7,14}$/;

function assertListingId(listingId) {
  if (typeof listingId !== "string" || !UUID_PATTERN.test(listingId)) {
    throw new TypeError("شناسه آگهی معتبر نیست.");
  }
}

function assertPhone(phoneE164) {
  if (phoneE164 !== null && (typeof phoneE164 !== "string" || !E164_PATTERN.test(phoneE164))) {
    throw new TypeError("شماره باید با قالب بین‌المللی E.164 وارد شود.");
  }
}

export function createListingContactsService(client) {
  if (!client || typeof client.rpc !== "function" || typeof client.auth?.getUser !== "function") {
    throw new TypeError("An authenticated Supabase client is required.");
  }

  async function requirePermanentUser() {
    const { data, error } = await client.auth.getUser();
    if (error) throw error;
    const user = data?.user;
    if (!user?.id || user.is_anonymous !== false) {
      const error = new Error("برای مشاهده یا مدیریت شماره تماس باید وارد یک حساب واقعی شوید.");
      error.code = "AUTH_REQUIRED";
      throw error;
    }
    return user;
  }

  return Object.freeze({
    async reveal(listingId) {
      assertListingId(listingId);
      await requirePermanentUser();
      const { data, error } = await client.rpc("get_listing_contact", {
        p_listing_id: listingId,
      });
      if (error) throw error;
      if (data !== null && typeof data !== "string") {
        throw new TypeError("پاسخ سرویس شماره تماس معتبر نیست.");
      }
      return data;
    },

    async set(listingId, phoneE164) {
      assertListingId(listingId);
      assertPhone(phoneE164);
      await requirePermanentUser();
      const { data, error } = await client.rpc("set_listing_contact", {
        p_listing_id: listingId,
        p_phone_e164: phoneE164,
      });
      if (error) throw error;
      if (data !== true) {
        throw new Error("ذخیره اطلاعات تماس تأیید نشد.");
      }
      return true;
    },
  });
}
