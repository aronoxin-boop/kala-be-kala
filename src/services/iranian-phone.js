const DIGIT_OFFSETS = [0x06f0, 0x0660];

function toAsciiDigits(value) {
  return value.replace(/[\u06f0-\u06f9\u0660-\u0669]/g, character => {
    const code = character.charCodeAt(0);
    const offset = DIGIT_OFFSETS.find(start => code >= start && code <= start + 9);
    return offset === undefined ? character : String(code - offset);
  });
}

/**
 * Normalize only Iranian mobile numbers. Returns E.164 (+989...) or null.
 * Accepts local 09..., country-code 989..., +989..., and 00989... forms.
 */
export function normalizeIranianMobile(input) {
  if (typeof input !== "string") return null;
  let value = toAsciiDigits(input).trim();
  if (!value || /[^0-9+\s().-]/.test(value)) return null;
  value = value.replace(/[\s().-]/g, "");

  if (value.startsWith("0098")) value = value.slice(2);
  if (value.startsWith("98")) value = `+${value}`;
  if (/^09\d{9}$/.test(value)) value = `+98${value.slice(1)}`;

  return /^\+989\d{9}$/.test(value) ? value : null;
}

export function isValidIranianMobile(input) {
  return normalizeIranianMobile(input) !== null;
}

/** Normalize a six-digit OTP entered with Persian, Arabic or ASCII digits. */
export function normalizeIranianOtp(input) {
  if (typeof input !== "string") return null;
  const value = toAsciiDigits(input).trim();
  return /^\d{6}$/.test(value) ? value : null;
}
