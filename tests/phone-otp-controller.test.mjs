import test from "node:test";
import assert from "node:assert/strict";
import { createPhoneOtpController } from "../src/app/phone-otp-controller.js";

function setup({ isConfigured = true, captchaRequired = true, requestError = null, verifyError = null } = {}) {
  const calls = [];
  const states = [];
  let clock = 1_000;
  const controller = createPhoneOtpController({
    authService: {
      async requestPhoneOtp(phone) {
        calls.push(["request", phone]);
        if (requestError) throw requestError;
      },
      async verifyPhoneOtp(phone, token) {
        calls.push(["verify", phone, token]);
        if (verifyError) throw verifyError;
        return { user: { id: "verified-user" } };
      },
    },
    isConfigured,
    captchaRequired,
    onState: state => states.push(state),
    cooldownMs: 60_000,
    now: () => clock,
  });
  return { controller, calls, states, advance: ms => { clock += ms; } };
}

test("keeps all OTP calls disabled until explicitly configured", async () => {
  const { controller, calls, states } = setup({ isConfigured: false });
  assert.equal(controller.getState().status, "unconfigured");
  assert.deepEqual(await controller.requestCode("09123456789", { captchaToken: "test-proof" }), { started: false, reason: "not-configured" });
  assert.deepEqual(await controller.verifyCode("123456"), { verified: false, reason: "not-configured" });
  assert.deepEqual(calls, []);
  assert.equal(states.at(-1).status, "unconfigured");
});

test("validates number, requests OTP and enforces a resend cooldown", async () => {
  const { controller, calls, states, advance } = setup();
  assert.deepEqual(await controller.requestCode("02112345678"), { started: false, reason: "invalid-phone" });
  assert.deepEqual(await controller.requestCode("۰۹۱۲۳۴۵۶۷۸۹", { captchaToken: "test-proof" }), { started: true, status: "code-sent" });
  assert.deepEqual(calls, [["request", "+989123456789"]]);
  const blocked = await controller.requestCode("09123456789");
  assert.deepEqual(blocked, { started: false, reason: "cooldown", retryAfterMs: 60_000 });
  advance(60_000);
  assert.deepEqual(await controller.requestCode("09123456789", { captchaToken: "test-proof" }), { started: true, status: "code-sent" });
  assert.equal(states.at(-1).status, "code-sent");
});


test("passes a supplied CAPTCHA token to the Auth adapter", async () => {
  const calls = [];
  const controller = createPhoneOtpController({
    authService: {
      async requestPhoneOtp(phone, options) { calls.push([phone, options]); },
      async verifyPhoneOtp() { return { user: { id: "verified-user" } }; },
    },
    isConfigured: true,
    onState() {},
  });
  assert.deepEqual(await controller.requestCode("09123456789", { captchaToken: " captcha-proof " }), {
    started: true,
    status: "code-sent",
  });
  assert.deepEqual(calls, [["+989123456789", { captchaToken: "captcha-proof" }]]);
});

test("fails closed when CAPTCHA is required but proof is absent", async () => {
  const calls=[];
  const states=[];
  const controller=createPhoneOtpController({
    authService:{
      async requestPhoneOtp(...args){calls.push(args);},
      async verifyPhoneOtp(){return {user:{id:"verified-user"}};},
    },
    isConfigured:true,

    onState:state=>states.push(state),
  });
  assert.deepEqual(await controller.requestCode("09123456789"),{
    started:false,
    reason:"captcha-required",
  });
  assert.deepEqual(await controller.requestCode("09123456789",{captchaToken:"   "}),{
    started:false,
    reason:"captcha-required",
  });
  assert.deepEqual(calls,[]);
  assert.equal(states.at(-1).status,"captcha-required");
});

test("allows OTP request when CAPTCHA is required and proof is present", async () => {
  const calls=[];
  const controller=createPhoneOtpController({
    authService:{
      async requestPhoneOtp(...args){calls.push(args);},
      async verifyPhoneOtp(){return {user:{id:"verified-user"}};},
    },
    isConfigured:true,
    captchaRequired:true,
    onState(){},
  });
  assert.deepEqual(await controller.requestCode("09123456789",{captchaToken:" proof "}),{
    started:true,
    status:"code-sent",
  });
  assert.deepEqual(calls,[["+989123456789",{captchaToken:"proof"}]]);
});

test("verifies code only for the phone that received the OTP", async () => {
  const { controller, calls, states } = setup();
  assert.deepEqual(await controller.verifyCode("123456"), { verified: false, reason: "phone-required" });
  await controller.requestCode("09123456789", { captchaToken: "test-proof" });
  assert.deepEqual(await controller.verifyCode("12345"), { verified: false, reason: "invalid-code" });
  assert.deepEqual(await controller.verifyCode("۱۲۳۴۵۶"), {
    verified: true,
    status: "verified",
    userId: "verified-user",
  });
  assert.deepEqual(calls.at(-1), ["verify", "+989123456789", "123456"]);
  assert.equal(states.at(-1).status, "verified");
});

test("never reports success when Auth returns no verified user id", async () => {
  const states = [];
  const controller = createPhoneOtpController({
    authService: {
      async requestPhoneOtp() {},
      async verifyPhoneOtp() { return { user: { id: " " } }; },
    },
    isConfigured: true,
    onState: state => states.push(state),
  });
  await controller.requestCode("09123456789", { captchaToken: "test-proof" });
  assert.deepEqual(await controller.verifyCode("123456"), {
    verified: false,
    reason: "verification-failed",
  });
  assert.equal(states.at(-1).status, "error");
  assert.equal(states.some(state => state.status === "verified"), false);
});

test("hides provider errors from UI state", async () => {
  const { controller, states } = setup({ requestError: new Error("private provider details") });
  assert.deepEqual(await controller.requestCode("09123456789", { captchaToken: "test-proof" }), { started: false, reason: "request-failed" });
  assert.equal(states.at(-1).status, "error");
  assert.equal(JSON.stringify(states).includes("private provider details"), false);
});

test("does not publish state after disposal", async () => {
  const { controller, states } = setup();
  controller.dispose();
  const count = states.length;
  assert.deepEqual(await controller.requestCode("09123456789"), { started: false, reason: "busy-or-disposed" });
  assert.equal(states.length, count);
});

test("reset does not bypass the resend cooldown", async () => {
  const { controller, advance } = setup();
  await controller.requestCode("09123456789", { captchaToken: "test-proof" });
  assert.equal(controller.reset(), true);
  assert.deepEqual(await controller.requestCode("09123456789"), {
    started: false,
    reason: "cooldown",
    retryAfterMs: 60_000,
  });
  advance(60_000);
  assert.deepEqual(await controller.requestCode("09123456789", { captchaToken: "test-proof" }), {
    started: true,
    status: "code-sent",
  });
});


test("maps Supabase Auth HTTP 429 send failures to a generic rate-limited state", async () => {
  const { controller, states } = setup({ requestError: Object.assign(new Error("private provider diagnostic"), {
    status: 429,
    code: "over_sms_send_rate_limit",
  }) });
  assert.deepEqual(await controller.requestCode("09123456789", { captchaToken: "test-proof" }), {
    started: false,
    reason: "rate-limited",
  });
  assert.equal(states.at(-1).status, "rate-limited");
  assert.match(states.at(-1).message, /کمی صبر کن/);
  assert.equal(JSON.stringify(states).includes("private provider diagnostic"), false);
});

test("maps stable Supabase Auth rate-limit codes even without an HTTP status", async () => {
  const { controller, states } = setup({ requestError: Object.assign(new Error("internal detail"), {
    code: "over_request_rate_limit",
  }) });
  await controller.requestCode("09123456789", { captchaToken: "test-proof" });
  assert.equal(states.at(-1).status, "rate-limited");
  assert.equal(JSON.stringify(states).includes("internal detail"), false);
});

test("maps OTP verification rate limits without exposing server diagnostics", async () => {
  const { controller, states } = setup({
    verifyError: Object.assign(new Error("secret response body"), {
      status: 429,
      code: "over_request_rate_limit",
    }),
  });
  await controller.requestCode("09123456789", { captchaToken: "test-proof" });
  assert.deepEqual(await controller.verifyCode("123456"), {
    verified: false,
    reason: "rate-limited",
  });
  assert.equal(states.at(-1).status, "rate-limited");
  assert.equal(JSON.stringify(states).includes("secret response body"), false);
});

test("does not classify unrelated Auth errors as rate limits", async () => {
  const { controller, states } = setup({
    requestError: Object.assign(new Error("invalid captcha"), { status: 400, code: "captcha_failed" }),
  });
  assert.deepEqual(await controller.requestCode("09123456789", { captchaToken: "test-proof" }), {
    started: false,
    reason: "request-failed",
  });
  assert.equal(states.at(-1).status, "error");
});
