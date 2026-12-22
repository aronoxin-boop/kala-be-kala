export const LISTING_CATEGORIES = Object.freeze([
  "ملک و زمین",
  "خودرو",
  "موبایل و دیجیتال",
  "لوازم منزل",
  "کشاورزی و صنعتی",
  "مغازه و کسب‌وکار",
  "سایر کالاها",
]);

export const MEDIA_LIMITS = Object.freeze({
  maxFiles: 8,
  maxBytesPerFile: 50 * 1024 * 1024,
  acceptedTypes: Object.freeze([
    "image/jpeg",
    "image/png",
    "image/webp",
    "video/mp4",
    "video/webm",
  ]),
});

const clean = (value) => (typeof value === "string" ? value.trim() : "");

export function validateMediaFiles(files = []) {
  const list = Array.from(files ?? []);
  const errors = [];

  if (list.length > MEDIA_LIMITS.maxFiles) {
    errors.push("حداکثر ۸ فایل برای هر آگهی مجاز است.");
  }

  list.forEach((file, index) => {
    if (!MEDIA_LIMITS.acceptedTypes.includes(file?.type)) {
      errors.push(`فرمت فایل شماره ${index + 1} پشتیبانی نمی‌شود.`);
    }
    if (!Number.isFinite(file?.size) || file.size <= 0 || file.size > MEDIA_LIMITS.maxBytesPerFile) {
      errors.push(`حجم فایل شماره ${index + 1} باید بیشتر از صفر و حداکثر ۵۰ مگابایت باشد.`);
    }
  });

  return { valid: errors.length === 0, errors, files: list };
}

export function validateListingDraft(input = {}) {
  const errors = {};
  const title = clean(input.title);
  const category = clean(input.category);
  const province = clean(input.province);
  const city = clean(input.city);
  const offeredItem = clean(input.offeredItem ?? input.offered_item ?? input.offered);
  const description = clean(input.description);
  const wants = Array.isArray(input.wants)
    ? input.wants.map(clean).filter(Boolean)
    : [];

  if (title.length < 5 || title.length > 100) errors.title = "عنوان باید بین ۵ تا ۱۰۰ نویسه باشد.";
  if (!LISTING_CATEGORIES.includes(category)) errors.category = "دسته‌بندی معتبر انتخاب کن.";
  if (province.length < 2 || province.length > 60) errors.province = "استان را درست وارد کن.";
  if (city.length < 2 || city.length > 60) errors.city = "شهر را درست وارد کن.";
  if (offeredItem.length < 2 || offeredItem.length > 160) errors.offeredItem = "دارایی مورد معاوضه را وارد کن.";
  if (wants.length < 1 || wants.length > 5) errors.wants = "بین ۱ تا ۵ خواسته برای معاوضه وارد کن.";
  if (wants.some((item) => item.length > 160)) errors.wants = "هر خواسته حداکثر ۱۶۰ نویسه باشد.";
  if (description.length > 3000) errors.description = "توضیحات حداکثر ۳۰۰۰ نویسه باشد.";

  const cashDirection = input.cashDirection ?? "none";
  const rawAmount = input.cashAmount;
  let cashAmount = null;
  if (!["none", "pay", "receive"].includes(cashDirection)) {
    errors.cashDirection = "جهت مابه‌التفاوت معتبر نیست.";
  } else if (cashDirection === "none") {
    if (rawAmount !== undefined && rawAmount !== null && rawAmount !== "") {
      errors.cashAmount = "برای حالت بدون مابه‌التفاوت، مبلغ وارد نکن.";
    }
  } else {
    cashAmount = Number(rawAmount);
    if (!Number.isSafeInteger(cashAmount) || cashAmount <= 0 || !Number.isSafeInteger(cashAmount * 10)) {
      errors.cashAmount = "مبلغ مابه‌التفاوت باید عدد صحیح و مثبت باشد.";
    }
  }

  const media = validateMediaFiles(input.files ?? []);
  if (!media.valid) errors.media = media.errors;

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    value: {
      title,
      category,
      province,
      city,
      offeredItem,
      wants,
      description,
      cashDirection,
      cashAmount,
      files: media.files,
    },
  };
}
