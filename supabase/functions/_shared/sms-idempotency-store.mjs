const VALID_CLAIM_STATUSES = new Set(["claimed", "sent", "processing", "uncertain"]);
const EVENT_ID_PATTERN = /^[\\x21-\\x7e]{1,256}$/;

/**
 * Adapts the narrow Postgres RPC contract used by the Send SMS Hook.
 * The supplied client must be server-side and use service_role credentials.
 * No phone number, OTP, or webhook payload is persisted by this adapter.
 */
export function createSmsIdempotencyStore(client) {
  if (!client || typeof client.rpc !== "function") {
    throw new TypeError("A server-side Supabase RPC client is required");
  }

  function assertEventId(eventId) {
    if (typeof eventId !== "string" || !EVENT_ID_PATTERN.test(eventId)) {
      throw new TypeError("Invalid SMS webhook event ID");
    }
  }

  return {
    async claim(eventId) {
      assertEventId(eventId);
      const { data, error } = await client.rpc("claim_sms_webhook_event", {
        p_event_id: eventId,
      });
      if (error) throw new Error("SMS idempotency claim failed");
      if (typeof data !== "string" || !VALID_CLAIM_STATUSES.has(data)) {
        throw new Error("SMS idempotency claim returned an invalid state");
      }
      return { status: data };
    },

    async markSent(eventId) {
      assertEventId(eventId);
      const { data, error } = await client.rpc("mark_sms_webhook_sent", {
        p_event_id: eventId,
      });
      if (error) throw new Error("SMS idempotency success state failed");
      return data === true;
    },

    async markUncertain(eventId) {
      assertEventId(eventId);
      const { data, error } = await client.rpc("mark_sms_webhook_uncertain", {
        p_event_id: eventId,
      });
      if (error) throw new Error("SMS idempotency uncertain state failed");
      return data === true;
    },
  };
}
