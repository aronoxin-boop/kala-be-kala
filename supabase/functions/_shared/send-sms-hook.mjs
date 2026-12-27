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

export function createSendSmsHookHandler({ getSecret, verifyWebhook, sendSms }) {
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

    // Preserve the signed Standard Webhooks event ID for a future durable
    // deduplication/provider-idempotency layer. This alone does not deduplicate.
    const eventId = request.headers.get("webhook-id");
    if (typeof eventId !== "string" || !/^[\\x21-\\x7e]{1,256}$/.test(eventId)) {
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

    try {
      await sendSms({ phone, otp, eventId });
      return new Response(null, { status: 200, headers: { "cache-control": "no-store" } });
    } catch {
      return json(502, { error: "sms_delivery_failed" });
    }
  };
}
