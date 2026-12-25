import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("invalid listing fields expose aria-invalid and announce errors assertively", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /field\.setAttribute\('aria-invalid','true'\)/);
  assert.match(html, /mediaField\.setAttribute\('aria-invalid','true'\)/);
  assert.match(html, /msg\.setAttribute\('role','alert'\)/);
  assert.match(html, /msg\.setAttribute\('aria-live','assertive'\)/);
  assert.match(html, /form\.reportValidity\(\)/);
});

test("editing a field clears its stale custom and accessibility error state", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /event\.target\.setCustomValidity\(''\)/);
  assert.match(html, /event\.target\.removeAttribute\('aria-invalid'\)/);
  assert.match(html, /message\.setAttribute\('aria-live','polite'\)/);
});


test("clearing the listing form resets stale accessibility errors and announcements", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /field=>\{field\.setCustomValidity\(''\);field\.removeAttribute\('aria-invalid'\);\}/);
  assert.match(html, /msg\.setAttribute\('role','status'\);msg\.setAttribute\('aria-live','polite'\);msg\.textContent='فرم پاک شد/);
});


test("each submit clears stale field errors and announces serialization failures", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /form\.querySelectorAll\('input,select,textarea'\)\.forEach\(field=>\{field\.setCustomValidity\(''\);field\.removeAttribute\('aria-invalid'\);\}\);\s*let input;/);
  assert.match(html, /catch\(error\)\s*\{[\s\S]*?message\.setAttribute\('role','alert'\);message\.setAttribute\('aria-live','assertive'\);message\.textContent='فرم کامل بارگذاری نشده/);
});

test("invalid media selection is announced and clears its field error after a valid selection", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /field\.setCustomValidity\(result\.errors\.join\(' '\)\)/);
  assert.match(html, /field\.setAttribute\('aria-invalid','true'\)/);
  assert.match(html, /preview\.setAttribute\('role','alert'\)/);
  assert.match(html, /preview\.setAttribute\('aria-live','assertive'\)/);
  assert.match(html, /field\.removeAttribute\('aria-invalid'\)/);
  assert.match(html, /preview\.setAttribute\('role','status'\)/);
  assert.match(html, /preview\.setAttribute\('aria-live','polite'\)/);
});

test("media change feedback survives the form-level change handler and reset restores polite status", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /event\?\.target\?\.matches\('input,select,textarea'\) && event\.target\.id!=='mediaFiles'/);
  assert.match(html, /mediaPreview\.setAttribute\('role','status'\);mediaPreview\.setAttribute\('aria-live','polite'\)/);
});

test("switching cash difference to none clears hidden amount validation state", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /if\(wrap\.hidden\)amount\.value='';amount\.setCustomValidity\(''\);amount\.removeAttribute\('aria-invalid'\);/);
});

test("marketplace search input has an accessible name", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /id="searchInput"[^>]*aria-label="جست‌وجوی آگهی‌ها"/);
});

test("media previews have accessible text alternatives for images and videos", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /media\.setAttribute\('aria-label','پیش‌نمایش ویدئو: '\+file\.name\)/);
  assert.match(html, /media\.alt='پیش‌نمایش تصویر: '\+file\.name/);
});
