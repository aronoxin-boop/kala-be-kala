const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function assertUuid(value, label) {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new TypeError(`${label} معتبر نیست.`);
  }
}

export function createOfferConversationsService(client) {
  if (!client || typeof client.rpc !== "function" || typeof client.auth?.getUser !== "function" || typeof client.from !== "function") {
    throw new TypeError("An authenticated Supabase client is required.");
  }

  async function requirePermanentUser() {
    const { data, error } = await client.auth.getUser();
    if (error) throw error;
    const user = data?.user;
    if (!user?.id || user.is_anonymous !== false) {
      const error = new Error("برای گفتگو باید وارد یک حساب واقعی شوید.");
      error.code = "AUTH_REQUIRED";
      throw error;
    }
    return user;
  }

  return Object.freeze({
    async open(offerId) {
      assertUuid(offerId, "شناسه پیشنهاد");
      await requirePermanentUser();
      const { data, error } = await client.rpc("open_offer_conversation", {
        p_offer_id: offerId,
      });
      if (error) throw error;
      assertUuid(data, "شناسه گفتگو");
      return data;
    },

    async listMessages(conversationId) {
      assertUuid(conversationId, "شناسه گفتگو");
      await requirePermanentUser();
      const { data, error } = await client
        .from("messages")
        .select("id,conversation_id,sender_id,body,created_at")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true });
      if (error) throw error;
      if (!Array.isArray(data)) {
        throw new TypeError("پاسخ پیام‌های گفتگو معتبر نیست.");
      }
      return data;
    },

    async send(conversationId, body) {
      assertUuid(conversationId, "شناسه گفتگو");
      if (typeof body !== "string" || body.trim().length < 1 || body.trim().length > 2000) {
        throw new TypeError("متن پیام باید بین ۱ تا ۲۰۰۰ نویسه باشد.");
      }
      await requirePermanentUser();
      const { data, error } = await client.rpc("send_conversation_message", {
        p_conversation_id: conversationId,
        p_body: body,
      });
      if (error) throw error;
      assertUuid(data, "شناسه پیام");
      return data;
    },
  });
}
