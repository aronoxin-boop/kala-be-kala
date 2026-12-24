import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(resolve(root, "index.html"), "utf8");

test("pins the browser Supabase SDK to an exact reviewed version", () => {
  assert.match(
    html,
    /https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2\.120\.1(?:\/|")/,
  );
  assert.doesNotMatch(
    html,
    /https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2(?:\/|")/,
  );
});
