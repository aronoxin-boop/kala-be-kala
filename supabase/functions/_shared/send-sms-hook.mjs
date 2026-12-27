const MAX_BODY_BYTES = 20 * 1024;

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function isIranianMobile(value) {
  return typeof value === "string" && /^\+989\d{9}$/.test(value);
}

async function readLimitedBody(request) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new RangeError("payload_too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/**
 * idempotencyStore must be backed by a durable shared store and provide:
 * - claim(eventId): atomic first-writer-wins claim; returns {status:
 *   "claimed"|"sent"|"processing"|"uncertain"}.
 * - markSent(eventId): durable terminal success.
 * - markUncertain(eventId): durable terminal/hold state for ambiguous delivery.
 *
 * A processing claim is never automatically stolen after a timeout/lease.
 * That intentionally favors avoiding duplicate OTPs over automatic recovery.
 */
export function createSendSmsHookHandler({
  getSecret,
  verifyWebhook,
  sendSms,
  idempotencyStore,
}) {
  if (typeof getSecret !== "function") throw new TypeError("getSecret is required");
  if (typeof verifyWebhook !== "function") throw new TypeError("verifyWebhook is required");

  return async function handleSendSmsHook(request) {
    if (request.method !== "POST") return json(405, { error: "method_not_allowed" });

    const contentLength = request.headers.get("content-length");
    if (contentLength !== null && (!/^[0-9]+$/.test(contentLength) || Number(contentLength) > MAX_BODY_BYTES)) {
      return json(413, { error: "payload_too_large" });
    }

    let rawBody;
    try {
      rawBody = await readLimitedBody(request);
    } catch (error) {
      const tooLarge = error instanceof RangeError;
      return json(tooLarge ? 413 : 400, {
        error: tooLarge ? "payload_too_large" : "invalid_payload_encoding",
      });
    }

    let event;
    try {
      const secret = getSecret();
      if (typeof secret !== "string" || !secret.trim()) {
        return json(401, { error: "invalid_webhook_signature" });
      }
      event = await verifyWebhook(rawBody, request.headers, secret);
    } catch {
      return json(401, { error: "invalid_webhook_signature" });
    }

    if (!event || typeof event !== "object") {
      return json(401, { error: "invalid_webhook_signature" });
    }

    const eventId = request.headers.get("webhook-id");
    if (typeof eventId !== "string" || !/^[\x21-\x7e]{1,256}$/.test(eventId)) {
      return json(401, { error: "invalid_webhook_signature" });
    }

    const phone = event?.user?.phone;
    const otp = event?.sms?.otp;
    if (!isIranianMobile(phone) || typeof otp !== "string" || !/^[0-9]{4,8}$/.test(otp)) {
      return json(400, { error: "invalid_sms_event" });
    }

    if (typeof sendSms !== "function") {
      return json(503, { error: "sms_provider_not_configured" });
    }
    if (!idempotencyStore
      || typeof idempotencyStore.claim !== "function"
      || typeof idempotencyStore.markSent !== "function"
      || typeof idempotencyStore.markUncertain !== "function") {
      return json(503, { error: "sms_idempotency_store_unavailable" });
    }

    let claim;
    try {
      claim = await idempotencyStore.claim(eventId);
    } catch {
      return json(503, { error: "sms_idempotency_store_unavailable" });
    }

    if (claim?.status === "sent") {
      return new Response(null, { status: 200, headers: { "cache-control": "no-store" } });
    }
    if (claim?.status === "processing") {
      return json(503, { error: "sms_event_in_progress" });
    }
    if (claim?.status === "uncertain") {
      return json(503, { error: "sms_delivery_status_unknown" });
    }
    if (claim?.status !== "claimed") {
      return json(503, { error: "sms_idempotency_store_unavailable" });
    }

    try {
      await sendSms({ phone, otp, eventId });
    } catch {
      // A timeout/rejection may happen after the provider accepted the SMS.
      // Never release the claim for an automatic resend.
      try {
        await idempotencyStore.markUncertain(eventId);
      } catch {
        // The durable processing claim still blocks duplicate dispatch.
      }
      return json(502, { error: "sms_delivery_failed" });
    }

    try {
      const markedSent = await idempotencyStore.markSent(eventId);
      if (markedSent !== true) {
        // The provider accepted the SMS, but durable success was not confirmed.
        // Keep the processing claim non-retryable until manual reconciliation.
        return json(503, { error: "sms_delivery_status_unknown" });
      }
    } catch {
      // Provider accepted the SMS but durable success could not be recorded.
      // The processing claim remains non-retryable until reconciliation.
      return json(503, { error: "sms_delivery_status_unknown" });
    }

    return new Response(null, { status: 200, headers: { "cache-control": "no-store" } });
  };
}
