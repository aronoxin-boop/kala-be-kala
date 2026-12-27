const PUBLIC_LISTING_FIELDS = [
  "id",
  "title",
  "description",
  "province_name",
  "city_name",
  "offered_item",
  "created_at",
  "category:categories!inner(slug,name_fa)",
  "listing_wants(description,priority,created_at)",
  "listing_cash_terms(direction,amount_minor,currency_code)",
].join(",");

function mapPublicListing(row) {
  const wants = Array.isArray(row.listing_wants)
    ? [...row.listing_wants].sort((a, b) => {
        const priority = Number(b.priority ?? 0) - Number(a.priority ?? 0);
        if (priority) return priority;
        return String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""));
      })
    : [];
  const cash = Array.isArray(row.listing_cash_terms)
    ? row.listing_cash_terms[0]
    : row.listing_cash_terms;
  const amountMinor = cash?.amount_minor;
  const amountToman = amountMinor === null || amountMinor === undefined
    ? null
    : Number(amountMinor) / 10;

  return {
    id: String(row.id),
    title: row.title ?? "",
    description: row.description ?? "",
    category: row.category?.name_fa ?? row.category?.slug ?? "",
    category_slug: row.category?.slug ?? "",
    city: row.city_name ?? "",
    province: row.province_name ?? "",
    offered_item: row.offered_item ?? "",
    wanted_items: wants
      .map((item) => typeof item.description === "string" ? item.description.trim() : "")
      .filter(Boolean)
      .join("، "),
    cash_direction: cash?.direction ?? "none",
    cash_amount_toman: Number.isSafeInteger(amountToman) && amountToman > 0
      ? amountToman
      : null,
    created_at: row.created_at ?? null,
  };
}

/**
 * Public feed adapter. The historical module name is retained for compatibility,
 * but the canonical source is the UUID listings schema, not the legacy numeric ads table.
 * RLS remains the authority for publication, expiry and deletion visibility.
 */
export function createAdsService(client) {
  if (!client || typeof client.from !== "function") {
    throw new TypeError("A configured Supabase client is required.");
  }

  return Object.freeze({
    async listByIds(ids = []) {
      const safeIds = Array.isArray(ids)
        ? [...new Set(ids
            .filter((id) => id !== null && id !== undefined)
            .map((id) => String(id).trim())
            .filter((id) => id.length > 0 && id.length <= 80))]
            .slice(0, 200)
        : [];
      if (safeIds.length === 0) return [];
      const { data, error } = await client
        .from("listings")
        .select(PUBLIC_LISTING_FIELDS)
        .eq("status", "active")
        .in("id", safeIds);

      if (error) throw error;
      return Array.isArray(data) ? data.map(mapPublicListing) : [];
    },

    async listActive({ limit = 60, offset = 0 } = {}) {
      const safeLimit = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 100) : 60;
      const safeOffset = Number.isSafeInteger(offset) ? Math.max(offset, 0) : 0;
      const { data, error } = await client
        .from("listings")
        .select(PUBLIC_LISTING_FIELDS)
        .eq("status", "active")
        .order("published_at", { ascending: false })
        .order("id", { ascending: false })
        .range(safeOffset, safeOffset + safeLimit - 1);

      if (error) throw error;
      return Array.isArray(data) ? data.map(mapPublicListing) : [];
    },
  });
}
