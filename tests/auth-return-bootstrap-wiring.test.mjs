import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("page completes and sanitizes auth callback before starting the session watcher", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const handlerImport = html.indexOf("import { handleAuthReturn } from './src/app/auth-return-handler.js';");
  const callbackCall = html.indexOf("const authReturn=await handleAuthReturn");
  const watcherCall = html.indexOf("stopWatchingAuth=watchAuthSession");
  assert.notEqual(handlerImport, -1);
  assert.ok(callbackCall > handlerImport);
  assert.ok(watcherCall > callbackCall);
  assert.match(html, /replaceState\(window\.history\.state,'',cleanUrl\)/);
});

test("callback wiring does not enable OAuth before provider configuration", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /isConfigured:false/);
  assert.match(html, /authReturn\.status==='authenticated'/);
});

test("sign-out UI does not write raw Auth SDK errors to the browser console", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const signOutStart = html.indexOf("signOutButton.addEventListener('click'");
  const signOutEnd = html.indexOf("stopWatchingAuth=watchAuthSession", signOutStart);
  assert.ok(signOutStart >= 0 && signOutEnd > signOutStart);
  const signOutHandler = html.slice(signOutStart, signOutEnd);
  assert.doesNotMatch(signOutHandler, /console\.(?:error|warn|log)/);
  assert.match(signOutHandler, /خروج انجام نشد؛ دوباره تلاش کن/);
});

