import { createAdsService } from "../services/ads.js";
import { normalizeSearchText } from "../features/search/normalize-search-text.js";

const PAGE_SIZE = 60;

function appendText(parent, tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = value == null ? "" : String(value);
  parent.append(node);
  return node;
}

const CATEGORY_SLUGS = Object.freeze({
  "ملک و زمین": "real-estate",
  "خودرو": "vehicles",
  "موبایل و دیجیتال": "digital",
  "لوازم منزل": "home-appliances",
  "کشاورزی و صنعتی": "agriculture-industry",
  "مغازه و کسب‌وکار": "business",
  "سایر کالاها": "other",
});

function categoryMatches(adCategory, selectedCategory) {
  if (!selectedCategory) return true;
  const selectedSlug = CATEGORY_SLUGS[selectedCategory] ?? selectedCategory;
  const adValue = String(adCategory ?? "");
  return adValue === selectedCategory || adValue === selectedSlug;
}

function renderCards(container, ads, query, category, province, city, hasMore) {
  const normalizedQuery = normalizeSearchText(query);
  const normalizedProvince = normalizeSearchText(province).replace(/\s/g, "");
  const normalizedCity = normalizeSearchText(city).replace(/\s/g, "");
  const visible = ads.filter((ad) => {
    if (!categoryMatches(ad.category, category)) return false;
    if (normalizedProvince && !normalizeSearchText(ad.province).replace(/\s/g, "").includes(normalizedProvince)) return false;
    if (normalizedCity && !normalizeSearchText(ad.city).replace(/\s/g, "").includes(normalizedCity)) return false;
    const searchable = [
      ad.title, ad.description, ad.category, ad.city,
      ad.province, ad.offered_item, ad.wanted_items,
    ].filter(Boolean).join(" ");
    const normalizedSearchable = normalizeSearchText(searchable);
    return normalizedSearchable.includes(normalizedQuery);
  });

  container.replaceChildren();
  if (!visible.length) {
    appendText(container, "p", "state", hasMore
      ? "در آگهی‌های بارگذاری‌شده موردی پیدا نشد؛ برای بررسی آگهی‌های بیشتر، دکمه نمایش آگهی‌های بیشتر را بزن."
      : "آگهی فعالی با این مشخصات پیدا نشد.");
    return;
  }

  for (const ad of visible) {
    const card = document.createElement("article");
    card.className = "ad";
    appendText(card, "span", "tag", ad.category || "بدون دسته‌بندی");
    appendText(card, "h3", "", ad.title || ad.offered_item || "آگهی معاوضه");
    if (ad.description) appendText(card, "p", "", ad.description);
    if (ad.offered_item) appendText(card, "p", "", `دارای: ${ad.offered_item}`);
    if (ad.wanted_items) appendText(card, "p", "", `خواسته: ${ad.wanted_items}`);
    if (ad.cash_difference !== null && ad.cash_difference !== undefined && ad.cash_difference !== "") {
      appendText(card, "p", "", `مابه‌التفاوت نقدی: ${Number(ad.cash_difference).toLocaleString("fa-IR")}`);
    }
    const location = [ad.city, ad.province].filter(Boolean).join("، ");
    if (location) appendText(card, "p", "", `📍 ${location}`);
    container.append(card);
  }
}

/**
 * Mounts the public marketplace view using injected DOM nodes and a read-only
 * data service. No global client, HTML string injection, or write operation.
 */
export function mountMarketplace({ client, elements }) {
  const required = ["list", "search", "categories"];
  for (const key of required) {
    if (!elements?.[key]) throw new TypeError(`Missing marketplace element: ${key}`);
  }

  const adsService = createAdsService(client);
  let ads = [];
  let selectedCategory = "";
  let disposed = false;
  let hasMore = true;
  let loadingMore = false;
  let lastLoadFailed = false;

  const render = () => renderCards(
    elements.list,
    ads,
    elements.search.value ?? "",
    selectedCategory,
    elements.province?.value ?? "",
    elements.city?.value ?? "",
    hasMore,
  );

  const updateLoadMore = () => {
    if (!elements.loadMore) return;
    elements.loadMore.hidden = !hasMore;
    elements.loadMore.disabled = loadingMore;
    elements.loadMore.textContent = loadingMore ? "در حال دریافت…" : "نمایش آگهی‌های بیشتر";
  };

  const onSearch = () => render();
  const onSearchButton = () => render();
  const onLoadMore = () => { void loadMore(); };
  const onCategory = (event) => {
    const button = event.target.closest?.("[data-category]");
    if (!button || !elements.categories.contains(button)) return;
    selectedCategory = button.dataset.category ?? "";
    for (const item of elements.categories.querySelectorAll("[data-category]")) {
      item.classList.toggle("active", item === button);
    }
    render();
  };

  async function loadMore() {
    if (disposed || loadingMore || !hasMore) return 0;
    loadingMore = true;
    updateLoadMore();
    try {
      const page = await adsService.listActive({ limit: PAGE_SIZE, offset: ads.length });
      if (disposed) return 0;
      ads = ads.concat(page);
      hasMore = page.length === PAGE_SIZE;
      render();
      return page.length;
    } catch {
      lastLoadFailed = true;
      if (!disposed) {
        if (ads.length > 0) render();
        else elements.list.replaceChildren();
        appendText(elements.list, "p", "state", "دریافت آگهی‌های بیشتر ممکن نشد؛ دوباره تلاش کن.");
      }
      return 0;
    } finally {
      loadingMore = false;
      updateLoadMore();
    }
  }

  elements.search.addEventListener("input", onSearch);
  elements.province?.addEventListener("input", onSearch);
  elements.city?.addEventListener("input", onSearch);
  elements.searchButton?.addEventListener("click", onSearchButton);
  elements.categories.addEventListener("click", onCategory);
  elements.loadMore?.addEventListener("click", onLoadMore);

  return Object.freeze({
    async load() {
      ads = [];
      hasMore = true;
      lastLoadFailed = false;
      const count = await loadMore();
      if (!disposed && !lastLoadFailed && count === 0 && ads.length === 0) {
        elements.list.replaceChildren();
        appendText(elements.list, "p", "state", "فعلاً آگهی فعالی برای نمایش وجود ندارد.");
      }
      return ads.length;
    },
    destroy() {
      disposed = true;
      elements.search.removeEventListener("input", onSearch);
      elements.province?.removeEventListener("input", onSearch);
      elements.city?.removeEventListener("input", onSearch);
      elements.searchButton?.removeEventListener("click", onSearchButton);
      elements.categories.removeEventListener("click", onCategory);
      elements.loadMore?.removeEventListener("click", onLoadMore);
      elements.list.replaceChildren();
    },
  });
}
