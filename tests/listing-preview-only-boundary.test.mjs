import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("served listing form stays preview-only until staging backend gates are verified", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

  // Keep the user-facing boundary explicit: this form does not create or publish
  // a server-side listing while the isolated beta project is still unprovisioned.
  assert.match(html, /بررسی و پیش‌نمایش آگهی/);
  assert.match(html, /پیش‌نمایش آماده شد؛ اطلاعات هنوز ذخیره یا منتشر نشده‌اند/);
  assert.match(html, /آگهی‌های این فرم هنوز در سامانه منتشر نمی‌شوند/);
  assert.match(html, /فعلاً فقط انتخاب و پیش‌نمایش محلی فعال است و بارگذاری واقعی هنوز راه‌اندازی نشده/);

  // The guarded integration may exist in source, but its feature gate must remain
  // false until Auth, canonical schema, private Storage and Edge Functions pass staging gates.
  assert.match(html, /LISTING_MEDIA_SUBMISSION_ENABLED\s*=\s*false/);
  assert.match(html, /if\s*\(LISTING_MEDIA_SUBMISSION_ENABLED\)/);
  assert.ok(html.includes('["image/jpeg","image/png","image/webp"]'));
  assert.match(html, /createListingMediaRuntime/);
  assert.doesNotMatch(html, /createListingFormWorkflow|createListingSubmissionController/);
  assert.doesNotMatch(html, /createListingDraftService|createListingMediaService/);
  assert.doesNotMatch(html, /create_listing_draft|reserve-listing-media-upload|finalize-listing-media/);
});

test("development page remains pinned to the isolated beta project, never production", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /SUPABASE_PROJECT_REF\s*=\s*'yugxzcfimqkoneqdxvil'/);
  assert.match(html, /SUPABASE_URL\s*=\s*'https:\/\/yugxzcfimqkoneqdxvil\.supabase\.co'/);
  assert.doesNotMatch(html, /bgybtuydfloufaxmquwr/);
});
