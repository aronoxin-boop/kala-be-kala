const PUBLIC_AD_FIELDS = [
  "id",
  "title",
  "description",
  "category",
  "city",
  "province",
  "offered_item",
  "wanted_items",
  "cash_difference",
  "created_at",
].join(",");

/**
 * Read-only public listing access. Writes are intentionally unavailable until
 * the reviewed listings schema, Auth flow, and RLS migrations are deployed.
 */
export function createAdsService(client) {
  if (!client || typeof client.from !== "function") {
    throw new TypeError("A configured Supabase client is required.");
  }

  return Object.freeze({
    async listByIds(ids = []) {
      const safeIds = Array.isArray(ids)
        ? [...new Set(ids.filter((id) => id !== null && id !== undefined).map((id) => String(id).trim()).filter((id) => id.length > 0 && id.length <= 80))].slice(0, 200)
        : [];
      if (safeIds.length === 0) return [];
      const { data, error } = await client
        .from("ads")
        .select(PUBLIC_AD_FIELDS)
        .eq("status", "active")
        .in("id", safeIds);

      if (error) throw error;
      return Array.isArray(data) ? data : [];
    },
    async listActive({ limit = 60, offset = 0 } = {}) {
      const safeLimit = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 100) : 60;
      const safeOffset = Number.isSafeInteger(offset) ? Math.max(offset, 0) : 0;
      const { data, error } = await client
        .from("ads")
        .select(PUBLIC_AD_FIELDS)
        .eq("status", "active")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(safeOffset, safeOffset + safeLimit - 1);

      if (error) throw error;
      return Array.isArray(data) ? data : [];
    },
  });
}
