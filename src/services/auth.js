const isAllowedRedirect = (value) => {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname));
  } catch {
    return false;
  }
};

/**
 * Small browser-auth adapter. It does not configure providers or redirect URLs;
 * those must be explicitly configured in Supabase before OAuth is enabled.
 */
export function createAuthService(client, { redirectTo } = {}) {
  const auth = client?.auth;
  if (!auth || typeof auth.getUser !== "function"
    || typeof auth.signInWithOAuth !== "function"
    || typeof auth.signOut !== "function"
    || typeof auth.onAuthStateChange !== "function") {
    throw new TypeError("A configured Supabase Auth client is required.");
  }

  return Object.freeze({
    async getCurrentUser() {
      const { data, error } = await auth.getUser();
      if (error) throw error;
      return data?.user ?? null;
    },

    async signInWithGoogle() {
      if (!isAllowedRedirect(redirectTo)) {
        throw new Error("An exact HTTPS redirect URL must be configured before OAuth sign-in.");
      }
      const { data, error } = await auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo },
      });
      if (error) throw error;
      return data ?? null;
    },

    async signOut() {
      const { error } = await auth.signOut({ scope: "local" });
      if (error) throw error;
    },

    onAuthStateChange(callback) {
      if (typeof callback !== "function") {
        throw new TypeError("An auth state callback is required.");
      }
      const { data } = auth.onAuthStateChange((event, session) => {
        callback(event, session);
      });
      return () => data?.subscription?.unsubscribe?.();
    },
  });
}
