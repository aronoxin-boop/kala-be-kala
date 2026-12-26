const field = (id, label, type = "text", extra = {}) => Object.freeze({
  id,
  label,
  type,
  required: false,
  searchable: true,
  ...extra,
});

const options = (values) => Object.freeze(values.map(([value, label]) => Object.freeze({ value, label })));

export const CATEGORY_ATTRIBUTES_VERSION = 1;

export const CATEGORY_ATTRIBUTES = Object.freeze({
  "real-estate": Object.freeze([
    field("property_type", "نوع ملک", "select", { recommended: true, options: options([["land", "زمین"], ["apartment", "آپارتمان"], ["house", "خانه"], ["shop", "مغازه"], ["farm", "باغ یا زمین کشاورزی"], ["other", "سایر"]]) }),
    field("area_m2", "زیربنا", "number", { unit: "مترمربع", min: 0, max: 1000000 }),
    field("land_area_m2", "مساحت زمین", "number", { unit: "مترمربع", min: 0, max: 100000000 }),
    field("bedrooms", "تعداد اتاق", "number", { min: 0, max: 100 }),
    field("deed_status", "وضعیت سند", "select", { options: options([["six_dang", "شش‌دانگ"], ["single_page", "تک‌برگ"], ["endowment", "اوقافی"], ["contract", "قولنامه‌ای"], ["other", "سایر"]]) }),
    field("property_condition", "وضعیت ملک", "select", { options: options([["new", "نوساز"], ["used", "کارکرده"], ["needs_repair", "نیازمند تعمیر"]]) }),
  ]),
  vehicles: Object.freeze([
    field("make", "برند", "text", { recommended: true, maxLength: 60 }),
    field("model", "مدل", "text", { recommended: true, maxLength: 80 }),
    field("year", "سال ساخت", "number", { min: 1300, max: 1600 }),
    field("mileage_km", "کارکرد", "number", { unit: "کیلومتر", min: 0, max: 10000000 }),
    field("body_condition", "وضعیت بدنه", "select", { options: options([["clean", "بدون رنگ"], ["painted", "رنگ‌شدگی"], ["partial_damage", "دارای آسیب"], ["unknown", "نامشخص"]]) }),
    field("gearbox", "گیربکس", "select", { options: options([["manual", "دنده‌ای"], ["automatic", "اتوماتیک"], ["other", "سایر"]]) }),
    field("fuel_type", "نوع سوخت", "select", { options: options([["petrol", "بنزینی"], ["diesel", "گازوئیلی"], ["hybrid", "هیبریدی"], ["electric", "برقی"], ["other", "سایر"]]) }),
  ]),
  digital: Object.freeze([
    field("device_type", "نوع دستگاه", "select", { recommended: true, options: options([["mobile", "موبایل"], ["laptop", "لپ‌تاپ"], ["tablet", "تبلت"], ["console", "کنسول بازی"], ["camera", "دوربین"], ["other", "سایر"]]) }),
    field("brand", "برند", "text", { maxLength: 60 }),
    field("model", "مدل", "text", { maxLength: 80 }),
    field("storage_gb", "حافظه", "number", { unit: "گیگابایت", min: 0, max: 100000 }),
    field("device_condition", "وضعیت دستگاه", "select", { options: options([["new", "نو"], ["like_new", "در حد نو"], ["used", "کارکرده"], ["repair_needed", "نیازمند تعمیر"]]) }),
    field("warranty", "وضعیت گارانتی", "select", { options: options([["active", "دارای گارانتی"], ["expired", "گارانتی تمام‌شده"], ["none", "بدون گارانتی"]]) }),
  ]),
  "home-appliances": Object.freeze([
    field("appliance_type", "نوع وسیله", "text", { recommended: true, maxLength: 80 }),
    field("brand", "برند", "text", { maxLength: 60 }),
    field("model", "مدل", "text", { maxLength: 80 }),
    field("age_years", "سن دستگاه", "number", { unit: "سال", min: 0, max: 100 }),
    field("condition", "وضعیت", "select", { options: options([["new", "نو"], ["like_new", "در حد نو"], ["used", "کارکرده"], ["repair_needed", "نیازمند تعمیر"]]) }),
    field("warranty", "وضعیت گارانتی", "select", { options: options([["active", "دارای گارانتی"], ["expired", "گارانتی تمام‌شده"], ["none", "بدون گارانتی"]]) }),
  ]),
  "agriculture-industry": Object.freeze([
    field("equipment_type", "نوع دستگاه یا تجهیزات", "text", { recommended: true, maxLength: 100 }),
    field("brand", "برند یا سازنده", "text", { maxLength: 60 }),
    field("model", "مدل", "text", { maxLength: 80 }),
    field("manufacture_year", "سال ساخت", "number", { min: 1300, max: 1600 }),
    field("capacity", "ظرفیت", "text", { maxLength: 80 }),
    field("power_kw", "توان", "number", { unit: "کیلووات", min: 0, max: 100000 }),
    field("condition", "وضعیت", "select", { options: options([["new", "نو"], ["working", "سالم و آماده کار"], ["needs_repair", "نیازمند تعمیر"]]) }),
  ]),
  business: Object.freeze([
    field("business_type", "نوع کسب‌وکار", "text", { recommended: true, maxLength: 100 }),
    field("activity_years", "سابقه فعالیت", "number", { unit: "سال", min: 0, max: 200 }),
    field("area_m2", "مساحت", "number", { unit: "مترمربع", min: 0, max: 1000000 }),
    field("ownership_type", "نوع مالکیت", "select", { options: options([["owned", "ملکی"], ["rented", "اجاره‌ای"], ["partnership", "مشارکتی"], ["other", "سایر"]]) }),
    field("license_status", "وضعیت مجوز", "select", { options: options([["valid", "دارای مجوز معتبر"], ["pending", "در حال پیگیری"], ["not_required", "نیاز ندارد"], ["unknown", "نامشخص"]]) }),
  ]),
  other: Object.freeze([
    field("item_type", "نوع کالا یا دارایی", "text", { recommended: true, maxLength: 100 }),
    field("brand", "برند یا سازنده", "text", { maxLength: 60 }),
    field("model", "مدل یا شناسه", "text", { maxLength: 80 }),
    field("condition", "وضعیت", "select", { options: options([["new", "نو"], ["like_new", "در حد نو"], ["used", "کارکرده"], ["needs_repair", "نیازمند تعمیر"], ["not_applicable", "قابل اعمال نیست"]]) }),
  ]),
});

export function getCategoryAttributes(categorySlug) {
  return CATEGORY_ATTRIBUTES[categorySlug] ?? Object.freeze([]);
}

export const CATEGORY_SLUG_BY_LABEL = Object.freeze({
  "ملک و زمین": "real-estate",
  "خودرو": "vehicles",
  "موبایل و دیجیتال": "digital",
  "لوازم منزل": "home-appliances",
  "کشاورزی و صنعتی": "agriculture-industry",
  "مغازه و کسب‌وکار": "business",
  "سایر کالاها": "other",
});

export function getCategorySlug(categoryLabel) {
  return CATEGORY_SLUG_BY_LABEL[categoryLabel] ?? "";
}
