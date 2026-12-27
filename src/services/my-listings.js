export function createMyListingsService(client) {
  if (!client || typeof client.from !== "function" || typeof client.auth?.getUser !== "function") {
    throw new TypeError("An authenticated Supabase client is required.");
  }
  return Object.freeze({
    async listActive() {
      const { data: authData, error: authError } = await client.auth.getUser();
      if (authError) throw authError;
      const user = authData?.user;
      if (!user?.id || user.is_anonymous !== false) {
        const error = new Error("برای انتخاب آگهی باید وارد حساب کاربری واقعی شوی.");
        error.code = "AUTH_REQUIRED";
        throw error;
      }
      const { data, error } = await client.from("listings")
        .select("id,title,offered_item")
        .eq("owner_id", user.id)
        .eq("status", "active")
        .not("published_at", "is", null)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      if (!Array.isArray(data)) throw new TypeError("فهرست آگهی‌های کاربر معتبر نیست.");
      return data.map(row => {
        if (typeof row?.id !== "string" || typeof row?.title !== "string") {
          throw new TypeError("اطلاعات یکی از آگهی‌ها معتبر نیست.");
        }
        return Object.freeze({
          id: row.id,
          title: row.title,
          offeredItem: typeof row.offered_item === "string" ? row.offered_item : "",
        });
      });
    },
  });
}
