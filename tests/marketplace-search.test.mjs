import test from "node:test";
import assert from "node:assert/strict";
import { mountMarketplace } from "../src/app/marketplace-controller.js";

class FakeElement {
  constructor(tag = "div") {
    this.tagName = tag;
    this.children = [];
    this.listeners = new Map();
    this.dataset = {};
    this.className = "";
    this.value = "";
    this.hidden = false;
    this.disabled = false;
    this.textContent = "";
    this.classList = { toggle() {} };
  }
  append(node) { this.children.push(node); }
  replaceChildren(...nodes) { this.children = nodes; }
  addEventListener(type, fn) { this.listeners.set(type, fn); }
  removeEventListener(type) { this.listeners.delete(type); }
  contains(node) { return this.children.includes(node) || this.children.some((child) => child.contains?.(node)); }
  setAttribute(name, value) { this[name] = value; }
  closest(selector) { return selector === "[data-save-ad]" && this.dataset.saveAd ? this : null; }
  querySelectorAll() { return this.children; }
  emit(type, event = {}) { this.listeners.get(type)?.({ target: this, ...event }); }
  get innerHTML() { return undefined; }
}

function setupMarketplace(rows, failure = null, options = {}) {
  globalThis.document = { createElement: (tag) => new FakeElement(tag) };
  const list = new FakeElement("main");
  const search = new FakeElement("input");
  const searchButton = new FakeElement("button");
  const categories = new FakeElement("nav");
  const loadMore = new FakeElement("button");
  const savedButton = new FakeElement("button");
  const province = new FakeElement("input");
  const city = new FakeElement("input");
  const categoryNames = {
    "real-estate": "ملک و زمین",
    vehicles: "خودرو",
    digital: "موبایل و دیجیتال",
    "home-appliances": "لوازم منزل",
    "agriculture-industry": "کشاورزی و صنعتی",
    business: "مغازه و کسب‌وکار",
    other: "سایر کالاها",
  };
  const canonicalRows = rows.map((row) => ({
    id: String(row.id),
    title: row.title ?? "",
    description: row.description ?? "",
    province_name: row.province ?? "",
    city_name: row.city ?? "",
    offered_item: row.offered_item ?? "",
    created_at: row.created_at ?? null,
    category: {
      slug: row.category ?? "other",
      name_fa: categoryNames[row.category] ?? row.category ?? "سایر کالاها",
    },
    listing_wants: row.listing_wants ?? [],
    listing_cash_terms: row.listing_cash_terms ?? {
      direction: "none",
      amount_minor: null,
      currency_code: "IRR",
    },
  }));
  const client = {
    from(table) {
      assert.equal(table, "listings");
      const query = {
        select() { return this; },
        eq() { return this; },
        in(_column, ids) { return options.listByIds ? options.listByIds(ids, canonicalRows) : Promise.resolve({ data: canonicalRows.filter((row) => ids.includes(String(row.id))), error: null }); },
        order() { return this; },
        range(from, to) { return Promise.resolve({ data: failure ? null : canonicalRows.slice(from, to + 1), error: failure }); },
      };
      return query;
    },
  };
  const controller = mountMarketplace({
    client,
    elements: { list, search, searchButton, categories, loadMore, savedButton, province, city },
    ...(options.savedStore ? { savedStore: options.savedStore } : {}),
    ...(options.onOffer ? { onOffer: options.onOffer } : {}),
    ...(options.onBlock ? { onBlock: options.onBlock } : {}),
  });
  return { list, search, categories, loadMore, savedButton, province, city, controller };
}

test("marketplace search matches Arabic Yeh/Kaf against Persian listing text", async () => {
  const { list, search, controller } = setupMarketplace([
    { id: 1, title: "سیارات کیا", category: "vehicles" },
    { id: 2, title: "موبایل سامسونگ", category: "digital" },
  ]);
  await controller.load();
  search.value = "سيارات كيا";
  search.emit("input");
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].children[1].textContent, "سیارات کیا");
  controller.destroy();
});

test("marketplace renders listing text as text, not parsed HTML", async () => {
  const maliciousTitle = "<img src=x onerror=alert(1)>";
  const { list, controller } = setupMarketplace([
    { id: 1, title: maliciousTitle, category: "other" },
  ]);
  await controller.load();
  assert.equal(list.children[0].children[1].textContent, maliciousTitle);
  assert.equal(list.children[0].children[1].children.length, 0);
  controller.destroy();
});

test("category filter accepts canonical slug for Persian UI category", async () => {
  const { list, categories, controller } = setupMarketplace([
    { id: 1, title: "خودرو", category: "vehicles" },
    { id: 2, title: "زمین", category: "real-estate" },
  ]);
  const button = new FakeElement("button");
  button.dataset.category = "خودرو";
  button.closest = (selector) => selector === "[data-category]" ? button : null;
  categories.append(button);
  await controller.load();
  categories.emit("click", { target: button });
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].children[1].textContent, "خودرو");
  controller.destroy();
});


test("marketplace loads subsequent pages without losing earlier ads", async () => {
  const rows = Array.from({ length: 62 }, (_, index) => ({
    id: index + 1,
    title: `آگهی ${index + 1}`,
    category: "vehicles",
  }));
  const { list, loadMore, controller } = setupMarketplace(rows);
  await controller.load();
  assert.equal(list.children.length, 60);
  assert.equal(loadMore.hidden, false);
  loadMore.emit("click");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(list.children.length, 62);
  assert.equal(list.children[61].children[1].textContent, "آگهی 62");
  assert.equal(loadMore.hidden, true);
  controller.destroy();
});


test("initial marketplace fetch failure is not mislabeled as an empty marketplace", async () => {
  const { list, controller } = setupMarketplace([], new Error("offline"));
  await controller.load();
  assert.match(list.children[0].textContent, /دریافت آگهی‌های بیشتر ممکن نشد/);
  assert.doesNotMatch(list.children[0].textContent, /آگهی فعالی برای نمایش وجود ندارد/);
  controller.destroy();
});


test("repeated marketplace fetch failures do not stack duplicate error messages", async () => {
  const { list, loadMore, controller } = setupMarketplace([], new Error("offline"));
  await controller.load();
  loadMore.emit("click");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(list.children.length, 1);
  assert.match(list.children[0].textContent, /دریافت آگهی‌های بیشتر ممکن نشد/);
  controller.destroy();
});


test("province and city filters normalize Persian and Arabic spelling", async () => {
  const { list, province, city, controller } = setupMarketplace([
    { id: 1, title: "تجهیزات", category: "agriculture-industry", province: "خوزستان", city: "مسجدسلیمان" },
    { id: 2, title: "خودرو", category: "vehicles", province: "تهران", city: "تهران" },
  ]);
  await controller.load();
  province.value = "خوزِستان";
  city.value = "مسجد سليمان";
  province.emit("input");
  city.emit("input");
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].children[1].textContent, "تجهیزات");
  controller.destroy();
});


test("filtered empty state does not promise more pages after the final page", async () => {
  const { list, city, loadMore, controller } = setupMarketplace([
    { id: 1, title: "خودرو", category: "vehicles", province: "خوزستان", city: "اهواز" },
    { id: 2, title: "زمین", category: "real-estate", province: "تهران", city: "تهران" },
  ]);
  await controller.load();
  city.value = "مسجدسلیمان";
  city.emit("input");
  assert.equal(list.children.length, 1);
  assert.match(list.children[0].textContent, /آگهی فعالی با این مشخصات پیدا نشد/);
  assert.doesNotMatch(list.children[0].textContent, /نمایش آگهی‌های بیشتر/);
  assert.equal(loadMore.hidden, true);
  controller.destroy();
});


test("filtered empty state explains that more pages may contain matches", async () => {
  const rows = Array.from({ length: 61 }, (_, index) => ({
    id: index + 1,
    title: `آگهی ${index + 1}`,
    category: "vehicles",
    province: "خوزستان",
    city: "اهواز",
  }));
  const { list, city, loadMore, controller } = setupMarketplace(rows);
  await controller.load();
  city.value = "تهران";
  city.emit("input");
  assert.equal(list.children.length, 1);
  assert.match(list.children[0].textContent, /برای بررسی آگهی‌های بیشتر/);
  assert.equal(loadMore.hidden, false);
  controller.destroy();
});

test("saves an ad from its card and shows it in the saved list", async () => {
  const { list, savedButton, controller } = setupMarketplace([
    { id: 17, title: "زمین کشاورزی", category: "real-estate" },
  ]);
  await controller.load();
  const card = list.children[0];
  const saveButton = card.children[card.children.length - 1];
  assert.equal(saveButton.textContent, "♡ ذخیره آگهی");
  assert.equal(saveButton.dataset.saveAd, "17");
  assert.equal(saveButton.closest("[data-save-ad]"), saveButton);
  assert.equal(list.contains(saveButton), true);
  saveButton.emit("click");
  assert.equal(list.children[0].children[list.children[0].children.length - 1].textContent, "♥ ذخیره‌شده");
  assert.match(savedButton.textContent, /1/);
  savedButton.emit("click");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].children[1].textContent, "زمین کشاورزی");
  controller.destroy();
});


test("saved-list refresh discards stale results when another tab changes saved IDs in flight", async () => {
  let ids = ["old"];
  const listeners = new Set();
  const savedStore = {
    list: () => ids.slice(),
    has: (id) => ids.includes(String(id)),
    toggle: (id) => { ids = ids.includes(String(id)) ? ids.filter((x) => x !== String(id)) : [String(id), ...ids]; for (const fn of listeners) fn(ids.slice()); return ids; },
    retain: (next) => { const normalized = next.map(String); const changed = normalized.length !== ids.length || normalized.some((id, index) => id !== ids[index]); ids = normalized; if (changed) for (const fn of listeners) fn(ids.slice()); return ids; },
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  };
  let resolveFirst;
  let requests = 0;
  const rows = [
    { id: "old", title: "نتیجه قدیمی", category: "vehicles" },
    { id: "new", title: "نتیجه جدید", category: "vehicles" },
  ];
  const listByIds = (requested, allRows) => {
    requests += 1;
    if (requests === 1) return new Promise((resolve) => { resolveFirst = () => resolve({ data: allRows.filter((row) => requested.includes(String(row.id))), error: null }); });
    return Promise.resolve({ data: allRows.filter((row) => requested.includes(String(row.id))), error: null });
  };
  const { list, savedButton, controller } = setupMarketplace(rows, null, { savedStore, listByIds });
  savedButton.emit("click");
  await Promise.resolve();
  ids = ["new"];
  for (const listener of listeners) listener(ids.slice());
  resolveFirst();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests, 2);
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].children[1].textContent, "نتیجه جدید");
  controller.destroy();
});

test("marketplace exposes offer and block actions for each listing", async () => {
  const events = [];
  const listingId = "b2000000-0000-4000-8000-000000000001";
  const { list, controller } = setupMarketplace(
    [{ id: listingId, title: "زمین", category: "real-estate" }],
    null,
    {
      onOffer: value => events.push(["offer", value]),
      onBlock: value => events.push(["block", value]),
    },
  );
  await controller.load();
  const card = list.children[0];
  const block = card.children.find(node => node.dataset.blockListing);
  const offer = card.children.find(node => node.dataset.offerListing);
  assert.ok(block);
  assert.ok(offer);
  block.emit("click");
  offer.emit("click");
  assert.deepEqual(events, [
    ["block", { listingId }],
    ["offer", { listingId }],
  ]);
  controller.destroy();
});
