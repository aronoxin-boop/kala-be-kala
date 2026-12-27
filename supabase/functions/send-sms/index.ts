import { Webhook } from "https://esm.sh/standardwebhooks@1.0.0";
import { createSendSmsHookHandler } from "../_shared/send-sms-hook.mjs";

function verifySupabaseAuthHook(rawBody: string, headers: Headers, configuredSecrets: string) {
  const candidates = configuredSecrets.split("|").map((value) => value.trim()).filter(Boolean);
  const webhookHeaders = Object.fromEntries(headers.entries());

  for (const candidate of candidates) {
    const match = /^v1,whsec_(.+)$/.exec(candidate);
    if (!match) continue;
    try {
      const verifier = new Webhook(match[1]);
      return verifier.verify(rawBody, webhookHeaders);
    } catch {
      // Try the next explicitly configured rotation secret.
    }
  }
  throw new Error("Webhook signature verification failed");
}

Deno.serve(createSendSmsHookHandler({
  getSecret: () => Deno.env.get("SEND_SMS_HOOK_SECRET"),
  verifyWebhook: verifySupabaseAuthHook,
  // Explicitly fail closed: neither provider nor durable idempotency storage
  // is configured until the provider and database migration are approved.
  sendSms: undefined,
  idempotencyStore: undefined,
}));
