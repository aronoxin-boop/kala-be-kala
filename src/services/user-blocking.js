const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function assertUuid(value, label) {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) throw new TypeError(label + " معتبر نیست.");
}
export function createUserBlockingService(client) {
  if (!client || typeof client.rpc !== "function" || typeof client.auth?.getUser !== "function") throw new TypeError("An authenticated Supabase client is required.");
  async function requirePermanentUser() {
    const { data, error } = await client.auth.getUser();
    if (error) throw error;
    if (!data?.user?.id || data.user.is_anonymous !== false) {
      const authError = new Error("برای مدیریت مسدودسازی باید وارد یک حساب کاربری واقعی شوی.");
      authError.code = "AUTH_REQUIRED";
      throw authError;
    }
  }
  return Object.freeze({
    async blockListingOwner(listingId) {
      assertUuid(listingId, "شناسه آگهی");
      await requirePermanentUser();
      const { data, error } = await client.rpc("block_listing_owner", { p_listing_id: listingId });
      if (error) throw error;
      if (data !== true) throw new Error("Block operation was not confirmed.");
      return true;
    },
    async listBlockedUsers() {
      await requirePermanentUser();
      const { data, error } = await client.rpc("list_my_blocked_users");
      if (error) throw error;
      if (!Array.isArray(data)) throw new TypeError("Blocked-user list is invalid.");
      return data.map(row => {
        assertUuid(row?.blocked_user_id, "شناسه کاربر");
        return Object.freeze({ userId: row.blocked_user_id, blockedAt: typeof row.blocked_at === "string" ? row.blocked_at : null });
      });
    },
    async unblockUser(userId) {
      assertUuid(userId, "شناسه کاربر");
      await requirePermanentUser();
      const { data, error } = await client.rpc("unblock_user", { p_blocked_id: userId });
      if (error) throw error;
      if (data !== true && data !== false) throw new Error("Unblock operation was not confirmed.");
      return data;
    },
  });
}
