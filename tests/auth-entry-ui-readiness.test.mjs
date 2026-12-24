import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("header exposes an explicitly disabled sign-in entry until provider setup is complete", () => {
  assert.match(html, /<button id="signInBtn"[^>]*disabled[^>]*>ورود \/ ثبت‌نام<\/button>/);
  assert.match(html, /id="signInStatus"[^>]*>ورود با Google پس از تکمیل تنظیمات امن فعال می‌شود\./);
});

test("sign-in readiness copy does not imply that OAuth is already available", () => {
  const button = html.match(/<button id="signInBtn"[\s\S]*?<\/button>/)?.[0] ?? "";
  assert.match(button, /disabled/);
  assert.doesNotMatch(button, /onclick\s*=/i);
});
