/**
 * Creates the current user's public profile after a verified Auth session.
 * The user ID is always taken from auth.getUser(), never from caller input.
 * The insert is protected by profiles_owner_insert RLS.
 */
const clean = (value) => typeof value === "string" ? value.trim() : "";

function metadataDisplayName(user) {
  const metadata = user?.user_metadata ?? {};
  return clean(metadata.full_name) || clean(metadata.name) || clean(metadata.display_name);
}

export function createProfileService(client) {
  if (!client?.auth || typeof client.auth.getUser !== "function"
    || typeof client.from !== "function") {
    throw new TypeError("An authenticated Supabase client is required.");
  }

  return Object.freeze({
    async ensureCurrentUserProfile({ displayName, expectedUserId } = {}) {
      const { data, error } = await client.auth.getUser();
      if (error) throw error;
      const user = data?.user;
      if (!user?.id) throw new Error("برای ساخت پروفایل ابتدا وارد حساب شو.");
      if (expectedUserId && expectedUserId !== user.id) {
        throw new Error("حساب کاربری تغییر کرده است؛ دوباره تلاش کن.");
      }

      const existing = await client.from("profiles")
        .select("id")
        .eq("id", user.id)
        .maybeSingle();
      if (existing.error) throw existing.error;
      if (existing.data?.id) {
        return Object.freeze({ id: user.id, created: false });
      }

      const name = clean(displayName) || metadataDisplayName(user);
      if (name.length < 2 || name.length > 60) {
        throw new Error("نام نمایشی باید بین ۲ تا ۶۰ نویسه باشد.");
      }

      const result = await client.from("profiles")
        .insert({ id: user.id, display_name: name });

      if (!result.error) return Object.freeze({ id: user.id, created: true });
      // A concurrent login/tab may have created the profile first.
      if (result.error.code === "23505") {
        return Object.freeze({ id: user.id, created: false });
      }
      throw result.error;
    },
  });
}
