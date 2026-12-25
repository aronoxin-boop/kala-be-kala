import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("editing a listing invalidates its previous preview and feedback", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /function clearStaleFormFeedback\(event\)/);
  assert.match(html, /adForm\.addEventListener\('input',clearStaleFormFeedback\)/);
  assert.match(html, /adForm\.addEventListener\('change',clearStaleFormFeedback\)/);
  assert.match(html, /preview\.hidden=true;\s*preview\.replaceChildren\(\)/);
  assert.match(html, /message\.textContent='';\s*message\.removeAttribute\('style'\)/);
  assert.match(html, /event\?\.target\?\.matches/);
  assert.match(html, /row\.remove\(\);refreshRemove\(\);clearStaleFormFeedback\(\)/);
  assert.match(html, /wantedList\.appendChild\(row\);refreshRemove\(\);clearStaleFormFeedback\(\)/);
});
