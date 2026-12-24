import { completeAuthReturn } from "./auth-return.js";

const QUERY_CALLBACK_KEYS = [
  "code", "error", "error_code", "error_description", "error_uri", "state",
];
const HASH_CALLBACK_KEYS = [
  "access_token", "refresh_token", "token_type", "expires_in", "expires_at",
  "provider_token", "provider_refresh_token", "error", "error_code",
  "error_description", "error_uri", "state", "code",
];

/**
 * Completes a Supabase PKCE return before the normal session watcher starts.
 * Callback credentials are removed from the address bar after processing.
 */
export async function handleAuthReturn({ url, auth, replaceUrl } = {}) {
  if (typeof replaceUrl !== "function") {
    throw new TypeError("A URL replacement callback is required.");
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return Object.freeze({ status: "invalid-return" });
  }

  const query = new URLSearchParams(parsed.search);
  const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  const hasCallback = QUERY_CALLBACK_KEYS.some(key => query.has(key))
    || HASH_CALLBACK_KEYS.some(key => fragment.has(key));
  if (!hasCallback) return Object.freeze({ status: "no-callback" });

  let result;
  try {
    result = await completeAuthReturn({ url: parsed.href, auth });
  } finally {
    for (const key of QUERY_CALLBACK_KEYS) query.delete(key);
    for (const key of HASH_CALLBACK_KEYS) fragment.delete(key);
    parsed.search = query.toString();
    const remainingHash = fragment.toString();
    parsed.hash = remainingHash ? `#${remainingHash}` : "";
    replaceUrl(`${parsed.pathname}${parsed.search}${parsed.hash}`);
  }
  return result;
}
