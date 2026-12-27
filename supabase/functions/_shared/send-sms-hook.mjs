const MAX_BODY_BYTES = 20 * 1024;
const MAX_CLOCK_SKEW_SECONDS = 300;

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function parseSecrets(value) {
  if (typeof value !== "string" || !value.trim()) return [];
  return value.split("|").map((part) => {
    const secret = part.trim();
    const match = /^v1,whsec_([A-Za-z0-9+/]+={0,2})$/.exec(secret);
    return match ? match[1] : null;
  }).filter(Boolean);
}

function decodeBase64(value) {
  try {
    const binary = atob(value);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

function decodeSignatureHeader(value) {
  if (typeof value !== "string") return [];
  return value.trim().split(/\s+/).flatMap((entry) => {
    const match = /^v1,([A-Za-z0-9+/]+={0,2})$/.exec(entry);
    if (!match) return [];
    const bytes = decodeBase64(match[1]);
    return bytes ? [bytes] : [];
  });
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

async function sign(secretBytes, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    secretBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}

export async function verifyStandardWebhook({ rawBody, headers, secret, nowSeconds = Math.floor(Date.now() / 1000) }) {
  const secrets = parseSecrets(secret);
  const webhookId = headers.get("webhook-id");
  const timestampText = headers.get("webhook-timestamp");
  const signatures = decodeSignatureHeader(headers.get("webhook-signature"));
  if (!secrets.length || !webhookId || !/^[0-9]+$/.test(timestampText ?? "") || !signatures.length) return false;

  const timestamp = Number(timestampText);
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowSeconds - timestamp) > MAX_CLOCK_SKEW_SECONDS) return false;

  const message = `${webhookId}.${timestampText}.${rawBody}`;
  for (const encodedSecret of secrets) {
    const secretBytes = decodeBase64(encodedSecret);
    if (!secretBytes?.length) continue;
    const expected = await sign(secretBytes, message);
    if (signatures.some((candidate) => constantTimeEqual(candidate, expected))) return true;
  }
  return false;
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

export function createSendSmsHookHandler({ getSecret, sendSms, nowSeconds = () => Math.floor(Date.now() / 1000) }) {
  if (typeof getSecret !== "function") throw new TypeError("getSecret is required");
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
      return json(tooLarge ? 413 : 400, { error: tooLarge ? "payload_too_large" : "invalid_payload_encoding" });
    }

    const secret = getSecret();
    const valid = await verifyStandardWebhook({
      rawBody,
      headers: request.headers,
      secret,
      nowSeconds: nowSeconds(),
    });
    if (!valid) return json(401, { error: "invalid_webhook_signature" });

    let event;
    try {
      event = JSON.parse(rawBody);
    } catch {
      return json(400, { error: "invalid_payload" });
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
      await sendSms({ phone, otp });
      return new Response(null, { status: 200, headers: { "cache-control": "no-store" } });
    } catch {
      return json(502, { error: "sms_delivery_failed" });
    }
  };
}
