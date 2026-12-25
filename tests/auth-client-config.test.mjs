import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(resolve(root, "index.html"), "utf8");

test("configures Supabase Auth for the application's explicit PKCE callback", () => {
  assert.match(html, /flowType:\s*['"]pkce['"]/);
  assert.match(html, /autoRefreshToken:\s*true/);
  assert.match(html, /persistSession:\s*true/);
  assert.match(html, /detectSessionInUrl:\s*false/);
});

test("keeps callback exchange under the application's single verified handler", () => {
  assert.match(html, /await handleAuthReturn\(/);
  assert.match(html, /from '\.\/src\/app\/auth-return-handler\.js'/);
  assert.match(html, /auth:client\.auth/);
});
