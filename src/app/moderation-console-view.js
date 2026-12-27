const REASONS = Object.freeze({
  sexualized_listing: "آگهی با متن یا تصویر جنسی",
  sexual_solicitation: "درخواست یا پیشنهاد جنسی ناخواسته",
  fetish_or_sexualized_exchange: "معاوضه با هدف تعامل جنسی یا fetish",
  unwanted_sexual_message: "پیام جنسی ناخواسته",
  explicit_or_nudity: "محتوای صریح یا برهنگی نامناسب",
  harassment_or_pressure: "مزاحمت، اصرار یا فشار",
  threat_or_blackmail: "تهدید یا اخاذی",
  minor_safety: "نگرانی درباره ایمنی فرد زیر سن قانونی",
  spam_or_scam: "هرزنامه یا کلاهبرداری",
  other: "مورد دیگر",
});
const PRIORITIES = Object.freeze({
  urgent: "فوری",
  high: "بالا",
  normal: "عادی",
});
const ACTIONS = Object.freeze([
  ["dismiss", "رد گزارش"],
  ["hide_listing", "پنهان‌کردن آگهی"],
  ["hide_message", "پنهان‌کردن پیام"],
  ["restrict_chat", "محدودیت موقت چت"],
]);

function makeElement(documentRef, tag, className, text) {
  const element = documentRef.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function appendTextBlock(documentRef, parent, label, value) {
  if (typeof value !== "string" || !value.trim()) return;
  const block = makeElement(documentRef, "p", "moderation-evidence");
  const strong = makeElement(documentRef, "strong", "", label + " ");
  const content = makeElement(documentRef, "span", "", value);
  block.append(strong, content);
  parent.append(block);
}

function evidenceValues(context) {
  if (!context || typeof context !== "object" || Array.isArray(context)) return [];
  return [
    ["عنوان آگهی:", context.title],
    ["شرح آگهی:", context.description],
    ["متن پیام:", context.message_body],
    ["کالای پیشنهادی:", context.offered_item],
    ["شهر:", [context.city_name, context.province_name].filter(v => typeof v === "string" && v.trim()).join("، ")],
  ];
}

function createReportCard(documentRef, report, controller, busy) {
  const article = makeElement(documentRef, "article", "moderation-report-card");
  article.setAttribute("aria-labelledby", "moderation-report-" + report.reportId);
  const heading = makeElement(documentRef, "h3", "moderation-report-title",
    (report.targetKind === "message" ? "گزارش پیام" : "گزارش آگهی") + " · " +
    (REASONS[report.reasonCode] ?? "دلیل ثبت‌شده"));
  heading.id = "moderation-report-" + report.reportId;
  article.append(heading);

  const metadata = makeElement(documentRef, "p", "moderation-report-meta",
    "اولویت: " + (PRIORITIES[report.priority] ?? "نامشخص") +
    " · وضعیت: " + (report.status === "under_review" ? "در حال بررسی" : "در انتظار بررسی") +
    " · ثبت: " + report.createdAt);
  article.append(metadata);

  if (typeof report.details === "string" && report.details.trim()) {
    appendTextBlock(documentRef, article, "توضیح گزارش‌دهنده:", report.details);
  }
  for (const [label, value] of evidenceValues(report.context)) {
    appendTextBlock(documentRef, article, label, value);
  }

  const form = makeElement(documentRef, "form", "moderation-decision-form");
  const actionLabel = makeElement(documentRef, "label", "moderation-field-label", "تصمیم بازبین");
  const action = makeElement(documentRef, "select", "moderation-action");
  action.name = "action";
  action.required = true;
  for (const [value, label] of ACTIONS) {
    const option = makeElement(documentRef, "option", "", label);
    option.value = value;
    option.disabled =
      (value === "hide_listing" && report.targetKind !== "listing") ||
      (value === "hide_message" && report.targetKind !== "message") ||
      (value === "restrict_chat" && (report.targetKind !== "message" || !report.reportedUserId));
    action.append(option);
  }
  action.value = report.targetKind === "listing" ? "hide_listing" : "hide_message";

  const noteLabel = makeElement(documentRef, "label", "moderation-field-label", "یادداشت داخلی (اختیاری)");
  const note = makeElement(documentRef, "textarea", "moderation-note");
  note.name = "note";
  note.maxLength = 1000;
  note.rows = 3;
  note.placeholder = "دلیل تصمیم را برای ثبت در سابقه بنویس…";

  const hoursLabel = makeElement(documentRef, "label", "moderation-field-label", "مدت محدودیت چت (ساعت)");
  const hours = makeElement(documentRef, "input", "moderation-hours");
  hours.name = "restrictionHours";
  hours.type = "number";
  hours.min = "1";
  hours.max = "720";
  hours.step = "1";
  hours.value = "24";
  hours.hidden = true;

  const submit = makeElement(documentRef, "button", "moderation-submit", "ثبت تصمیم");
  submit.type = "submit";
  submit.disabled = busy;

  const updateHoursVisibility = () => {
    hours.hidden = action.value !== "restrict_chat";
    hours.required = action.value === "restrict_chat";
  };
  action.addEventListener("change", updateHoursVisibility);
  updateHoursVisibility();

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (busy || submit.disabled) return;
    const selectedAction = action.value;
    const restrictionHours = Number(hours.value);
    if (selectedAction === "restrict_chat" &&
        (!Number.isInteger(restrictionHours) || restrictionHours < 1 || restrictionHours > 720)) {
      hours.setAttribute("aria-invalid", "true");
      hours.focus?.();
      return;
    }
    submit.disabled = true;
    void controller.resolve({
      reportId: report.reportId,
      action: selectedAction,
      note: note.value.trim() || null,
      restrictionHours: selectedAction === "restrict_chat" ? restrictionHours : 24,
    });
  });

  actionLabel.htmlFor = action.id = "moderation-action-" + report.reportId;
  noteLabel.htmlFor = note.id = "moderation-note-" + report.reportId;
  hoursLabel.htmlFor = hours.id = "moderation-hours-" + report.reportId;
  form.append(actionLabel, action, noteLabel, note, hoursLabel, hours, submit);
  article.append(form);
  return article;
}

/**
 * Accessible DOM adapter for the moderation controller.
 * All untrusted report content is rendered with textContent, never HTML parsing.
 */
export function mountModerationConsoleView({ root, controller, documentRef = root?.ownerDocument } = {}) {
  if (!root || typeof root.replaceChildren !== "function" || typeof root.setAttribute !== "function") {
    throw new TypeError("A root DOM element is required.");
  }
  if (!documentRef || typeof documentRef.createElement !== "function") {
    throw new TypeError("A document implementation is required.");
  }
  if (!controller || typeof controller.getState !== "function" || typeof controller.subscribe !== "function" ||
      typeof controller.load !== "function" || typeof controller.resolve !== "function") {
    throw new TypeError("A subscribable moderation controller is required.");
  }

  let destroyed = false;
  root.setAttribute("dir", "rtl");
  root.classList?.add("moderation-console");

  const render = state => {
    if (destroyed) return;
    const fragment = documentRef.createDocumentFragment();
    const header = makeElement(documentRef, "header", "moderation-console-header");
    const title = makeElement(documentRef, "h2", "moderation-console-title", "مرکز رسیدگی به گزارش‌ها");
    const intro = makeElement(documentRef, "p", "moderation-console-intro",
      "گزارش‌ها را با بررسی شواهد و رعایت حریم خصوصی رسیدگی کن.");
    header.append(title, intro);
    fragment.append(header);

    const toolbar = makeElement(documentRef, "div", "moderation-console-toolbar");
    const status = makeElement(documentRef, "p", "moderation-status", state.message);
    status.setAttribute("role", state.status === "error" ? "alert" : "status");
    status.setAttribute("aria-live", state.status === "error" ? "assertive" : "polite");
    toolbar.append(status);

    if (state.status === "idle" || state.status === "error") {
      const reload = makeElement(documentRef, "button", "moderation-reload", "بارگذاری دوباره گزارش‌ها");
      reload.type = "button";
      reload.addEventListener("click", () => { void controller.load(); });
      reload.disabled = state.busy;
      toolbar.append(reload);
    }
    fragment.append(toolbar);

    if (state.reports.length) {
      const list = makeElement(documentRef, "section", "moderation-report-list");
      list.setAttribute("aria-label", "گزارش‌های نیازمند بررسی");
      for (const report of state.reports) {
        list.append(createReportCard(documentRef, report, controller, state.busy));
      }
      fragment.append(list);
    }
    root.replaceChildren(fragment);
  };

  const unsubscribe = controller.subscribe(render);
  render(controller.getState());
  if (controller.getState().status === "idle") void controller.load();

  return Object.freeze({
    refresh() { if (!destroyed) return controller.load(); return Promise.resolve(false); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unsubscribe?.();
      root.replaceChildren();
    },
  });
}
