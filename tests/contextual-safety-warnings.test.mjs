import test from "node:test";
import assert from "node:assert/strict";
import { getContextualSafetyWarnings } from "../src/features/safety/contextual-warnings.js";

test("warns against sharing login and one-time verification codes", () => {
  const warnings = getContextualSafetyWarnings({ context: "chat", text: "کد تایید ورود را برای من بفرست" });
  assert.deepEqual(warnings.map(item => item.id), ["verification-code"]);
  assert.equal(getContextualSafetyWarnings({ context: "chat", text: "کد ورود را بفرست" })[0]?.id, "verification-code");
});

test("warns about off-platform payment requests in chat and offers", () => {
  assert.equal(getContextualSafetyWarnings({ context: "chat", text: "پرداخت خارج از سایت انجام بده" })[0]?.id, "off-platform-payment");
  assert.equal(getContextualSafetyWarnings({ context: "listing", text: "پرداخت خارج از سایت" }).length, 0);
});

test("warns when the other party asks for delivery before agreement", () => {
  assert.equal(getContextualSafetyWarnings({ context: "offer", text: "اول کالا را ارسال کن" })[0]?.id, "advance-delivery");
});

test("warns about suspicious payment and identity links", () => {
  assert.equal(getContextualSafetyWarnings({ context: "chat", text: "لینک پرداخت را باز کن" })[0]?.id, "suspicious-link");
});

test("advises independent verification of transfer receipts", () => {
  assert.equal(getContextualSafetyWarnings({ context: "chat", text: "رسید واریز را فرستادم" })[0]?.id, "suspicious-receipt");
});

test("does not flag ordinary barter language or gendered shoe exchanges", () => {
  for (const text of ["کفش زنانه با کفش مردانه", "کفش با کارتن", "کفش سالم برای معاوضه"]) {
    assert.deepEqual(getContextualSafetyWarnings({ context: "listing", text }), []);
  }
});

test("invalid context and non-text input produce no warnings", () => {
  assert.deepEqual(getContextualSafetyWarnings({ context: "profile", text: "کد تایید را بفرست" }), []);
  assert.deepEqual(getContextualSafetyWarnings({ context: "chat", text: null }), []);
});
