import { completeAuthReturn } from "./auth-return.js";

const QUERY_CALLBACK_KEYS = [
  "code", "error", "error_code", "error_description", "error_uri", "state",
];
const HASH_CALLBACK_KEYS = [
  "access_token", "refresh_token", "token_type", "expires_in", "expires_at",
  "provider_token", "provider_refresh_token", "error", "error_code",
  "error_description", "error_uri", "state", "code",
];
const QUERY_CALLBACK_SIGNALS = QUERY_CALLBACK_KEYS.filter(key => key !== "state");
const HASH_CALLBACK_SIGNALS = HASH_CALLBACK_KEYS.filter(key => key !== "state");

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
  const hasQueryCallback = QUERY_CALLBACK_SIGNALS.some(key => query.has(key));
  const hasHashCallback = HASH_CALLBACK_KEYS.some(key => fragment.has(key));
  const hasAnyCallback = hasQueryCallback || HASH_CALLBACK_SIGNALS.some(key => fragment.has(key));
  if (!hasAnyCallback) {
    return Object.freeze({ status: "no-callback" });
  }

  let result;
  try {
    result = await completeAuthReturn({ url: parsed.href, auth });
  } finally {
    for (const key of QUERY_CALLBACK_KEYS) query.delete(key);
    parsed.search = query.toString();

    // Preserve ordinary anchors (including anchors containing '=') byte-for-byte.
    // Rebuild a fragment only when it actually contains an OAuth callback field.
    if (hasHashCallback) {
      for (const key of HASH_CALLBACK_KEYS) fragment.delete(key);
      const remainingHash = fragment.toString();
      parsed.hash = remainingHash ? `#${remainingHash}` : "";
    }
    replaceUrl(`${parsed.pathname}${parsed.search}${parsed.hash}`);
  }
  return result;
}
