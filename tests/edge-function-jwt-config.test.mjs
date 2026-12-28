import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const config = await readFile(new URL("../supabase/config.toml", import.meta.url), "utf8");

function functionConfig(slug) {
  const escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = config.match(new RegExp(
    `^\\[functions\\.${escaped}\\]\\s*\\r?\\n([\\s\\S]*?)(?=^\\[functions\\.|\\s*$)`,
    "m",
  ));
  assert.ok(match, `missing explicit config for ${slug}`);
  return match[1];
}

function assertJwt(slug, expected) {
  assert.match(functionConfig(slug), new RegExp(`^verify_jwt\\s*=\\s*${expected}\\s*$`, "m"));
}

test("public UUID listing media delivery explicitly disables gateway JWT and keeps server-side visibility gates", async () => {
  assertJwt("get-listing-media-urls", "false");
  const source = await readFile(
    new URL("../supabase/functions/get-listing-media-urls/index.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /isListingPubliclyVisible\(/);
  assert.match(source, /canDeliverPublicListingMedia\(/);
  assert.match(source, /createSignedUrls\(/);
  assert.match(source, /isCanonicalListingMediaPath\(/);
});

test("UUID listing media mutations require gateway JWT plus handler-side permanent-user verification", async () => {
  for (const slug of [
    "reserve-listing-media-upload",
    "finalize-listing-media",
    "delete-listing-media",
  ]) assertJwt(slug, "true");

  const reserve = await readFile(
    new URL("../supabase/functions/reserve-listing-media-upload/index.ts", import.meta.url),
    "utf8",
  );
  const finalize = await readFile(
    new URL("../supabase/functions/finalize-listing-media/index.ts", import.meta.url),
    "utf8",
  );
  const remove = await readFile(
    new URL("../supabase/functions/delete-listing-media/index.ts", import.meta.url),
    "utf8",
  );
  assert.match(reserve, /isPermanentAuthUser\(/);
  assert.match(finalize, /isPermanentAuthUser\(/);
  assert.match(remove, /isPermanentAuthUser\(/);
});

test("internal cleanup and Auth webhook remain JWT-exempt only behind their own secrets or signatures", async () => {
  assertJwt("cleanup-listing-media-orphans", "false");
  assertJwt("send-sms", "false");
  const cleanup = await readFile(
    new URL("../supabase/functions/cleanup-listing-media-orphans/index.ts", import.meta.url),
    "utf8",
  );
  const sms = await readFile(
    new URL("../supabase/functions/send-sms/index.ts", import.meta.url),
    "utf8",
  );
  assert.match(cleanup, /MEDIA_CLEANUP_SECRET/);
  assert.match(cleanup, /constantTimeEqual\(/);
  assert.match(sms, /verifySupabaseAuthHook/);
  assert.match(sms, /sendSms:\s*undefined/);
  assert.match(sms, /idempotencyStore:\s*undefined/);
});
