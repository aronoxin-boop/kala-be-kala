const RULES = Object.freeze([
  {
    id: "verification-code",
    contexts: ["listing", "offer", "chat"],
    patterns: [/کد\\s*(?:تأیید|تایید|ورود|یکبار\\s*مصرف)/u, /رمز\\s*یکبار\\s*مصرف/u],
    message: "کد ورود یا تأیید حساب را برای هیچ‌کس ارسال نکن؛ حتی اگر خود را پشتیبانی معرفی کند.",
  },
  {
    id: "off-platform-payment",
    contexts: ["offer", "chat"],
    patterns: [/خارج\s*از\s*(?:سایت|برنامه|پلتفرم)/u, /بیرون\s*از\s*(?:سایت|برنامه|پلتفرم)/u],
    message: "پرداخت یا توافق خارج از پلتفرم، پیگیری و مستندسازی را دشوار می‌کند؛ پیش از هر اقدامی هویت و شرایط را بررسی کن.",
  },
  {
    id: "advance-delivery",
    contexts: ["offer", "chat"],
    patterns: [/(?:اول|قبل)(?:\\s*از)?\\s*(?:کالا\\s*را\\s*)?(?:ارسال|تحویل)\\s*(?:کن|بده)/u, /کالا\\s*را\\s*بفرست\\s*بعد/u],
    message: "کالا را پیش از توافق روشن و بررسی متقابل تحویل نده؛ رسید و شرایط تحویل را ثبت کن.",
  },
  {
    id: "suspicious-link",
    contexts: ["listing", "offer", "chat"],
    patterns: [/(?:لینک|پیوند)\s*(?:پرداخت|احراز|تأیید|تایید|دریافت\s*وجه)/u, /وارد\s*کردن\s*اطلاعات\s*(?:بانکی|کارت)\s*در\s*لینک/u],
    message: "لینک‌های ناشناس برای پرداخت یا دریافت وجه می‌توانند جعلی باشند؛ اطلاعات بانکی و رمزها را وارد نکن.",
  },
  {
    id: "suspicious-receipt",
    contexts: ["offer", "chat"],
    patterns: [/(?:رسید|فیش)\s*(?:واریز|انتقال)\s*(?:را\s*)?(?:فرستادم|ارسال\s*کردم)/u, /رسید\s*واریز\s*را\s*ببین/u],
    message: "به تصویر رسید یا پیامک اکتفا نکن؛ واریز را مستقلاً در حساب خودت بررسی کن.",
  },
]);

/**
 * Advisory-only phrase checks. A match never blocks, hides, or reports content.
 * Ordinary barter terms (including shoes, cartons, and gendered item names)
 * intentionally do not trigger warnings by themselves.
 */
export function getContextualSafetyWarnings({ context, text } = {}) {
  if (!["listing", "offer", "chat"].includes(context) || typeof text !== "string") return [];
  const normalized = text.normalize("NFC").replace(/[يى]/gu, "ی").replace(/ك/gu, "ک");
  return RULES
    .filter(rule => rule.contexts.includes(context) && rule.patterns.some(pattern => pattern.test(normalized)))
    .map(({ id, message }) => Object.freeze({ id, message }));
}
