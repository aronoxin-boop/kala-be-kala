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
