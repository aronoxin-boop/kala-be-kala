const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RPC_ACTIONS = Object.freeze({
  accept: "accept_swap_offer",
  reject: "reject_swap_offer",
  withdraw: "withdraw_swap_offer",
  expire: "expire_swap_offer",
  cancel: "cancel_swap_offer",
  complete: "complete_swap_offer",
  dispute: "dispute_swap_offer",
});
function assertUuid(value, label) {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) throw new TypeError(label + " معتبر نیست.");
  return value.toLowerCase();
}
function normalizeListingIds(values, label) {
  if (!Array.isArray(values) || values.length < 1 || values.length > 9) throw new TypeError(label + " باید بین ۱ تا ۹ آگهی داشته باشد.");
  const ids = values.map(value => assertUuid(value, "شناسه آگهی"));
  if (new Set(ids).size !== ids.length) throw new TypeError("یک آگهی را نمی‌توان بیش از یک بار در پیشنهاد آورد.");
  return ids;
}
function normalizeCash(cash) {
  if (cash == null) return null;
  if (!cash || typeof cash !== "object" || !["proposer", "recipient"].includes(cash.payerSide)) throw new TypeError("جهت پرداخت مابه‌التفاوت معتبر نیست.");
  if (!Number.isSafeInteger(cash.amountToman) || cash.amountToman < 1 || cash.amountToman > 900000000000000) throw new TypeError("مبلغ مابه‌التفاوت باید مبلغ صحیح و مثبت به تومان باشد.");
  const amountMinor = cash.amountToman * 10;
  if (!Number.isSafeInteger(amountMinor)) throw new TypeError("مبلغ مابه‌التفاوت بیش از محدوده مجاز است.");
  return { payer_side: cash.payerSide, amount_minor: String(amountMinor) };
}
function normalizeExpiry(value) {
  if (value == null) return null;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw new TypeError("زمان انقضای پیشنهاد معتبر نیست.");
  return new Date(value).toISOString();
}
export function createSwapOffersService(client) {
  if (!client || typeof client.rpc !== "function" || typeof client.auth?.getUser !== "function") throw new TypeError("An authenticated Supabase client is required.");
  async function requirePermanentUser() {
    const { data, error } = await client.auth.getUser();
    if (error) throw error;
    if (!data?.user?.id || data.user.is_anonymous !== false) {
      const authError = new Error("برای ثبت یا مدیریت پیشنهاد باید وارد یک حساب کاربری واقعی شوی.");
      authError.code = "AUTH_REQUIRED";
      throw authError;
    }
  }
  async function action(name, offerId) {
    assertUuid(offerId, "شناسه پیشنهاد");
    await requirePermanentUser();
    const { data, error } = await client.rpc(name, { p_offer_id: offerId });
    if (error) throw error;
    return data;
  }
  return Object.freeze({
    async submit({ targetListingId = null, offerId = null, proposerListingIds, recipientListingIds, cash = null, expiresAt = null } = {}) {
      const isCounter = offerId !== null;
      if (isCounter) assertUuid(offerId, "شناسه پیشنهاد");
      else assertUuid(targetListingId, "شناسه آگهی مقصد");
      const proposerIds = normalizeListingIds(proposerListingIds, "آگهی‌های پیشنهاددهنده");
      const recipientIds = normalizeListingIds(recipientListingIds, "آگهی‌های دریافت‌کننده");
      if (proposerIds.length + recipientIds.length > 10) throw new TypeError("هر پیشنهاد حداکثر می‌تواند ۱۰ آگهی داشته باشد.");
      if (proposerIds.some(id => recipientIds.includes(id))) throw new TypeError("یک آگهی نمی‌تواند متعلق به هر دو طرف باشد.");
      if (!isCounter && !recipientIds.includes(targetListingId.toLowerCase())) throw new TypeError("آگهی مقصد باید در سهم دریافت‌کننده باشد.");
      const items = [
        ...proposerIds.map(listing_id => ({ listing_id, giver: "proposer" })),
        ...recipientIds.map(listing_id => ({ listing_id, giver: "recipient" })),
      ];
      const cashTerms = normalizeCash(cash);
      const expiry = normalizeExpiry(expiresAt);
      await requirePermanentUser();
      const { data, error } = await client.rpc("submit_swap_offer", {
        p_target_listing_id: isCounter ? null : targetListingId.toLowerCase(),
        p_offer_id: isCounter ? offerId : null,
        p_items: items,
        p_cash: cashTerms,
        p_expires_at: expiry,
      });
      if (error) throw error;
      return assertUuid(data, "شناسه پیشنهاد ثبت‌شده");
    },
    accept(offerId) { return action(RPC_ACTIONS.accept, offerId); },
    reject(offerId) { return action(RPC_ACTIONS.reject, offerId); },
    withdraw(offerId) { return action(RPC_ACTIONS.withdraw, offerId); },
    expire(offerId) { return action(RPC_ACTIONS.expire, offerId); },
    cancel(offerId) { return action(RPC_ACTIONS.cancel, offerId); },
    complete(offerId) { return action(RPC_ACTIONS.complete, offerId); },
    dispute(offerId) { return action(RPC_ACTIONS.dispute, offerId); },
  });
}
