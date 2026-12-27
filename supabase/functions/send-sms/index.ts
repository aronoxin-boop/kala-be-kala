import { createSendSmsHookHandler } from "../_shared/send-sms-hook.mjs";

// Auth hooks run before a user session exists, so gateway JWT verification is
// disabled for this endpoint. The handler independently verifies the signed
// Standard Webhooks request before inspecting or acting on its payload.
Deno.serve(createSendSmsHookHandler({
  getSecret: () => Deno.env.get("SEND_SMS_HOOK_SECRET"),
  // Deliberately absent until an Iranian SMS provider is selected, verified,
  // and its credentials are explicitly approved for the isolated beta.
}));
