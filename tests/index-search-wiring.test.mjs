import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("index search delegates filtering to the mounted marketplace controller", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /mountMarketplace\(\{client,elements:\{list:adsList,search:searchInput,searchButton:/);
  assert.doesNotMatch(html, /renderAds\s*\(/);
});

test("index page does not log raw caught errors to the browser console", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /console\.(?:error|warn|log)\([^\n]*\berror\b/);
});
