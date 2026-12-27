import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("index search delegates filtering to the mounted marketplace controller", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /mountMarketplace\(\{[\s\S]*?client,[\s\S]*?elements:\{list:adsList,search:searchInput,searchButton:/);
  assert.match(html, /onReport:target=>\{[\s\S]*?contentReportController\?\.open\(target\)/);
  assert.doesNotMatch(html, /renderAds\s*\(/);
});

test("index page does not log raw caught errors to the browser console", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /console\.(?:error|warn|log)\([^\n]*\berror\b/);
});

test("listing locations accept small cities as unrestricted text", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /id="adCity" required maxlength="60"/);
  assert.match(html, /شهر یا شهر کوچک/);
  assert.match(html, /فهرست محدود و اجباری نداریم/);
  assert.doesNotMatch(html, /<select[^>]*id="adCity"/);
});

test("city search UI explicitly supports smaller cities", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /id="cityFilter" type="search"/);
  assert.match(html, /شهرهای کوچک/);
});

test("listing form mounts dynamic category-specific fields and retains drafts per category", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /id="categoryAttributesFields"/);
  assert.match(html, /mountCategoryAttributeFields\(\{container:document\.getElementById\('categoryAttributesFields'\),categorySelect:document\.getElementById\('adCategory'\)\}\)/);
  assert.match(html, /categoryAttributeForm\.reset\(\)/);
  assert.match(html, /data-category-attribute/);
  assert.match(html, /getCategoryAttributes\(categorySlug\)/);
});

test("marketplace wires barter proposal composer and user blocking controls", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /createSwapOffersService/);
  assert.match(html, /createMyListingsService/);
  assert.match(html, /onOffer:target=>/);
  assert.match(html, /swapOfferController\?\.open\(target\.listingId\)/);
  assert.match(html, /createUserBlockingService/);
  assert.match(html, /manageBlockedUsersBtn/);
});

test("marketplace wires a private swap-offer inbox with server-side actions", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /createSwapOfferInboxService/);
  assert.match(html, /createSwapOfferInboxController/);
  assert.match(html, /mountSwapOfferInboxView/);
  assert.match(html, /mountSwapOfferCounteroffer/);
  assert.match(html, /createOfferConversationsService/);
  assert.match(html, /mountOfferConversationView/);
  assert.match(html, /onConversation:offer=>/);
  assert.match(html, /offerConversationController\?\.dispose\(\)/);
  assert.match(html, /onCounteroffer:offer=>/);
  assert.match(html, /swapOfferCounteroffer\?\.destroy\(\)/);
  assert.match(html, /mySwapOffersBtn/);
  assert.match(html, /swapOfferInboxController\?\.refresh\(\)/);
  assert.match(html, /swapOfferInboxController\?\.dispose\(\)/);
});

test("marketplace wires a recipient-scoped notification center", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /createNotificationsService/);
  assert.match(html, /createNotificationsController/);
  assert.match(html, /mountNotificationsView/);
  assert.match(html, /notificationsBtn/);
  assert.match(html, /notificationsController\?\.reset\(\)/);
  assert.match(html, /notificationsController\?\.dispose\(\)/);
});
