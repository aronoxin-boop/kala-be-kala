import { createAdsService } from "../services/ads.js";
import { createSavedAdsStore } from "../services/saved-ads.js";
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

function renderCards(container, ads, query, category, province, city, hasMore, savedStore, savedOnly, onToggleSaved, onReport, onBlock, onOffer) {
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
    return normalizeSearchText(searchable).includes(normalizedQuery);
  });

  container.replaceChildren();
  if (!visible.length) {
    appendText(container, "p", "state", savedOnly && ads.length === 0
      ? "هنوز آگهی‌ای ذخیره نکرده‌ای؛ با زدن دکمه «ذخیره آگهی» آن را اینجا نگه دار."
      : hasMore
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
    if ((ad.cash_direction === "owner_pays" || ad.cash_direction === "owner_receives") &&
        Number.isSafeInteger(ad.cash_amount_toman) && ad.cash_amount_toman > 0) {
      const direction = ad.cash_direction === "owner_pays" ? "پرداخت" : "دریافت";
      appendText(card, "p", "", `${direction} مابه‌التفاوت: ${ad.cash_amount_toman.toLocaleString("fa-IR")} تومان`);
    }
    const location = [ad.city, ad.province].filter(Boolean).join("، ");
    if (location) appendText(card, "p", "", `📍 ${location}`);
    const reportButton = appendText(card, "button", "report-ad-button", "گزارش تخلف");
    reportButton.type = "button";
    reportButton.dataset.reportListing = String(ad.id);
    reportButton.setAttribute("aria-label", "گزارش تخلف درباره آگهی " + (ad.title || ad.offered_item || ""));
    reportButton.addEventListener("click", () => onReport({ targetKind: "listing", targetId: String(ad.id) }));
    const blockButton = appendText(card, "button", "block-ad-button", "مسدودکردن صاحب آگهی");
    blockButton.type = "button";
    blockButton.dataset.blockListing = String(ad.id);
    blockButton.addEventListener("click", () => onBlock({ listingId: String(ad.id) }));
    const offerButton = appendText(card, "button", "offer-ad-button", "پیشنهاد معاوضه");
    offerButton.type = "button";
    offerButton.dataset.offerListing = String(ad.id);
    offerButton.addEventListener("click", () => onOffer({ listingId: String(ad.id) }));
    const saveButton = appendText(card, "button", "save-ad-button", "");
    saveButton.type = "button";
    saveButton.dataset.saveAd = String(ad.id);
    const isSaved = savedStore.has(ad.id);
    saveButton.setAttribute("aria-pressed", String(isSaved));
    saveButton.textContent = isSaved ? "♥ ذخیره‌شده" : "♡ ذخیره آگهی";
    saveButton.setAttribute("aria-label", isSaved ? "حذف از آگهی‌های ذخیره‌شده" : "ذخیره این آگهی");
    saveButton.addEventListener("click", () => onToggleSaved(ad.id));
    container.append(card);
  }
}

/**
 * Public marketplace with device-local saved ads. Only listing IDs are stored
 * locally; listing content is always reloaded from the active public feed.
 */
export function mountMarketplace({ client, elements, savedStore = createSavedAdsStore(), onReport = () => {}, onBlock = () => {}, onOffer = () => {} }) {
  const required = ["list", "search", "categories"];
  for (const key of required) {
    if (!elements?.[key]) throw new TypeError(`Missing marketplace element: ${key}`);
  }

  const adsService = createAdsService(client);
  let ads = [];
  let savedAds = [];
  let selectedCategory = "";
  let savedOnly = false;
  let disposed = false;
  let hasMore = true;
  let loadingMore = false;
  let loadingSaved = false;
  let savedRefreshPending = false;
  let lastLoadFailed = false;

  const updateSavedButton = () => {
    if (!elements.savedButton) return;
    const count = savedStore.list().length;
    elements.savedButton.textContent = savedOnly
      ? "بازگشت به آگهی‌ها"
      : `♥ ذخیره‌شده‌ها (${count})`;
    elements.savedButton.setAttribute("aria-pressed", String(savedOnly));
  };

  const render = () => renderCards(
    elements.list,
    savedOnly ? savedAds : ads,
    elements.search.value ?? "",
    selectedCategory,
    elements.province?.value ?? "",
    elements.city?.value ?? "",
    savedOnly ? false : hasMore,
    savedStore,
    savedOnly,
    handleToggleSaved,
    onReport,
    onBlock,
    onOffer,
  );

  const updateLoadMore = () => {
    if (!elements.loadMore) return;
    elements.loadMore.hidden = savedOnly || !hasMore;
    elements.loadMore.disabled = loadingMore;
    elements.loadMore.textContent = loadingMore ? "در حال دریافت…" : "نمایش آگهی‌های بیشتر";
  };

  async function refreshSavedAds() {
    if (disposed) return;
    if (loadingSaved) {
      savedRefreshPending = true;
      return;
    }
    loadingSaved = true;
    updateLoadMore();
    try {
      do {
        savedRefreshPending = false;
        const ids = savedStore.list();
        const activeSavedAds = await adsService.listByIds(ids);
        if (disposed) return;
        // A tab/storage event may change the saved IDs while this request is in flight.
        // Never overwrite that newer state with a response for the older ID snapshot.
        if (savedRefreshPending) continue;
        const adsById = new Map(activeSavedAds.map((ad) => [String(ad.id), ad]));
        savedAds = ids.map((id) => adsById.get(String(id))).filter(Boolean);
        savedStore.retain(savedAds.map((ad) => ad.id));
        updateSavedButton();
        render();
      } while (savedRefreshPending && !disposed);
    } catch {
      if (!disposed) {
        elements.list.replaceChildren();
        appendText(elements.list, "p", "state", "دریافت آگهی‌های ذخیره‌شده ممکن نشد؛ دوباره تلاش کن.");
      }
    } finally {
      loadingSaved = false;
      updateLoadMore();
      if (savedRefreshPending && !disposed) void refreshSavedAds();
    }
  }

  const handleToggleSaved = (id) => {
    savedStore.toggle(String(id));
    if (savedOnly) {
      savedAds = savedAds.filter((ad) => String(ad.id) !== String(id) || savedStore.has(id));
    }
    updateSavedButton();
    render();
  };

  const onSavedStoreChange = () => {
    updateSavedButton();
    if (savedOnly) void refreshSavedAds();
    else render();
  };

  const onSearch = () => render();
  const onSearchButton = () => render();
  const onLoadMore = () => { void loadMore(); };
  const onSavedButton = () => { void toggleSavedView(); };
  const onCategory = (event) => {
    const button = event.target.closest?.("[data-category]");
    if (!button || !elements.categories.contains(button)) return;
    selectedCategory = button.dataset.category ?? "";
    for (const item of elements.categories.querySelectorAll("[data-category]")) {
      item.classList.toggle("active", item === button);
    }
    render();
  };

  async function toggleSavedView() {
    if (disposed || loadingSaved) return;
    if (savedOnly) {
      savedOnly = false;
      updateSavedButton();
      updateLoadMore();
      render();
      return;
    }
    savedOnly = true;
    updateSavedButton();
    await refreshSavedAds();
  }

  async function loadMore() {
    if (disposed || loadingMore || !hasMore || savedOnly) return 0;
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
  elements.savedButton?.addEventListener("click", onSavedButton);
  const unsubscribeSavedStore = savedStore.subscribe?.(onSavedStoreChange) ?? (() => {});
  updateSavedButton();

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
      unsubscribeSavedStore();
      elements.search.removeEventListener("input", onSearch);
      elements.province?.removeEventListener("input", onSearch);
      elements.city?.removeEventListener("input", onSearch);
      elements.searchButton?.removeEventListener("click", onSearchButton);
      elements.categories.removeEventListener("click", onCategory);
      elements.loadMore?.removeEventListener("click", onLoadMore);
      elements.savedButton?.removeEventListener("click", onSavedButton);
      elements.list.replaceChildren();
    },
  });
}
