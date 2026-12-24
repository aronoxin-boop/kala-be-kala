/**
 * Provider-agnostic PKCE return handler for Supabase Auth.
 * It never logs callback URLs, authorization codes, or provider descriptions.
 */
export async function completeAuthReturn({ url, auth } = {}) {
  if (!auth || typeof auth.exchangeCodeForSession !== "function"
    || typeof auth.getUser !== "function") {
    throw new TypeError("A Supabase Auth client with PKCE exchange support is required.");
  }

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return Object.freeze({ status: "invalid-return" });
  }

  const params = new URLSearchParams(parsed.search);
  const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  const providerError = params.get("error") || fragment.get("error");
  if (providerError) {
    return Object.freeze({
      status: "provider-error",
      code: params.get("error_code") || fragment.get("error_code") || null,
    });
  }

  const code = params.get("code");
  if (!code) {
    return Object.freeze({ status: "no-callback" });
  }

  try {
    const { error: exchangeError } = await auth.exchangeCodeForSession(code);
    if (exchangeError) return Object.freeze({ status: "exchange-failed" });

    const { data, error } = await auth.getUser();
    if (error || !data?.user?.id) {
      return Object.freeze({ status: "verification-failed" });
    }
    return Object.freeze({ status: "authenticated", userId: data.user.id });
  } catch {
    return Object.freeze({ status: "exchange-failed" });
  }
}
