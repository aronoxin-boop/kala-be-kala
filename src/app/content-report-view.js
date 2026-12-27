const REASONS = Object.freeze([
  ["sexualized_listing", "آگهی با متن یا تصویر جنسی"],
  ["sexual_solicitation", "درخواست یا پیشنهاد جنسی ناخواسته"],
  ["fetish_or_sexualized_exchange", "استفاده از معاوضه برای تعامل جنسی یا fetish"],
  ["unwanted_sexual_message", "پیام جنسی ناخواسته"],
  ["explicit_or_nudity", "محتوای صریح یا برهنگی نامناسب"],
  ["harassment_or_pressure", "مزاحمت، اصرار یا فشار"],
  ["threat_or_blackmail", "تهدید یا اخاذی"],
  ["minor_safety", "نگرانی درباره ایمنی فرد زیر سن قانونی"],
  ["spam_or_scam", "هرزنامه یا کلاهبرداری"],
  ["other", "مورد دیگر"],
]);
function element(doc, tag, className, value) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

/** Accessible, framework-free report form. Untrusted content is never parsed as HTML. */
export function mountContentReportView({ root, controller, documentRef = root?.ownerDocument } = {}) {
  if (!root || typeof root.replaceChildren !== "function" || !documentRef?.createElement ||
      !controller || typeof controller.getState !== "function" || typeof controller.subscribe !== "function" ||
      typeof controller.submit !== "function" || typeof controller.close !== "function") {
    throw new TypeError("A root, document and content report controller are required.");
  }
  let destroyed = false;
  root.classList?.add("content-report-panel");
  root.setAttribute("dir", "rtl");
  const render = state => {
    if (destroyed) return;
    root.hidden = state.status === "closed";
    const fragment = documentRef.createDocumentFragment();
    const heading = element(documentRef, "h2", "content-report-title", "گزارش تخلف");
    const status = element(documentRef, "p", "content-report-status", state.message);
    status.setAttribute("role", state.status === "auth" || state.status === "error" ? "alert" : "status");
    status.setAttribute("aria-live", state.status === "auth" || state.status === "error" ? "assertive" : "polite");
    fragment.append(heading, status);
    if (state.status === "success") {
      const close = element(documentRef, "button", "secondary", "بستن");
      close.type = "button";
      close.addEventListener("click", () => controller.close());
      fragment.append(close);
    } else {
      const form = element(documentRef, "form", "content-report-form");
      const reasonLabel = element(documentRef, "label", "", "دلیل گزارش");
      const reason = element(documentRef, "select", "content-report-reason");
      reason.name = "reasonCode";
      reason.required = true;
      const placeholder = element(documentRef, "option", "", "یک دلیل انتخاب کن");
      placeholder.value = "";
      placeholder.disabled = true;
      placeholder.selected = true;
      reason.append(placeholder);
      for (const [value, label] of REASONS) {
        const option = element(documentRef, "option", "", label);
        option.value = value;
        reason.append(option);
      }
      reasonLabel.htmlFor = reason.id = "content-report-reason";
      const detailsLabel = element(documentRef, "label", "", "توضیح تکمیلی (اختیاری)");
      const details = element(documentRef, "textarea", "content-report-details");
      details.name = "details";
      details.maxLength = 1000;
      details.rows = 3;
      details.placeholder = "فقط اطلاعات لازم برای بررسی همین مورد را بنویس…";
      detailsLabel.htmlFor = details.id = "content-report-details";
      const privacy = element(documentRef, "p", "content-report-privacy",
        "اطلاعات گزارش فقط برای بررسی ایمنی استفاده می‌شود. از درج شماره تماس، نشانی، رمز یا اطلاعات خصوصی خودداری کن.");
      const actions = element(documentRef, "div", "content-report-actions");
      const submit = element(documentRef, "button", "primary", state.busy ? "در حال ثبت…" : "ثبت گزارش");
      submit.type = "submit";
      submit.disabled = state.busy;
      const cancel = element(documentRef, "button", "secondary", "انصراف");
      cancel.type = "button";
      cancel.disabled = state.busy;
      cancel.addEventListener("click", () => controller.close());
      actions.append(submit, cancel);
      form.addEventListener("submit", event => {
        event.preventDefault();
        if (state.busy || !reason.value) {
          reason.setAttribute("aria-invalid", "true");
          reason.focus?.();
          return;
        }
        void controller.submit({ reasonCode: reason.value, details: details.value.trim() || null });
      });
      form.append(reasonLabel, reason, detailsLabel, details, privacy, actions);
      fragment.append(form);
    }
    root.replaceChildren(fragment);
  };
  const unsubscribe = controller.subscribe(render);
  render(controller.getState());
  return Object.freeze({
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unsubscribe?.();
      root.replaceChildren();
      root.hidden = true;
    },
  });
}
